from __future__ import annotations

"""Laporan staf dan customer dari kamera. Proses terpisah dari worker.py supaya scan QR tidak ikut terganggu.

Wajah yang belum dikenal hanya ada di RAM; yang dikirim ke server hanya angka laporan dan calon staf (terlihat > 2 jam).
"""

from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import logging
import os
import re
import signal
import threading
import time
import uuid

os.environ.setdefault("OPENCV_LOG_LEVEL", "FATAL")
os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "-8")
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|threads;1")
import av
import cv2
import requests

import numpy as np

from face_id import FaceReader, fetch_models
from logic import inside
from people_logic import (FaceGallery, IdleMeter, PersonTracker, RecentKeys, ServiceCounter, StorefrontCounter, Whereabouts, vote_identity)
from person_detector import PersonDetector
from runtime import camera_url, via_relay
from shop_photo import ShopPhotographer

cv2.setNumThreads(1)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(threadName)s] %(message)s")
LOG = logging.getLogger("cctv.people")
WIB = timezone(timedelta(hours=7))


def number(name: str, default: float, low: float, high: float) -> float:
    try:
        return max(low, min(high, float(os.getenv(name, "") or default)))
    except ValueError:
        return default


def open_now(hours: str, now: datetime | None = None) -> bool:
    """Jam kerja "07:00-19:00" dalam WIB; format salah dianggap selalu buka."""
    match = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*", hours or "")
    if not match:
        return True
    start, end = int(match[1]) * 60 + int(match[2]), int(match[3]) * 60 + int(match[4])
    current = (now or datetime.now(timezone.utc)).astimezone(WIB)
    minute = current.hour * 60 + current.minute
    return start <= minute < end if start < end else minute >= start or minute < end


def zone_of(zones, kind: str):
    return next((z["points"] for z in zones or [] if z.get("type") == kind and len(z.get("points") or []) >= 3), None)


def open_image(codec: str, data: bytes, header: bytes | None = None):
    """Buka satu gambar kunci H.264/H.265. header: SPS/PPS dari pembuka RTSP, untuk DVR yang tidak mengulangnya di gambar."""
    decoder = av.CodecContext.create(codec, "r")
    decoder.thread_count = 1
    if header:
        decoder.extradata = header
    return (decoder.decode(av.Packet(data)) + decoder.decode(None))[0].to_ndarray(format="bgr24")


class CameraFeed(threading.Thread):
    """Membaca satu kamera dan hanya menyimpan satu frame terbaru."""

    def __init__(self, camera_id: int, source: str, interval: float, stop: threading.Event):
        super().__init__(name=f"feed-{camera_id}", daemon=True)
        self.camera_id, self.source, self.interval = camera_id, source, interval
        self.stop, self.closed = stop, threading.Event()
        self._lock, self._frame = threading.Lock(), None
        self.last_frame = float("-inf")

    def close(self):
        self.closed.set()

    def peek(self, after: float):
        """Frame terbaru bila lebih baru dari yang terakhir dilihat, tanpa mengambilnya."""
        with self._lock:
            return None if self._frame is None or self.last_frame <= after else self._frame

    def take(self):
        with self._lock:
            frame, self._frame = self._frame, None
            return frame

    def run(self):
        delay = 5.0
        while not (self.stop.is_set() or self.closed.is_set()):
            capture = cv2.VideoCapture(self.source, cv2.CAP_FFMPEG,
                                       [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 10000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 10000])
            while capture.isOpened() and not (self.stop.is_set() or self.closed.is_set()):
                if not capture.grab():
                    break
                now = time.monotonic()
                if now - self.last_frame < self.interval:
                    continue
                ok, frame = capture.retrieve()
                if not ok:
                    break
                with self._lock:
                    self._frame = frame
                self.last_frame, delay = now, 5.0
            capture.release()
            self.closed.wait(delay)
            delay = min(60.0, delay * 2)


