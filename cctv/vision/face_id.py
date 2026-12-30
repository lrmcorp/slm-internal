from __future__ import annotations

"""Deteksi dan pengenalan wajah lewat OpenCV: YuNet (MIT) dan SFace (Apache-2.0) dari OpenCV Zoo."""

import hashlib
import logging
import os
from pathlib import Path

import cv2
import numpy as np
import requests

LOG = logging.getLogger("cctv.people")
ZOO = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models"
MODELS = {
    "yunet.onnx": (f"{ZOO}/face_detection_yunet/face_detection_yunet_2023mar.onnx",
                   "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"),
    "sface.onnx": (f"{ZOO}/face_recognition_sface/face_recognition_sface_2021dec.onnx",
                   "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"),
}


def _digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch_models(folder: str) -> bool:
    """Unduh sekali ke volume; berkas yang sidik jarinya berbeda tidak pernah dipakai."""
    target = Path(folder)
    target.mkdir(parents=True, exist_ok=True)
    for name, (url, expected) in MODELS.items():
        path = target / name
        if path.exists() and _digest(path) == expected:
            continue
        part = path.with_suffix(".part")
        try:
            with requests.get(url, stream=True, timeout=(10, 60)) as reply:
                reply.raise_for_status()
                with part.open("wb") as output:
                    for block in reply.iter_content(1 << 16):
                        output.write(block)
            if _digest(part) != expected:
                raise ValueError("sidik jari berbeda")
            os.replace(part, path)
        except (requests.RequestException, OSError, ValueError) as exc:
            part.unlink(missing_ok=True)
            LOG.warning("Model wajah %s belum tersedia: %s", name, type(exc).__name__)
            return False
    return True


class FaceReader:
    def __init__(self, folder: str, min_width: int = 40):
        self.min_width = min_width
        self.detector = cv2.FaceDetectorYN.create(str(Path(folder) / "yunet.onnx"), "", (320, 320), 0.8)
        self.recognizer = cv2.FaceRecognizerSF.create(str(Path(folder) / "sface.onnx"), "")

    def read(self, frame, box: list[float]) -> tuple | None:
        """Wajah terbesar pada bagian atas tubuh: (embedding ternormalisasi, potongan wajah, lebar piksel)."""
        height, width = frame.shape[:2]
        x1, y1, x2, y2 = box
        margin = (x2 - x1) * 0.15
        crop = frame[int(max(0, y1 - 0.03) * height):int(min(1, y1 + (y2 - y1) * 0.5) * height),
                     int(max(0, x1 - margin) * width):int(min(1, x2 + margin) * width)]
        if crop.shape[0] < 20 or crop.shape[1] < 20:
            return None
        if width / height < 1.2:
            crop = cv2.resize(crop, None, fx=2, fy=1, interpolation=cv2.INTER_CUBIC)
        scale = 480 / max(crop.shape[:2])
        if scale < 1:
            crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        self.detector.setInputSize((crop.shape[1], crop.shape[0]))
        _, faces = self.detector.detect(crop)
        if faces is None:
            return None
        face = max(faces, key=lambda f: f[2] * f[3])
        if face[2] < self.min_width:
            return None
        return self._embed(crop, face), self._cut(crop, face), float(face[2])

    def _embed(self, image, face):
        embedding = self.recognizer.feature(self.recognizer.alignCrop(image, face)).flatten().astype(np.float32)
        return embedding / max(1e-6, float(np.linalg.norm(embedding)))

    @staticmethod
    def _cut(image, face):
        x, y, w, h = face[:4]
        pad = 0.35
        return image[int(max(0, y - h * pad)):int(y + h * (1 + pad)), int(max(0, x - w * pad)):int(x + w * (1 + pad))]

    def _find(self, image):
        self.detector.setInputSize((image.shape[1], image.shape[0]))
        faces = self.detector.detect(image)[1]
        return [] if faces is None else sorted(faces, key=lambda f: -f[2] * f[3])

    def enroll(self, image) -> tuple[str | None, list, np.ndarray | None]:
        """Foto unggahan Owner: (alasan gagal, embedding, potongan wajah)."""
        scale = 640 / max(image.shape[:2])
        if scale < 1:
            image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        faces = [f for f in self._find(image) if f[2] >= 60]
        if not faces:
            return "no_face", [], None
        if len(faces) > 1 and faces[1][2] > 0.5 * faces[0][2]:
            return "many_faces", [], None
        return None, [self._embed(image, faces[0])], self._cut(image, faces[0])
