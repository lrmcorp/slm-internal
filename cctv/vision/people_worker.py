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
import struct
import subprocess
import threading
import time
import uuid

os.environ.setdefault("OPENCV_LOG_LEVEL", "FATAL")
os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "-8")
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|threads;1")
import cv2
import requests

import numpy as np

from face_id import FaceReader, fetch_models
from live_video import FFMPEG, with_resolved_host
from logic import inside
from people_logic import (FaceGallery, IdleMeter, PersonTracker, RecentKeys, ServiceCounter, StorefrontCounter, Whereabouts, vote_identity)
from person_detector import PersonDetector
from runtime import redact, via_relay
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
    """Stream utama, hanya frame kunci supaya ringan: untuk wajah dan orang yang jauh."""

    process = None

    def run(self):
        delay = 5.0
        while not (self.stop.is_set() or self.closed.is_set()):
            command = [FFMPEG, "-nostdin", "-v", "quiet", "-threads", "1", "-skip_frame", "nokey",
                       "-rtsp_transport", "tcp", "-timeout", "15000000", "-i", with_resolved_host(self.source), "-an",
                       "-vf", f"select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,{self.interval * 0.9:.2f})",
                       "-fps_mode", "passthrough", "-c:v", "bmp", "-f", "image2pipe", "-"]
            self.process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            try:
                while not (self.stop.is_set() or self.closed.is_set()):
                    head = self.process.stdout.read(6)
                    if len(head) < 6 or head[:2] != b"BM":
                        break
                    body = self.process.stdout.read(struct.unpack("<I", head[2:])[0] - 6)
                    frame = cv2.imdecode(np.frombuffer(head + body, np.uint8), cv2.IMREAD_COLOR)
                    if frame is None:
                        break
                    with self._lock:
                        self._frame = frame
                    self.last_frame, delay = time.monotonic(), 5.0
            finally:
                self.process.kill()
                self.process.stdout.close()
                self.process.wait()
            self.closed.wait(delay)
            delay = min(60.0, delay * 2)

    def close(self):
        super().close()
        if self.process is not None:
            self.process.kill()


def small_stream(url: str) -> str | None:
    """Sub-stream (…02) untuk alamat stream utama DVR Hikvision (…01)."""
    found = re.fullmatch(r"(rtsp.*/Streaming/Channels/\d+)01(\?.*)?", url)
    return f"{found[1]}02{found[2] or ''}" if found else None


class CpuBudget:
    """Memperjarang pemeriksaan bila CPU server lebih lambat dari perkiraan, supaya beban tetap di sekitar batas."""

    def __init__(self, share: float, now: float, used: float):
        self.share, self.checked, self.used, self.stretch = share, now, used, 1.0

    def update(self, now: float, used: float):
        if now - self.checked < 15:
            return
        load = (used - self.used) / (now - self.checked)
        self.checked, self.used = now, used
        wanted = self.stretch * (1.15 if load > self.share else 0.9 if load < 0.8 * self.share else 1)
        self.stretch = min(2.0, max(1.0, wanted))


