from __future__ import annotations

"""Foto toko saat buka, ramai, dan menjelang tutup. Kepala semua orang yang terdeteksi disamarkan sebelum foto keluar."""

from collections import deque
from dataclasses import dataclass
from datetime import datetime
import re

import cv2

HOURS = re.compile(r"\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*")
# Lebih rendah dari ambang laporan: lebih baik menyamarkan benda daripada melewatkan wajah.
PRIVACY_CONFIDENCE = 0.2


def daily_kind(hours: str, clock: datetime) -> str | None:
    """"open" pada jam pertama, "close" pada 10 menit terakhir jam kerja. clock dalam WIB."""
    match = HOURS.fullmatch(hours or "")
    if not match:
        return None
    start, end = int(match[1]) * 60 + int(match[2]), int(match[3]) * 60 + int(match[4])
    minute = clock.hour * 60 + clock.minute
    if start <= minute < min(start + 60, end - 10):
        return "open"
    return "close" if max(start, end - 10) <= minute < end else None


def hide_heads(image, people: list[dict]):
    """Kotak-kotak kasar pada 40% bagian atas tiap orang, sedikit lebih lebar dari badannya."""
    height, width = image.shape[:2]
    for person in people:
        x1, y1, x2, y2 = person["box"]
        side, tall = (x2 - x1) * 0.15, y2 - y1
        left, right = int(max(0, x1 - side) * width), int(min(1, x2 + side) * width)
        top, bottom = int(max(0, y1 - tall * 0.08) * height), int(min(1, y1 + tall * 0.4) * height)
        if right - left < 2 or bottom - top < 2:
            continue
        small = cv2.resize(image[top:bottom, left:right], (4, 4), interpolation=cv2.INTER_AREA)
        image[top:bottom, left:right] = cv2.resize(small, (right - left, bottom - top), interpolation=cv2.INTER_NEAREST)
    return image


@dataclass
class ShopPhoto:
    kind: str
    camera_id: int
    people: int
    taken_at: datetime
    jpeg: bytes


class ShopPhotographer:
    def __init__(self, detector, hours: str, busy_people: int, busy_gap: float = 1800):
        self.detector, self.hours, self.busy_people, self.busy_gap = detector, hours, busy_people, busy_gap
        self.done: set[tuple] = set()
        self.streak: dict[int, int] = {}
        self.last_busy = float("-inf")
        self.outbox: deque = deque(maxlen=30)

    def due(self, camera_id: int, clock: datetime) -> bool:
        kind = daily_kind(self.hours, clock)
        return bool(kind) and (clock.date(), kind, camera_id) not in self.done

    def look(self, camera_id: int, image, customers: int, now: float, clock: datetime):
        """image: gambar utama, atau None bila belum ada pada giliran ini."""
        self.streak[camera_id] = self.streak.get(camera_id, 0) + 1 if customers >= self.busy_people else 0
        if image is None:
            return
        kind, day = daily_kind(self.hours, clock), clock.date()
        if kind and (day, kind, camera_id) not in self.done:
            self.done = {item for item in self.done if item[0] == day} | {(day, kind, camera_id)}
            self._take(kind, camera_id, image, customers, clock)
        elif self.streak[camera_id] >= 2 and now - self.last_busy >= self.busy_gap:
            self.last_busy = now
            self._take("busy", camera_id, image, customers, clock)

    def _take(self, kind, camera_id, image, customers, clock):
        people = self.detector.detect(image, PRIVACY_CONFIDENCE)
        # Gambar DVR gepeng dikembalikan ke 16:9.
        photo = hide_heads(cv2.resize(image, (1280, 720), interpolation=cv2.INTER_AREA), people)
        ok, jpeg = cv2.imencode(".jpg", photo, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if ok:
            self.outbox.append(ShopPhoto(kind, camera_id, customers, clock, jpeg.tobytes()))
