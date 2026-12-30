from __future__ import annotations

"""Aturan laporan orang: jejak, wajah, customer dilayani, waktu menganggur, dan pengunjung depan toko.

Tidak ada akses kamera, jaringan, atau disk di sini. Wajah yang belum dikenal hanya ada di RAM (FaceGallery).
"""

from dataclasses import dataclass, field
from math import hypot
import uuid

import numpy as np

from logic import inside

# Kamera 16:9; stream DVR 960x1080 memampatkan sumbu x, jadi jarak dihitung pada rasio asli.
ASPECT = 16 / 9


@dataclass
class PersonTrack:
    id: str
    box: list[float]
    first_seen: float
    last_seen: float
    staff_id: int | None = None
    face_key: str | None = None
    face_checked: bool = False
    last_face_try: float = float("-inf")
    votes: dict = field(default_factory=dict)
    look: np.ndarray | None = None
    # Nama yang mungkin, setelah berpapasan dan sebelum wajahnya terbaca lagi.
    maybe: set = field(default_factory=set)
    denied: int = 0
    # Jejak lain yang baru saja saling menutupi dengan orang ini.
    mixed: set = field(default_factory=set)
    speed: tuple[float, float] = (0.0, 0.0)
    moved: tuple[float, float] = (0.0, 0.0)

    @property
    def names(self) -> set:
        return {self.staff_id} if self.staff_id is not None else self.maybe

    def shift(self, dx: float, dy: float):
        self.moved = self.moved[0] + dx, self.moved[1] + dy
        self.box = [self.box[0] + dx, self.box[1] + dy, self.box[2] + dx, self.box[3] + dy]

    @property
    def height(self) -> float:
        return max(0.01, self.box[3] - self.box[1])

    @property
    def foot(self) -> tuple[float, float]:
        return (self.box[0] + self.box[2]) / 2, self.box[3]

    @property
    def person_key(self) -> str:
        return self.face_key or self.id


def body_distance(a_foot, a_height: float, b_foot, b_height: float) -> float:
    """Jarak dua orang dalam satuan tinggi badan rata-rata di gambar."""
    return hypot((a_foot[0] - b_foot[0]) * ASPECT, a_foot[1] - b_foot[1]) / ((a_height + b_height) / 2)


def _overlap(a, b) -> float:
    """Bagian lebar kotak a yang tertutup kotak b, bila tingginya juga bersinggungan."""
    if min(a[3], b[3]) <= max(a[1], b[1]):
        return 0.0
    return max(0.0, min(a[2], b[2]) - max(a[0], b[0])) / max(0.01, a[2] - a[0])


def _covered(a, b) -> float:
    """Bagian kotak yang lebih kecil yang tertutup kotak lain."""
    shared = max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    return shared / max(1e-6, min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])))


def look_difference(a, b) -> float:
    """Beda warna pakaian (Hellinger): 0 sama, 1 sama sekali berbeda. 0 bila salah satunya tidak diketahui."""
    if a is None or b is None:
        return 0.0
    return float(np.sqrt(max(0.0, 1 - np.sqrt(a * b).sum())))