class SharpFeed(CameraFeed):
    """Hanya frame kunci supaya ringan: stream utama untuk wajah, stream kecil untuk kamera yang sedang sepi."""

    # Jarak antar frame kunci yang sebenarnya, mengikuti setelan DVR.
    period = 2.0

    def fresh(self, now: float) -> bool:
        """Frame lama tidak dipakai: orangnya sudah berpindah dari tempat di gambar itu."""
        return self._frame is not None and now - self.last_frame <= 0.5

    def take(self):
        packed = super().take()
        try:
            return None if packed is None else open_image(*packed)
        except (av.error.FFmpegError, IndexError):
            return None

    def almost(self, now: float) -> bool:
        return abs(now - self.last_frame - self.period) < 0.5

    def run(self):
        delay = 5.0
        while not (self.stop.is_set() or self.closed.is_set()):
            try:
                with av.open(self.source, options={"rtsp_transport": "tcp", "timeout": "15000000"}) as stream:
                    codec = stream.streams.video[0].codec_context
                    # Paket hanya dilewatkan; membuka gambar baru dilakukan di take(), jadi yang tidak dipakai tidak memakan CPU.
                    for packet in stream.demux(video=0):
                        if self.stop.is_set() or self.closed.is_set():
                            break
                        now = time.monotonic()
                        if not packet.size or not packet.is_keyframe or now - self.last_frame < self.interval * 0.9:
                            continue
                        with self._lock:
                            self._frame = codec.name, bytes(packet), codec.extradata
                        if now - self.last_frame < 15:
                            self.period = now - self.last_frame
                        self.last_frame, delay = now, 5.0
            except (av.error.FFmpegError, OSError, ValueError, IndexError):
                pass
            self.closed.wait(delay)
            delay = min(60.0, delay * 2)


def small_stream(url: str) -> str | None:
    """Sub-stream (…02) untuk alamat stream utama DVR Hikvision (…01)."""
    found = re.fullmatch(r"(rtsp.*/Streaming/Channels/\d+)01(\?.*)?", url)
    return f"{found[1]}02{found[2] or ''}" if found else None


class CpuBudget:
    """Memperjarang pemeriksaan bila CPU server lebih lambat dari perkiraan, supaya beban tetap di sekitar batas."""

    LONGEST = 8.0

    def __init__(self, share: float, now: float, used: float):
        self.share, self.checked, self.used, self.stretch = share, now, used, 1.0

    def update(self, now: float, used: float):
        if now - self.checked < 15:
            return
        load = (used - self.used) / (now - self.checked)
        self.checked, self.used = now, used
        ratio = load / self.share
        self.stretch = min(self.LONGEST, max(1.0, self.stretch * (min(1.5, ratio) if ratio > 1 else max(0.8, ratio + 0.1) if ratio < 0.85 else 1)))


def clothing_look(frame, box) -> np.ndarray | None:
    """Warna kepala, baju, dan celana. Dipisah supaya staf berseragam sama tetap bisa dibedakan dari kerudung atau celananya."""
    parts = [colours_in(frame, box, *part) for part in ((0.02, 0.15), (0.22, 0.5), (0.55, 0.85))]
    return None if any(p is None for p in parts) else np.concatenate([w * p for w, p in zip((0.25, 0.45, 0.3), parts)])