def clothing_look(frame, box) -> np.ndarray | None:
    """Sebaran warna pakaian di tengah badan: 12 warna dan 4 tingkat terang untuk hitam, abu, dan putih."""
    height, width = frame.shape[:2]
    x1, y1, x2, y2 = box
    side, tall = (x2 - x1) * 0.25, y2 - y1
    crop = frame[int((y1 + tall * 0.25) * height):int((y1 + tall * 0.6) * height), int((x1 + side) * width):int((x2 - side) * width)]
    if crop.shape[0] < 4 or crop.shape[1] < 4:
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
        self.detector = detector or PersonDetector()
        self.faces = faces
        self.model_folder = os.getenv("CCTV_FACE_MODEL_DIR", "/var/lib/cctv-faces")
        self.hours = os.getenv("CCTV_PEOPLE_HOURS", "07:00-19:00")
        self.interval = 1 / number("CCTV_PEOPLE_FPS", 0.5, 0.3, 3)
        self.budget = CpuBudget(number("CCTV_PEOPLE_CPU_PERCENT", 17, 5, 100) / 100, time.monotonic(), time.process_time())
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
        self.staff_roles: dict[int, str | None] = {}
        self.last_seen: list[tuple] = []
        self.outbox: deque = deque(maxlen=2000)
        self.network = ThreadPoolExecutor(1, thread_name_prefix="kirim")
        self.pending = None

    def is_staff(self, track) -> bool:
        """Staf bernama, calon staf, atau orang yang sudah lama di toko (rekan yang belum diberi nama)."""
        return track.staff_id is not None or self.gallery.long_stay(track.face_key, self.colleague_seconds)

    def process(self, state: CameraState, frame, now: float, sharp=None, faces: bool = True):
        """frame: gambar untuk gerakan. sharp: frame kunci stream utama bila ada, untuk deteksi dan wajah."""
        moving = state.moved(frame)
        if not moving and not state.tracker.tracks and now - state.last_detect < 10:
            return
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
        for track in sorted(due, key=lambda t: (t.staff_id is not None, t.last_face_try))[:2]:
            track.last_face_try = now
            found = self.faces.read(frame, track.box)
            if found is None:
                continue
            embedding, photo, width = found
            staff_id = self.gallery.match_staff(embedding)
            if staff_id is not None:
                vote_identity(track, staff_id)
                continue
            if track.staff_id is not None:
                continue
            track.face_checked = True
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
            "cameras": [i for i, feed in self.feeds.items() if now - feed.last_frame < 30]})
        reply.raise_for_status()
        return reply.json()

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
        wanted = {}
        for camera in data["cameras"]:
            url = os.getenv(camera["stream_env_key"], "")
            if url:
                small = small_stream(url)
                wanted[int(camera["id"])] = via_relay(url), via_relay(small) if small else None
                state = self.cameras.setdefault(int(camera["id"]), CameraState(int(camera["id"]), self.served, self.looked))
                state.zones = camera["zones"] or []
        for camera_id, (source, small) in wanted.items():
            feed = self.feeds.get(camera_id)
            if feed is None or not feed.is_alive():
                self.feeds[camera_id] = CameraFeed(camera_id, small or source, min(1.0, self.interval) * 0.9, self.stop)
                self.feeds[camera_id].start()
            if small and (camera_id not in self.sharp or not self.sharp[camera_id].is_alive()):
                self.sharp[camera_id] = SharpFeed(camera_id, source, self.interval, self.stop)
                self.sharp[camera_id].start()

    def close_feeds(self, now: float):
        for feed in [*self.feeds.values(), *self.sharp.values()]:
            feed.close()
        self.feeds.clear()
        self.sharp.clear()
        for state in self.cameras.values():
            self.queue(state.id, state.service.flush(now, self.is_staff), now)
            state.tracker.tracks.clear()
            state.visible = []

    def next_frames(self, camera_id: int, now: float) -> tuple | None:
        """(frame, sharp, wajah boleh dibaca) bila giliran kamera ini, atau None."""
        state, feed, sharp = self.cameras[camera_id], self.feeds[camera_id], self.sharp.get(camera_id)
        # Batas 5 dan 15 detik perlu dicek lebih rapat selama ada orang yang belum terhitung.
        if state.storefront.pending() or state.service.pending():
            wait = min(1.0, self.interval) * min(1.5, self.budget.stretch)
        else:
            wait = self.interval * self.budget.stretch
        if now - state.last_turn < wait:
            return None
        frame = feed.take()
        if frame is None:
            # Stream kecil putus: frame kunci stream utama tetap dipakai.
            frame = sharp.take() if sharp and now - feed.last_frame > 15 else None
            return None if frame is None else (frame, None, True)
        return frame, sharp.take() if sharp else None, sharp is None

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
                    LOG.warning("Sinkron laporan orang gagal: %s", redact(type(exc).__name__))
                self.pending = None
            if self.pending is None and now - last_sync >= (30 if active else 300):
                self.last_seen = self.whereabouts.latest()
                self.pending, last_sync = self.network.submit(self.sync, active), now
            worked = False
            self.budget.update(now, time.process_time())
            for camera_id in list(self.feeds):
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
                    customers = sum(not self.is_staff(t) for t in state.visible)
                    self.photos.look(camera_id, frame if faces else sharp, customers, now, datetime.now(WIB))
                except Exception as exc:  # satu frame rusak tidak boleh mematikan pekerja dan menghapus wajah di RAM
                    LOG.warning("Frame kamera %d dilewati: %s", camera_id, type(exc).__name__)
            self.stop.wait(0.05 if worked else 0.2 if active else 5)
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