class PersonTracker:
    """Memasangkan deteksi ke jejak dari tempat dan warna pakaian. Nama tidak pernah diberikan dari sini.

    Bila dua orang berpapasan dan tidak jelas siapa yang mana, nama dilepas sampai wajahnya terbaca lagi.
    """

    # Cahaya yang berubah membuat beda sampai sekitar 0.5 pada pakaian yang sama.
    OTHER_PERSON = 0.8
    # Selisih biaya minimal antara pasangan terbaik dan pasangan lain supaya nama tetap dipercaya.
    SURE_MARGIN = 0.2
    # Tanpa saingan pun, orang yang tiba-tiba jauh dari tempat terakhirnya bisa jadi orang lain.
    SURE_COST = 0.6
    # Orang yang saling menutupi lebih dari ini hanya bisa dibedakan dari pakaian, dengan selisih minimal CLOTHES_SURE.
    MIXED = 0.4
    CLOTHES_SURE = 0.25

    def __init__(self, forget_seconds: float = 8.0):
        self.forget_seconds = forget_seconds
        self.tracks: list[PersonTrack] = []

    def update(self, people: list[dict], now: float) -> list[PersonTrack]:
        """Pasangkan deteksi ke jejak terdekat; mengembalikan jejak yang terlihat sekarang."""
        people = [p for p in people if p["box"][3] - p["box"][1] >= 0.08]
        boxes, looks = [list(p["box"]) for p in people], [p.get("look") for p in people]
        # Saat berhimpitan, warna orang di depan ikut terbaca di kotak orang di belakang.
        crowded = [any(i != j and _overlap(a, b) > 0.15 for j, b in enumerate(boxes)) for i, a in enumerate(boxes)]
        costs: dict[tuple[int, str], float] = {}
        for i, box in enumerate(boxes):
            height, foot = box[3] - box[1], ((box[0] + box[2]) / 2, box[3])
            for track in self.tracks:
                ratio = height / track.height
                distance = body_distance(foot, height, track.foot, track.height)
                if 0.5 <= ratio <= 2 and distance <= min(1.5, 0.6 + 0.4 * (now - track.last_seen)):
                    difference = look_difference(looks[i], track.look)
                    if difference > self.OTHER_PERSON and not crowded[i]:
                        continue
                    costs[i, track.id] = distance + (0.5 if crowded[i] else 1) * difference
        owner = self._assign(costs, len(boxes))
        self._doubt(costs, owner)
        self._after_mixing({track.id: looks[i] for i, track in owner.items() if not crowded[i]})
        visible = []
        for i, box in enumerate(boxes):
            track = owner.get(i)
            if track is None:
                track = PersonTrack(uuid.uuid4().hex, box, now, now, look=None if crowded[i] else looks[i])
                self.tracks.append(track)
            else:
                track.box, track.last_seen = box, now
                if looks[i] is not None and not crowded[i]:
                    track.look = looks[i] if track.look is None else 0.7 * track.look + 0.3 * looks[i]
            visible.append(track)
        self.tracks = [t for t in self.tracks if now - t.last_seen <= self.forget_seconds]
        self.mix()
        return visible

    def mix(self):
        """Catat orang yang saling menutupi, termasuk di antara dua deteksi."""
        for i, a in enumerate(self.tracks):
            for b in self.tracks[i + 1:]:
                if (a.names or b.names) and _covered(a.box, b.box) > self.MIXED:
                    a.mixed.add(b.id)
                    b.mixed.add(a.id)

    def _after_mixing(self, clear: dict):
        by_id = {t.id: t for t in self.tracks}
        for track in self.tracks:
            if not track.mixed or track.id not in clear:
                continue
            for other in [by_id.get(key) for key in track.mixed]:
                known = other is not None and all(v is not None for v in (clear[track.id], track.look, other.look))
                if known and look_difference(clear[track.id], other.look) - look_difference(clear[track.id], track.look) > self.CLOTHES_SURE:
                    continue
                if track.names or (other and other.names):
                    self._unsure([t for t in (track, other) if t])
            track.mixed = set()

    def crossing(self) -> bool:
        """Staf bernama sedang bergerak di dekat orang lain."""
        return any(a.names and a is not b and body_distance(a.foot, a.height, b.foot, b.height) < 0.6
                   and hypot(a.speed[0] - b.speed[0], a.speed[1] - b.speed[1]) > 0.04
                   for a in self.tracks for b in self.tracks)

    def _assign(self, costs, count: int) -> dict[int, PersonTrack]:
        """Pasangan terdekat dulu, lalu tukar dua pasangan selama jumlah biayanya turun."""
        by_id = {t.id: t for t in self.tracks}
        owner: dict[int, str] = {}
        for (i, key), _ in sorted(costs.items(), key=lambda item: item[1]):
            if i not in owner and key not in owner.values():
                owner[i] = key
        for _ in range(count):
            changed = False
            for i in owner:
                for j in owner:
                    a, b = costs.get((i, owner[j])), costs.get((j, owner[i]))
                    if i < j and a is not None and b is not None and a + b + 1e-9 < costs[i, owner[i]] + costs[j, owner[j]]:
                        owner[i], owner[j] = owner[j], owner[i]
                        changed = True
            if not changed:
                break
        return {i: by_id[key] for i, key in owner.items()}

    def _doubt(self, costs, owner):
        spot = {track.id: i for i, track in owner.items()}
        groups = []
        for i, track in owner.items():
            own = costs[i, track.id]
            for other in self.tracks:
                if other is track or (i, other.id) not in costs or not (track.names or other.names) or track.names == other.names:
                    continue
                j = spot.get(other.id)
                if j is None:
                    # Orang lain sedang tidak terlihat: bisa jadi dialah yang muncul di sini.
                    gap = costs[i, other.id] - own
                elif (j, track.id) in costs:
                    gap = costs[i, other.id] + costs[j, track.id] - own - costs[j, other.id]
                else:
                    continue
                if gap < self.SURE_MARGIN:
                    groups.append((track, other))
            if own > self.SURE_COST and track.names:
                groups.append((track,))
        for group in groups:
            self._unsure(group)

    @staticmethod
    def _unsure(group):
        names = set().union(*(t.names for t in group))
        for track in group:
            track.staff_id, track.maybe, track.denied = None, set(names), 0
            # Satu wajah yang cocok cukup untuk memasang kembali nama yang diragukan.
            track.votes = {name: 1 for name in names}

    def name(self, track: PersonTrack, staff_id: int):
        """Satu nama hanya untuk satu orang di kamera yang sama."""
        track.staff_id, track.maybe, track.votes = staff_id, set(), {staff_id: 1}
        for other in self.tracks:
            if other is not track and staff_id in other.names:
                other.staff_id = None if other.staff_id == staff_id else other.staff_id
                other.maybe.discard(staff_id)
                other.votes.pop(staff_id, None)