def colours_in(frame, box, top: float, bottom: float) -> np.ndarray | None:
    """Sebaran 12 warna dan 4 tingkat terang untuk hitam, abu, dan putih."""
    height, width = frame.shape[:2]
    x1, y1, x2, y2 = (min(1.0, max(0.0, v)) for v in box)
    side, tall = (x2 - x1) * 0.25, y2 - y1
    crop = frame[int((y1 + tall * top) * height):int((y1 + tall * bottom) * height), int((x1 + side) * width):int((x2 - side) * width)]
    if crop.shape[0] < 3 or crop.shape[1] < 3:
        return None
    hue, saturation, value = cv2.split(cv2.cvtColor(cv2.resize(crop, (16, 24), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2HSV))
    vivid = (saturation > 50) & (value > 40)
    bins = np.where(vivid, hue // 15, 12 + value // 64)
    counts = np.bincount(bins.ravel(), minlength=16).astype(np.float32)
    # Warna di batas dua kelompok tidak boleh melompat hanya karena cahaya berubah sedikit.
    colours = 0.6 * counts[:12] + 0.2 * np.roll(counts[:12], 1) + 0.2 * np.roll(counts[:12], -1)
    padded = np.pad(counts[12:], 1, mode="edge")
    greys = 0.6 * counts[12:] + 0.2 * padded[:-2] + 0.2 * padded[2:]
    both = np.concatenate([colours, greys])
    return both / both.sum()


# Jeda antar gambar untuk mengikuti gerak orang di stream kecil.
FOLLOW_SECONDS = 0.2
# Titik di kepala dan badan, dalam bagian lebar dan tinggi kotak orang.
BODY_POINTS = np.float32([(x, y) for x in (0.3, 0.43, 0.57, 0.7) for y in (0.1, 0.22, 0.34, 0.46, 0.58)])


def tiny(gray):
    return cv2.GaussianBlur(cv2.resize(gray, (88, 72), interpolation=cv2.INTER_AREA), (3, 3), 0)


class CameraState:
    def __init__(self, camera_id: int, served: RecentKeys | None = None, looked: RecentKeys | None = None):
        self.id = camera_id
        self.zones: list = []
        self.tracker = PersonTracker()
        self.service = ServiceCounter(min_seconds=number("CCTV_SERVED_SECONDS", 15, 3, 600), recent=served)
        self.storefront = StorefrontCounter(min_seconds=number("CCTV_STOREFRONT_SECONDS", 5, 1, 300), recent=looked)
        self.thumb = None
        self.last_detect = self.last_turn = float("-inf")
        self.visible: list = []
        self.crops: dict[str, tuple] = {}
        self.glance_image, self.last_glance = None, float("-inf")
        # Riwayat sekitar 3 detik: gambar mini dan pergeseran tiap orang saat itu.
        self.past: deque = deque(maxlen=15)
        self.people_at = self.close_at = self.sharp_at = float("-inf")

    def follow(self, frame, now: float):
        """Geser kotak orang mengikuti gerak gambar di antara dua deteksi, supaya yang berpapasan tidak tertukar."""
        tracks = [t for t in self.tracker.tracks if now - t.last_seen <= 4]
        gray = cv2.cvtColor(cv2.resize(frame, (352, 288), interpolation=cv2.INTER_AREA) if frame.shape[1] > 360 else frame, cv2.COLOR_BGR2GRAY)
        previous, elapsed = self.glance_image, now - self.last_glance
        self.glance_image, self.last_glance = gray, now
        if previous is None or not tracks or not 0 < elapsed <= 1:
            self.past.clear()
            return
        height, width = gray.shape
        boxes = np.float32([t.box for t in tracks])
        corner, size = boxes[:, None, :2], boxes[:, None, 2:] - boxes[:, None, :2]
        points = corner + BODY_POINTS[None] * size
        # Titik yang tertutup orang di depan akan ikut bergerak bersama orang itu.
        covered = ((points[:, :, None] >= boxes[None, None, :, :2]) & (points[:, :, None] <= boxes[None, None, :, 2:])).all(-1)
        covered &= (boxes[None, :, 3] > boxes[:, None, 3])[:, None]
        usable = ~covered.any(-1) & (points >= 0).all(-1) & (points < 1).all(-1)
        moves, valid = np.zeros_like(points), usable.copy()
        if usable.any():
            start = (points[usable] * (width, height)).astype(np.float32).reshape(-1, 1, 2)
            end, ok, _ = cv2.calcOpticalFlowPyrLK(previous, gray, start, None, winSize=(15, 15), maxLevel=3)
            back, again, _ = cv2.calcOpticalFlowPyrLK(gray, previous, end, None, winSize=(15, 15), maxLevel=3)
            moves[usable] = (end - start).reshape(-1, 2) / (width, height)
            valid[usable] = (ok.ravel() == 1) & (again.ravel() == 1) & (np.abs(back - start).max(axis=(1, 2)) < 1.5)
        for track, own, good in zip(tracks, moves, valid):
            if good.sum() >= 6:
                dx, dy = (float(v) for v in np.median(own[good], axis=0))
                track.speed = tuple(0.5 * old + 0.5 * new / elapsed for old, new in zip(track.speed, (dx, dy)))
            else:
                dx, dy = track.speed[0] * elapsed, track.speed[1] * elapsed
            track.shift(dx, dy)
        self.tracker.mix()
        self.past.append((tiny(gray), {t.id: t.moved for t in self.tracker.tracks}))

    def moves_since(self, sharp, now: float) -> dict[str, tuple[float, float]]:
        """Pergeseran tiap orang sejak gambar tajam diambil. Stream utama bisa tiba lebih lambat dari stream kecil."""
        if not self.past or now - self.last_glance > 1:
            return {}
        image = tiny(cv2.cvtColor(sharp, cv2.COLOR_BGR2GRAY))
        then = min(self.past, key=lambda old: float(cv2.absdiff(old[0], image).mean()))[1]
        return {t.id: (t.moved[0] - then[t.id][0], t.moved[1] - then[t.id][1]) for t in self.tracker.tracks if t.id in then}

    def notice(self, now: float):
        """Kapan terakhir ada orang, dan kapan staf bernama terakhir bersama orang lain."""
        if self.visible:
            self.people_at = now
        if len(self.visible) > 1 and any(t.names for t in self.tracker.tracks) or self.storefront.pending():
            self.close_at = now

    def hurry(self) -> bool:
        return self.storefront.pending() or self.service.pending() or self.tracker.crossing()

    def moved(self, frame) -> bool:
        thumb = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA),
                                              cv2.COLOR_BGR2GRAY), (3, 3), 0)
        previous, self.thumb = self.thumb, thumb
        return previous is None or (cv2.absdiff(previous, thumb) > 18).mean() > 0.003

    def body_active(self, frame, track, threshold: float) -> bool:
        """Gerak tangan/badan di dalam kotak orang, atau orangnya berpindah tempat."""
        height, width = frame.shape[:2]
        previous = self.crops.get(track.id)
        # Kotak lama dipakai untuk kedua frame supaya getaran kotak deteksi tidak terbaca sebagai gerakan.
        box = previous[0] if previous else track.box
        if previous and abs(track.foot[0] - (box[0] + box[2]) / 2) + abs(track.foot[1] - box[3]) > 0.25 * track.height:
            box, previous = track.box, None
            moved = True
        else:
            moved = False
        x1, x2 = int(box[0] * width), max(int(box[0] * width) + 2, int(box[2] * width))
        y1, y2 = int(box[1] * height), max(int(box[1] * height) + 2, int(box[3] * height))
        gray = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame[y1:y2, x1:x2], (48, 96), interpolation=cv2.INTER_AREA),
                                             cv2.COLOR_BGR2GRAY), (3, 3), 0)
        self.crops[track.id] = (box, gray)
        if moved or previous is None:
            return True
        return (cv2.absdiff(previous[1], gray) > 22).mean() > threshold


