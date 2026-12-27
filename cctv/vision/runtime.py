"""Bagian bersama proses vision multi-kamera: antrian kerja terbatas dan penyensoran URL di log."""

from __future__ import annotations

from collections import deque
from concurrent.futures import Future
import logging
import os
import re
import threading

LOG = logging.getLogger("cctv")
_CREDENTIALS = re.compile(r"(rtsps?://)[^/@\s]+@", re.IGNORECASE)


def redact(text) -> str:
    """Hapus user:password dari URL RTSP sebelum ditulis ke log."""
    return _CREDENTIALS.sub(r"\1***@", str(text))


_DVR_CHANNEL = re.compile(r"/Streaming/Channels/([0-9]+)(?:[?].*)?$")


def channel_list(value: str | None) -> list[int]:
    """"1-16" atau "1,2,5-8" menjadi nomor kanal DVR."""
    found = set()
    for part in (value or "").replace(" ", "").split(","):
        match = re.fullmatch(r"(\d{1,2})(?:-(\d{1,2}))?", part)
        if match:
            found.update(range(int(match[1]), int(match[2] or match[1]) + 1))
    return sorted(n for n in found if 1 <= n <= 32)


def camera_url(key: str) -> str:
    """Alamat kamera. Kanal di CCTV_CHANNELS tanpa alamat sendiri memakai DVR yang sama dengan kamera lain."""
    url = os.getenv(key, "")
    match = re.fullmatch(r"CCTV_CAMERA_(\d+)_URL", key or "")
    if url or not match or int(match[1]) not in channel_list(os.getenv("CCTV_CHANNELS")):
        return url
    known = (v for k, v in sorted(os.environ.items()) if re.fullmatch(r"CCTV_CAMERA_\d+_URL", k) and v.startswith("rtsp") and _DVR_CHANNEL.search(v))
    template = next(known, "")
    return re.sub(r"(/Streaming/Channels/)\d+(0[1-9])", rf"\g<1>{match[1]}\g<2>", template)


def via_relay(url: str) -> str:
    """Alamat yang sama lewat relay go2rtc di stack (CCTV_RTSP_RELAY, mis. rtsp://go2rtc:8554).

    Satu sambungan ke DVR per stream dipakai bersama oleh pembaca QR dan live dashboard; relay meneruskan
    paket apa adanya (tanpa decode ulang), jadi resolusi dan ketajaman untuk QR tidak berubah. Tanpa relay,
    atau untuk alamat yang bukan kanal Hikvision, alamat asli dikembalikan.
    """
    relay = os.getenv("CCTV_RTSP_RELAY", "").strip().rstrip("/")
    match = _DVR_CHANNEL.search(str(url or ""))
    if not relay or not match or not str(url).startswith("rtsp"):
        return url
    return f"{relay}/ch{match.group(1)}"


class DropOldestExecutor:
    """Kumpulan thread dengan antrian berbatas.

    Kalau antrian penuh, tugas terlama yang belum mulai dibuang (dan dicatat) supaya frame
    lama tidak menumpuk di RAM saat jaringan atau API lambat.
    """

    def __init__(self, name: str, workers: int = 1, max_queue: int = 4):
        self.name = name
        self.max_queue = max(1, int(max_queue))
        self.dropped = 0
        self._queue: deque = deque()
        self._cv = threading.Condition()
        self._closed = False
        self._threads = [threading.Thread(target=self._run, name=f"{name}-{index}", daemon=True)
                         for index in range(max(1, int(workers)))]
        for thread in self._threads:
            thread.start()

    def submit(self, fn, *args, **kwargs) -> Future:
        future: Future = Future()
        with self._cv:
            if self._closed:
                raise RuntimeError(f"Antrian {self.name} sudah ditutup")
            if len(self._queue) >= self.max_queue:
                old_future, old_fn, _, _ = self._queue.popleft()
                old_future.cancel()
                self.dropped += 1
                LOG.warning("Antrian %s penuh (%d); tugas terlama %s dibuang (total dibuang %d)",
                            self.name, self.max_queue, getattr(old_fn, "__name__", "?"), self.dropped)
            self._queue.append((future, fn, args, kwargs))
            self._cv.notify()
        return future

    def pending(self) -> int:
        with self._cv:
            return len(self._queue)

    def _run(self):
        while True:
            with self._cv:
                while not self._queue and not self._closed:
                    self._cv.wait()
                if not self._queue:
                    return
                future, fn, args, kwargs = self._queue.popleft()
            if not future.set_running_or_notify_cancel():
                continue
            try:
                future.set_result(fn(*args, **kwargs))
            except BaseException as exc:  # diteruskan ke pemanggil lewat future
                future.set_exception(exc)

    def shutdown(self, wait: bool = True):
        """Tolak tugas baru; tugas yang sudah antre tetap diselesaikan."""
        with self._cv:
            self._closed = True
            self._cv.notify_all()
        if wait:
            for thread in self._threads:
                thread.join()