@dataclass
class Face:
    """Wajah di RAM. profile_id terisi setelah cocok dengan staf atau calon staf di server."""
    key: str
    samples: list
    first_seen: float
    last_seen: float
    count: int = 1
    photo: bytes | None = None
    photo_quality: float = 0.0
    submitted_id: int | None = None
    ignored: bool = False


class FaceGallery:
    STAFF_THRESHOLD = 0.42
    SAME_THRESHOLD = 0.42
    MARGIN = 0.04
    MAX_SAMPLES = 8
    MAX_FACES = 400

    def __init__(self, stay_seconds: float = 7200, gap_seconds: float = 1800, forget_seconds: float = 10800):
        self.stay_seconds, self.gap_seconds, self.forget_seconds = stay_seconds, gap_seconds, forget_seconds
        self.faces: dict[str, Face] = {}
        self.staff: dict[int, dict] = {}

    def set_staff(self, profiles: list[dict]):
        self.staff = {int(p["id"]): {**p, "matrix": np.array(p["embeddings"], np.float32)}
                      for p in profiles if p.get("embeddings")}
        for face in self.faces.values():
            # Profil yang dihapus Owner ("bukan staf") tidak diajukan lagi selama wajah itu masih di RAM.
            if face.submitted_id is not None and face.submitted_id not in self.staff:
                face.submitted_id, face.ignored = None, True

    def match_staff(self, embedding) -> int | None:
        scores = sorted(((float((p["matrix"] @ embedding).max()), pid) for pid, p in self.staff.items()), reverse=True)
        if not scores or scores[0][0] < self.STAFF_THRESHOLD:
            return None
        if len(scores) > 1 and scores[0][0] - scores[1][0] < self.MARGIN:
            return None
        return scores[0][1]

    def forget(self, now: float):
        """Buang wajah yang sudah lama tidak terlihat, juga saat toko tutup dan tidak ada wajah baru."""
        self.faces = {k: f for k, f in self.faces.items() if now - f.last_seen <= self.forget_seconds}

    def remember(self, embedding, now: float, photo: bytes | None = None, quality: float = 0.0) -> Face:
        self.forget(now)
        best, score = None, self.SAME_THRESHOLD
        for face in self.faces.values():
            similarity = max(float(np.dot(sample, embedding)) for sample in face.samples)
            if similarity >= score:
                best, score = face, similarity
        if best is None:
            if len(self.faces) >= self.MAX_FACES:
                del self.faces[min(self.faces.values(), key=lambda f: f.last_seen).key]
            best = Face(uuid.uuid4().hex, [embedding], now, now)
            self.faces[best.key] = best
        else:
            if now - best.last_seen > self.gap_seconds:
                best.first_seen, best.count = now, 0
            best.last_seen, best.count = now, best.count + 1
            # Sampel yang terlalu mirip tidak menambah informasi.
            if score < 0.85 and len(best.samples) < self.MAX_SAMPLES:
                best.samples.append(embedding)
        # Foto baru disimpan di RAM setelah orang itu cukup lama berada di toko.
        if photo and now - best.first_seen >= self.stay_seconds / 4 and quality > best.photo_quality:
            best.photo, best.photo_quality = photo, quality
        return best

    def candidates(self) -> list[Face]:
        """Wajah yang terus terlihat lebih dari batas (bawaan 2 jam) dan belum diajukan ke Owner."""
        # Dipanggil dari thread jaringan: salin dulu karena thread utama terus menambah wajah.
        return [f for f in list(self.faces.values()) if f.submitted_id is None and not f.ignored and f.photo
                and f.count >= 10 and f.last_seen - f.first_seen >= self.stay_seconds]

    def watching(self) -> dict:
        """Untuk layar Owner: berapa wajah belum bernama yang sedang dipantau, tanpa ciri wajahnya."""
        faces = [f for f in list(self.faces.values()) if not f.ignored and f.count >= 2]
        return {"faces": len(faces), "longest_minutes": int(max((f.last_seen - f.first_seen for f in faces), default=0) // 60)}

    def long_stay(self, key: str | None, seconds: float) -> bool:
        face = self.faces.get(key or "")
        return bool(face and (face.ignored is False) and face.last_seen - face.first_seen >= seconds)


class RecentKeys:
    """Orang yang sama tidak dihitung dua kali dalam jendela waktu ini."""

    def __init__(self, seconds: float = 1800):
        self.seconds = seconds
        self.seen: dict = {}

    def add(self, key, now: float) -> bool:
        self.seen = {k: t for k, t in self.seen.items() if now - t <= self.seconds}
        fresh = key not in self.seen
        self.seen[key] = now
        return fresh


@dataclass
class Meeting:
    staff_id: int
    customer: PersonTrack
    started: float
    last_near: float
    last_sure: float = 0.0


class ServiceCounter:
    """Customer dilayani: admin yang dikenal berdekatan dengan orang yang bukan staf minimal 15 detik, di mana pun."""

    def __init__(self, min_seconds: float = 15, distance: float = 1.1, gap_seconds: float = 6,
                 recent: RecentKeys | None = None):
        self.min_seconds, self.distance, self.gap_seconds = min_seconds, distance, gap_seconds
        self.meetings: dict[tuple, Meeting] = {}
        self.recent = recent or RecentKeys()

    def update(self, visible: list[PersonTrack], admins: set[int], is_staff, now: float) -> list[dict]:
        for admin, name in [(t, name) for t in visible for name in t.names & admins]:
            for other in visible:
                if other is admin or (is_staff(other) and not other.maybe):
                    continue
                if (admin.maybe or other.maybe) and (name, other.id) not in self.meetings:
                    # Pertemuan baru hanya dimulai saat jelas siapa adminnya dan siapa customernya.
                    continue
                ratio = other.height / admin.height
                if not 0.6 <= ratio <= 1.67 or body_distance(admin.foot, admin.height, other.foot, other.height) > self.distance:
                    continue
                meeting = self.meetings.setdefault((name, other.id), Meeting(name, other, now, now))
                meeting.last_near = now
                if not admin.maybe:
                    meeting.last_sure = now
        return self._close(now, is_staff, force=False)

    def pending(self) -> bool:
        """Ada pertemuan yang belum mencapai batas waktu."""
        return any(m.last_near - m.started < self.min_seconds for m in self.meetings.values())

    def flush(self, now: float, is_staff) -> list[dict]:
        return self._close(now, is_staff, force=True)

    def _close(self, now, is_staff, force) -> list[dict]:
        done = []
        for key, meeting in list(self.meetings.items()):
            if not force and now - meeting.last_near <= self.gap_seconds:
                continue
            del self.meetings[key]
            seconds = meeting.last_near - meeting.started
            # Bisa saja baru dikenali sebagai staf di tengah percakapan.
            if seconds < self.min_seconds or is_staff(meeting.customer) or meeting.last_sure - meeting.started < seconds / 2:
                continue
            if self.recent.add((meeting.staff_id, meeting.customer.person_key), now):
                done.append({"type": "served", "staff_id": meeting.staff_id, "seconds": round(seconds),
                             "verified": meeting.customer.face_checked, "start": meeting.started, "end": meeting.last_near})
        return done


@dataclass
class WorkState:
    last: float
    last_active: float
    seconds: float = 0
    idle: float = 0
    counting: bool = False


class IdleMeter:
    """Menganggur = terlihat kamera tetapi hampir tidak bergerak selama ambang waktu (bawaan 3 menit).

    Orang yang tidak terlihat kamera tidak dihitung menganggur maupun bekerja.
    """

    def __init__(self, idle_after: float = 180, gap_seconds: float = 8):
        self.idle_after, self.gap_seconds = idle_after, gap_seconds
        self.states: dict = {}

    def observe(self, key, active: bool, now: float):
        state = self.states.get(key)
        if state is None or now - state.last > self.gap_seconds:
            if state is None:
                state = self.states[key] = WorkState(now, now)
            state.last, state.last_active, state.counting = now, now, False
            return
        step = now - state.last
        state.last = now
        state.seconds += step
        if active:
            state.last_active, state.counting = now, False
        elif state.counting:
            state.idle += step
        elif now - state.last_active >= self.idle_after:
            state.counting = True
            state.idle += now - state.last_active

    def take(self, now: float) -> list[tuple]:
        """Ambil dan nolkan hitungan: [(key, detik terlihat, detik menganggur)]."""
        result = []
        for key, state in list(self.states.items()):
            if state.seconds >= 1 or state.idle >= 1:
                result.append((key, state.seconds, state.idle))
                state.seconds = state.idle = 0
            if now - state.last > 60:
                del self.states[key]
        return result


@dataclass
class Stay:
    start: float
    last: float


class Whereabouts:
    """Kapan dan di kamera mana staf bernama terlihat. Catatan ditutup setelah 5 menit tidak terlihat atau tiap 15 menit."""

    def __init__(self, gap_seconds: float = 300, max_seconds: float = 900):
        self.gap_seconds, self.max_seconds = gap_seconds, max_seconds
        self.stays: dict[tuple, Stay] = {}

    def see(self, staff_id: int, camera_id: int, now: float) -> list[dict]:
        key, stay = (staff_id, camera_id), self.stays.get((staff_id, camera_id))
        if stay is None:
            self.stays[key] = Stay(now, now)
            return []
        if now - stay.last <= self.gap_seconds and now - stay.start < self.max_seconds:
            stay.last = now
            return []
        # Bersambung: catatan berikutnya mulai di akhir catatan ini. Terputus: mulai dari sekarang.
        joined = now - stay.last <= self.gap_seconds
        self.stays[key] = Stay(stay.last if joined else now, now)
        return [self._event(key, stay)]

    def close(self, now: float, everything: bool = False) -> list[tuple[int, dict]]:
        done = [k for k, s in self.stays.items() if everything or now - s.last > self.gap_seconds]
        return [(key[1], self._event(key, self.stays.pop(key))) for key in done]

    def latest(self) -> list[tuple[int, int, float]]:
        """(staf, kamera, terakhir terlihat), satu baris per staf."""
        newest: dict[int, tuple] = {}
        for (staff_id, camera_id), stay in self.stays.items():
            if staff_id not in newest or stay.last > newest[staff_id][2]:
                newest[staff_id] = (staff_id, camera_id, stay.last)
        return list(newest.values())

    @staticmethod
    def _event(key, stay: Stay) -> dict:
        return {"type": "presence", "staff_id": key[0], "seconds": round(stay.last - stay.start), "verified": True,
                "start": stay.start, "end": stay.last}


class StorefrontCounter:
    """Orang yang berhenti di zona depan toko lebih dari 5 detik. Hanya lewat tidak dihitung."""

    def __init__(self, min_seconds: float = 5, max_move: float = 0.8, recent: RecentKeys | None = None):
        self.min_seconds, self.max_move = min_seconds, max_move
        self.anchors: dict[str, tuple] = {}
        self.recent = recent or RecentKeys()
        self.counted: set[str] = set()

    def update(self, visible: list[PersonTrack], zone, is_staff, now: float) -> list[dict]:
        if not zone:
            return []
        done = []
        for track in visible:
            if is_staff(track) or not inside(track.foot, zone):
                self.anchors.pop(track.id, None)
                continue
            foot, started = self.anchors.get(track.id, (track.foot, now))
            if body_distance(foot, track.height, track.foot, track.height) > self.max_move:
                foot, started = track.foot, now
            self.anchors[track.id] = (foot, started)
            if now - started > self.min_seconds and track.id not in self.counted:
                self.counted.add(track.id)
                if self.recent.add(track.person_key, now):
                    done.append({"type": "storefront", "staff_id": None, "seconds": round(now - started),
                                 "verified": track.face_checked, "start": started, "end": now})
        return done

    def pending(self) -> bool:
        """Ada orang di zona yang belum mencapai batas waktu."""
        return any(key not in self.counted for key in self.anchors)

    def forget(self, alive: set[str]):
        self.anchors = {k: v for k, v in self.anchors.items() if k in alive}
        self.counted &= alive


def vote_identity(tracker: PersonTracker, track: PersonTrack, staff_id: int | None):
    """Nama dipasang setelah dua pengenalan yang sama, dan diganti hanya bila wajah lain muncul dua kali."""
    if staff_id is None:
        return
    votes = track.votes
    votes[staff_id] = votes.get(staff_id, 0) + 1
    if votes[staff_id] >= 2:
        tracker.name(track, staff_id)