class PeopleWorker:
    def __init__(self, session=None, detector=None, faces=None):
        self.api = os.getenv("CCTV_API_BASE", "http://web:8000").rstrip("/")
        self.session = session or requests.Session()
        self.session.headers["X-CCTV-Ingest-Token"] = os.environ["CCTV_INGEST_TOKEN"]
        self.stop = threading.Event()
        self.detector = detector or PersonDetector(fast=True)
        self.faces = faces
        # Model wajah dipakai thread utama (kamera) dan thread jaringan (foto unggahan) bergantian.
        self.face_lock = threading.Lock()
        self.model_folder = os.getenv("CCTV_FACE_MODEL_DIR", "/var/lib/cctv-faces")
        self.hours = os.getenv("CCTV_PEOPLE_HOURS", "07:00-19:00")
        self.interval = 1 / number("CCTV_PEOPLE_FPS", 0.5, 0.3, 3)
        self.budget = CpuBudget(number("CCTV_PEOPLE_CPU_PERCENT", 13, 5, 100) / 100, time.monotonic(), time.process_time())
        self.motion_threshold = number("CCTV_IDLE_MOTION", 0.02, 0.001, 0.5)
        self.colleague_seconds = number("CCTV_COLLEAGUE_MINUTES", 45, 5, 600) * 60
        # Dipakai bersama semua kamera: orang yang sama di dua kamera dihitung satu kali.
        self.served, self.looked = RecentKeys(), RecentKeys()
        self.gallery = FaceGallery(stay_seconds=number("CCTV_STAFF_STAY_MINUTES", 120, 1, 1440) * 60)
        self.whereabouts = Whereabouts()
        self.idle = IdleMeter(idle_after=number("CCTV_IDLE_SECONDS", 180, 20, 3600))
        self.photos = ShopPhotographer(self.detector, self.hours, int(number("CCTV_BUSY_PEOPLE", 4, 2, 50)))
        self.cameras: dict[int, CameraState] = {}
        self.feeds: dict[int, CameraFeed] = {}
        self.sharp: dict[int, SharpFeed] = {}
        self.close: dict[int, CameraFeed] = {}
        self.sources: dict[int, tuple] = {}
        # Stream utama memakai internet toko, jadi yang terbuka bersamaan dibatasi dan digilir.
        self.max_sharp = int(number("CCTV_PEOPLE_MAX_MAIN_STREAMS", 6, 1, 32))
        self.opened: dict[int, float] = {}
        # Mengikuti gerak antar gambar memakai CPU terus-menerus, jadi jumlah kameranya dibatasi.
        self.max_close = int(number("CCTV_PEOPLE_MAX_CLOSE", 4, 0, 32))
        self.staff_roles: dict[int, str | None] = {}
        self.last_seen: list[tuple] = []
        self.outbox: deque = deque(maxlen=2000)
        self.network = ThreadPoolExecutor(1, thread_name_prefix="kirim")
        self.pending = None

    def is_staff(self, track) -> bool:
        """Staf bernama, calon staf, atau orang yang sudah lama di toko (rekan yang belum diberi nama)."""
        return bool(track.names) or self.gallery.long_stay(track.face_key, self.colleague_seconds)

    def process(self, state: CameraState, frame, now: float, sharp=None, faces: bool = True):
        """frame: gambar untuk gerakan. sharp: frame kunci stream utama bila ada, untuk deteksi dan wajah."""
        moving = state.moved(frame)
        if not moving and not state.tracker.tracks and now - state.last_detect < 60:
            return
        # Deteksi dan wajah dibaca di posisi saat gambar tajam diambil, lalu posisinya digeser ke saat ini.
        since = state.moves_since(sharp, now) if sharp is not None else {}
        for track in state.tracker.tracks:
            dx, dy = since.get(track.id, (0, 0))
            track.shift(-dx, -dy)
        if not moving and state.visible and now - state.last_detect < 5:
            # Gambar tidak berubah, jadi orang yang sama masih di tempatnya.
            visible = state.visible
            for track in visible:
                track.last_seen = now
        else:
            state.last_detect = now
            image = frame if sharp is None else sharp
            people = [{**person, "look": clothing_look(image, person["box"])} for person in self.detector.detect(image)]
            visible = state.visible = state.tracker.update(people, now)
        if faces or sharp is not None:
            self.identify(state, frame if sharp is None else sharp, visible, now)
        for track in state.tracker.tracks:
            dx, dy = since.get(track.id, (0, 0))
            track.shift(dx, dy)
        alive = {t.id for t in state.tracker.tracks}
        state.storefront.forget(alive)
        state.crops = {k: v for k, v in state.crops.items() if k in alive}
        admins = {i for i, role in self.staff_roles.items() if role == "admin"}
        self.queue(state.id, state.service.update(visible, admins, self.is_staff, now), now)
        self.queue(state.id, state.storefront.update(visible, zone_of(state.zones, "storefront_zone"), self.is_staff, now), now)
        packing = zone_of(state.zones, "packing_area")
        for track in visible:
            if track.staff_id is not None:
                self.queue(state.id, self.whereabouts.see(track.staff_id, state.id, now), now)
            role = self.staff_roles.get(track.staff_id)
            if role == "packing" or (track.staff_id is None and packing and inside(track.foot, packing)):
                key = (track.staff_id, state.id if track.staff_id is None else None, track.id if track.staff_id is None else None)
                self.idle.observe(key, state.body_active(frame, track, self.motion_threshold), now)

    @staticmethod
    def face_pause(track) -> float:
        """Detik sebelum wajah dicoba lagi: nama dan wajah yang sudah tercatat cukup dicek sesekali."""
        return 15 if track.staff_id is not None else 8 if track.face_key and not track.votes else 2

    def identify(self, state: CameraState, frame, visible, now: float):
        if self.faces is None:
            return
        # Paling banyak dua wajah per frame; yang belum dikenal didahulukan.
        due = [t for t in visible if now - t.last_face_try >= self.face_pause(t)]
        for track in sorted(due, key=lambda t: (not t.maybe, t.staff_id is not None, t.last_face_try))[:2]:
            track.last_face_try = now
            with self.face_lock:
                found = self.faces.read(frame, track.box)
            if found is None:
                continue
            embedding, photo, width = found
            staff_id = self.gallery.match_staff(embedding)
            if staff_id is not None:
                vote_identity(state.tracker, track, staff_id)
                continue
            if track.staff_id is not None:
                continue
            track.face_checked = True
            track.denied += 1
            if track.maybe and track.denied >= 2:
                # Satu kali tidak cocok bisa karena wajah staf sedang menoleh.
                track.maybe, track.votes = set(), {}
            ok, jpeg = cv2.imencode(".jpg", photo, [cv2.IMWRITE_JPEG_QUALITY, 88]) if photo.size else (False, None)
            track.face_key = self.gallery.remember(embedding, now, jpeg.tobytes() if ok else None, width).key

    def queue(self, camera_id: int | None, events: list[dict], now: float):
        clock = datetime.now(timezone.utc)
        for event in events:
            start, end = event.pop("start"), event.pop("end")
            self.outbox.append({**event, "source_event_id": str(uuid.uuid4()), "camera_id": camera_id,
                                "started_at": (clock - timedelta(seconds=now - start)).isoformat(),
                                "ended_at": (clock - timedelta(seconds=now - end)).isoformat()})

    def collect_whereabouts(self, now: float, everything: bool = False):
        for camera_id, event in self.whereabouts.close(now, everything):
            self.queue(camera_id, [event], now)

    def seen_now(self) -> list[dict]:
        clock, now = datetime.now(timezone.utc), time.monotonic()
        return [{"staff_id": staff, "camera_id": camera, "at": (clock - timedelta(seconds=now - last)).isoformat()}
                for staff, camera, last in self.last_seen]

    def collect_idle(self, now: float):
        totals: dict = {}
        for (staff_id, camera_id, _), seconds, idle in self.idle.take(now):
            total = totals.setdefault((staff_id, camera_id), [0.0, 0.0])
            total[0] += seconds
            total[1] += idle
        for (staff_id, camera_id), (seconds, idle) in totals.items():
            self.queue(camera_id, [{"type": "activity", "staff_id": staff_id, "seconds": round(seconds),
                                    "idle_seconds": round(idle), "verified": staff_id is not None,
                                    "start": now, "end": now}], now)

    def sync(self, active: bool):
        """Jalan di thread jaringan: kirim laporan, ajukan calon staf, ambil nama staf dan zona terbaru."""
        if self.faces is None and fetch_models(self.model_folder):
            self.faces = FaceReader(self.model_folder, int(number("CCTV_FACE_MIN_WIDTH", 40, 20, 200)))
            LOG.info("Pengenalan wajah aktif")
        while self.outbox:
            batch = [self.outbox[i] for i in range(min(100, len(self.outbox)))]
            reply = self.session.post(f"{self.api}/api/ingest/people/events", json={"events": batch}, timeout=15)
            if reply.status_code == 422:
                LOG.error("Laporan orang ditolak server; %d catatan dibuang", len(batch))
            else:
                reply.raise_for_status()
            sent = {event["source_event_id"] for event in batch}
            while self.outbox and self.outbox[0]["source_event_id"] in sent:
                self.outbox.popleft()
        for face in list(self.gallery.candidates()):
            clock, now = datetime.now(timezone.utc), time.monotonic()
            try:
                self.submit_candidate(face, clock, now)
            except (requests.RequestException, ValueError, KeyError) as exc:
                # Nama staf dan zona tetap diperbarui; calon ini dicoba lagi di putaran berikutnya.
                LOG.warning("Calon staf belum terkirim: %s", type(exc).__name__)
        while self.photos.outbox:
            photo = self.photos.outbox[0]
            try:
                self.submit_photo(photo)
            except requests.RequestException as exc:
                LOG.warning("Foto toko belum terkirim: %s", type(exc).__name__)
                break
            if self.photos.outbox and self.photos.outbox[0] is photo:
                self.photos.outbox.popleft()
        now = time.monotonic()
        reply = self.session.post(f"{self.api}/api/ingest/people/sync", timeout=15, json={
            "active": active, "faces_ready": self.faces is not None, "staff_seen": self.seen_now(),
            "watching": self.gallery.watching(),
            "cameras": [i for i, feed in self.feeds.items() if now - feed.last_frame < 30]})
        reply.raise_for_status()
        data = reply.json()
        for profile_id in data.get("enroll", []) if self.faces else []:
            try:
                self.enroll(int(profile_id))
            except (requests.RequestException, ValueError, cv2.error) as exc:
                LOG.warning("Foto karyawan belum terbaca: %s", type(exc).__name__)
        return data

    def enroll(self, profile_id: int):
        """Baca wajah dari foto yang diunggah Owner, lalu kirim ciri wajahnya."""
        address = f"{self.api}/api/ingest/people/enroll/{profile_id}"
        photo = self.session.get(f"{address}/photo", timeout=15)
        photo.raise_for_status()
        image = cv2.imdecode(np.frombuffer(photo.content, np.uint8), cv2.IMREAD_COLOR)
        error, found, cut = "bad_photo", [], None
        if image is not None:
            with self.face_lock:
                error, found, cut = self.faces.enroll(image)
        if error:
            reply = self.session.post(address, data={"error": error}, timeout=15)
        else:
            jpeg = cv2.imencode(".jpg", cut, [cv2.IMWRITE_JPEG_QUALITY, 88])[1].tobytes()
            reply = self.session.post(address, timeout=15, files={"photo": ("wajah.jpg", jpeg, "image/jpeg")},
                                      data={"embeddings": json.dumps([[round(float(v), 5) for v in e] for e in found])})
        reply.raise_for_status()
        LOG.info("Foto karyawan dibaca: %s", error or "berhasil")

    def submit_photo(self, photo):
        reply = self.session.post(f"{self.api}/api/ingest/people/moments", timeout=15, data={
            "kind": photo.kind, "camera_id": photo.camera_id, "people": photo.people, "taken_at": photo.taken_at.isoformat(),
        }, files={"photo": ("toko.jpg", photo.jpeg, "image/jpeg")})
        if reply.status_code == 422:
            LOG.error("Foto toko ditolak server dan dibuang")
        else:
            reply.raise_for_status()

    def submit_candidate(self, face, clock, now: float):
        reply = self.session.post(f"{self.api}/api/ingest/people/candidates", timeout=15, data={
            "face_key": face.key,
            "embeddings": json.dumps([[round(float(v), 5) for v in sample] for sample in list(face.samples)]),
            "first_seen_at": (clock - timedelta(seconds=now - face.first_seen)).isoformat(),
        }, files={"photo": ("wajah.jpg", face.photo, "image/jpeg")})
        reply.raise_for_status()
        face.submitted_id = int(reply.json()["id"])
        LOG.info("Calon staf dikirim untuk diberi nama")

    def apply(self, data: dict):
        self.staff_roles = {int(p["id"]): p.get("role") for p in data["staff"]}
        self.gallery.set_staff(data["staff"])
        for state in self.cameras.values():
            for track in state.tracker.tracks:
                if track.staff_id is not None and track.staff_id not in self.staff_roles:
                    track.staff_id, track.votes = None, {}
                track.maybe &= self.staff_roles.keys()
        wanted = {}
        for camera in data["cameras"]:
            url = camera_url(camera["stream_env_key"])
            if url:
                small = small_stream(url)
                wanted[int(camera["id"])] = via_relay(url), via_relay(small) if small else None
                state = self.cameras.setdefault(int(camera["id"]), CameraState(int(camera["id"]), self.served, self.looked))
                state.zones = camera["zones"] or []
        self.sources = wanted
        for camera_id, (source, small) in wanted.items():
            self.keep(self.feeds, camera_id, True, lambda: SharpFeed(camera_id, small, self.interval, self.stop) if small
                      else CameraFeed(camera_id, source, min(1.0, self.interval) * 0.9, self.stop))

    @staticmethod
    def keep(feeds: dict, camera_id: int, wanted: bool, make):
        feed = feeds.get(camera_id)
        if wanted and (feed is None or not feed.is_alive()):
            feeds[camera_id] = make()
            feeds[camera_id].start()
        elif not wanted and feed is not None:
            feeds.pop(camera_id).close()

    def tune(self, now: float, clock: datetime):
        """Buka stream yang berat hanya di kamera yang memerlukannya."""
        needy = []
        together = sorted((c for c in self.sources if c in self.feeds and now - self.cameras[c].close_at < 20),
                          key=lambda c: (c not in self.close, -self.cameras[c].close_at))[:self.max_close]
        for camera_id, (source, small) in self.sources.items():
            if not small or camera_id not in self.feeds:
                continue
            state = self.cameras[camera_id]
            self.keep(self.close, camera_id, camera_id in together,
                      lambda: CameraFeed(camera_id, small, FOLLOW_SECONDS * 0.9, self.stop))
            broken = -1e9 < self.feeds[camera_id].last_frame < now - 15
            if now - state.people_at < 30 or broken or self.photos.due(camera_id, clock):
                needy.append(camera_id)
        for camera_id in [c for c in self.sharp if c not in needy]:
            self.sharp.pop(camera_id).close()
            self.opened.pop(camera_id, None)
        waiting = [c for c in needy if c not in self.sharp]
        oldest = sorted((c for c in self.sharp if now - self.opened.get(c, now) > 60), key=lambda c: self.opened[c])
        for camera_id in oldest[:max(0, len(self.sharp) + len(waiting) - self.max_sharp)]:
            self.sharp.pop(camera_id).close()
            self.opened.pop(camera_id, None)
        for camera_id in sorted(waiting, key=lambda c: self.cameras[c].sharp_at)[:max(0, self.max_sharp - len(self.sharp))]:
            source = self.sources[camera_id][0]
            self.keep(self.sharp, camera_id, True, lambda: SharpFeed(camera_id, source, self.interval, self.stop))
            self.opened[camera_id] = self.cameras[camera_id].sharp_at = now
        for camera_id in list(self.sharp):
            source = self.sources[camera_id][0]
            self.keep(self.sharp, camera_id, True, lambda: SharpFeed(camera_id, source, self.interval, self.stop))

    def close_feeds(self, now: float):
        for feeds in (self.feeds, self.sharp, self.close):
            for feed in feeds.values():
                feed.close()
            feeds.clear()
        self.opened.clear()
        for state in self.cameras.values():
            self.queue(state.id, state.service.flush(now, self.is_staff), now)
            state.tracker.tracks.clear()
            state.visible = []

    def follow(self, camera_id: int):
        """Hanya untuk kamera tempat staf bernama berada di dekat orang lain."""
        feed, state = self.close[camera_id], self.cameras[camera_id]
        frame = feed.peek(state.last_glance)
        if frame is not None:
            state.follow(frame, feed.last_frame)

    def next_frames(self, camera_id: int, now: float) -> tuple | None:
        """(frame, sharp, wajah boleh dibaca) bila giliran kamera ini, atau None."""
        state, feed, sharp = self.cameras[camera_id], self.feeds[camera_id], self.sharp.get(camera_id)
        near = self.close.get(camera_id)
        if near and now - near.last_frame < 1:
            feed = near
        # Batas 5 dan 15 detik perlu dicek lebih rapat selama ada orang yang belum terhitung.
        if state.hurry():
            wait = min(1.0, self.interval) * self.budget.stretch ** 0.5
        else:
            wait = self.interval * self.budget.stretch
        elapsed, fresh = now - state.last_turn, sharp is not None and sharp.fresh(now)
        # Giliran mengikuti kedatangan gambar tajam, supaya wajah dan posisi berasal dari saat yang sama.
        if elapsed < (0.45 * wait if fresh else wait) or (sharp and not fresh and elapsed < wait + 1 and sharp.almost(now)):
            return None
        frame = feed.take()
        if frame is None:
            # Stream kecil putus: frame kunci stream utama tetap dipakai.
            frame = sharp.take() if sharp and now - feed.last_frame > 15 else None
            return None if frame is None else (frame, None, True)
        return frame, sharp.take() if fresh else None, not self.sources.get(camera_id, (None, None))[1]

    def run(self):
        last_sync = last_idle = float("-inf")
        LOG.info("Laporan staf dan customer aktif, jam %s WIB", self.hours)
        while not self.stop.is_set():
            now = time.monotonic()
            active = open_now(self.hours)
            if not active and self.feeds:
                self.close_feeds(now)
            if now - last_idle >= 300 or not active:
                self.collect_idle(now)
                self.collect_whereabouts(now, everything=not active)
                self.gallery.forget(now)
                last_idle = now
            if self.pending is not None and self.pending.done():
                try:
                    data = self.pending.result()
                    if active:
                        self.apply(data)
                except Exception as exc:
                    LOG.warning("Sinkron laporan orang gagal: %s %s", type(exc).__name__,
                                getattr(getattr(exc, "response", None), "status_code", ""))
                self.pending = None
            if self.pending is None and now - last_sync >= (30 if active else 300):
                self.last_seen = self.whereabouts.latest()
                self.pending, last_sync = self.network.submit(self.sync, active), now
            worked = False
            self.budget.update(now, time.process_time())
            self.tune(now, datetime.now(WIB))
            for camera_id in sorted(self.feeds, key=lambda c: self.cameras[c].last_turn):
                for near in self.close:
                    self.follow(near)
                now = time.monotonic()
                frames = self.next_frames(camera_id, now)
                if frames is None:
                    continue
                worked = True
                self.cameras[camera_id].last_turn = now
                frame, sharp, faces = frames
                try:
                    state = self.cameras[camera_id]
                    self.process(state, frame, now, sharp, faces)
                    state.notice(now)
                    customers = sum(not self.is_staff(t) for t in state.visible)
                    self.photos.look(camera_id, frame if faces else sharp, customers, now, datetime.now(WIB))
                except Exception as exc:  # satu frame rusak tidak boleh mematikan pekerja dan menghapus wajah di RAM
                    LOG.warning("Frame kamera %d dilewati: %s", camera_id, type(exc).__name__)
            self.stop.wait(0.05 if worked or self.close else 0.2 if active else 5)
        now = time.monotonic()
        self.close_feeds(now)
        self.collect_idle(now)
        self.last_seen = self.whereabouts.latest()
        self.collect_whereabouts(now, everything=True)
        try:
            self.network.submit(self.sync, False).result(timeout=8)
        except Exception as exc:
            LOG.warning("Laporan terakhir belum terkirim: %s", type(exc).__name__)


def main():
    if os.getenv("CCTV_PEOPLE_ENABLED", "true").strip().lower() in ("0", "false", "no", "off"):
        LOG.info("Laporan staf dan customer dimatikan (CCTV_PEOPLE_ENABLED=false)")
        threading.Event().wait()
        return
    worker = PeopleWorker()
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, lambda *_: worker.stop.set())
    worker.run()
    # Laporan sudah terkirim. Thread kamera bisa masih di dalam FFmpeg dan membuat proses crash saat keluar biasa.
    logging.shutdown()
    os._exit(0)


if __name__ == "__main__":
    main()
