"""Deteksi orang ringan untuk jaga area terlarang: YOLOX-Nano lewat OpenCV DNN, tanpa PyTorch."""
from __future__ import annotations

import logging
import os
import threading

import cv2
import numpy as np

LOG = logging.getLogger("cctv")
INPUT_SIZE = 416
STRIDES = (8, 16, 32)


class FastNet:
    """Model yang sama lewat ONNX Runtime, sekitar lima kali lebih ringan daripada OpenCV DNN. Masukannya selalu 416x416."""

    def __init__(self, path: str):
        import onnxruntime
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = options.inter_op_num_threads = 1
        options.log_severity_level = 3
        self.session = onnxruntime.InferenceSession(path, options, providers=["CPUExecutionProvider"])
        self.name = self.session.get_inputs()[0].name

    def setInput(self, blob):
        self.blob = blob

    def forward(self):
        return self.session.run(None, {self.name: self.blob})[0]


def _grid(rows: int) -> tuple[np.ndarray, np.ndarray]:
    grids, strides = [], []
    for stride in STRIDES:
        across, down = INPUT_SIZE // stride, rows // stride
        xv, yv = np.meshgrid(np.arange(across), np.arange(down))
        grids.append(np.stack((xv, yv), 2).reshape(-1, 2))
        strides.append(np.full((across * down, 1), stride))
    return np.concatenate(grids).astype(np.float32), np.concatenate(strides).astype(np.float32)


class PersonDetector:
    """Satu jaringan untuk semua kamera (dikunci saat dipakai). Model baru dimuat saat pertama dibutuhkan."""

    def __init__(self, model_path: str | None = None, min_confidence: float | None = None, fast: bool = False):
        self.fast = fast
        self.model_path = model_path or os.getenv("CCTV_PERSON_MODEL", os.path.join(os.path.dirname(__file__), "models", "yolox_nano.onnx"))
        self.min_confidence = float(min_confidence if min_confidence is not None else os.getenv("CCTV_PERSON_MIN_CONFIDENCE", "0.45"))
        self._net = None
        self._lock = threading.Lock()
        self._grids: dict[int, tuple] = {}

    def _load(self):
        if self._net is None:
            if self.fast:
                try:
                    self._net = FastNet(self.model_path)
                except Exception as exc:
                    LOG.warning("ONNX Runtime tidak bisa dipakai (%s); deteksi orang memakai OpenCV", type(exc).__name__)
                    self.fast = False
            if self._net is None:
                self._net = cv2.dnn.readNetFromONNX(self.model_path)
            LOG.info("Model deteksi orang dimuat: %s", os.path.basename(self.model_path))
        return self._net

    def detect(self, frame, min_confidence: float | None = None) -> list[dict]:
        """Orang di frame: [{"box": [x1, y1, x2, y2] (0..1), "score": 0..1}], urut dari yang paling yakin."""
        minimum = self.min_confidence if min_confidence is None else min_confidence
        height, width = frame.shape[:2]
        # Stream DVR memampatkan 16:9 (960x1080, 352x288). Dilebarkan ke 4:3 saja: 16:9 penuh mengecilkan orang yang jauh.
        shown = max(width, height * 4 / 3)
        ratio = min(INPUT_SIZE / height, INPUT_SIZE / shown)
        resized = cv2.resize(frame, (int(shown * ratio), int(height * ratio)), interpolation=cv2.INTER_LINEAR)
        # Tinggi masukan cukup kelipatan 32 terdekat; menghitung bagian kosong hanya membuang CPU.
        with self._lock:
            self._load()
        rows = INPUT_SIZE if self.fast else min(INPUT_SIZE, -(-resized.shape[0] // 32) * 32)
        padded = np.full((rows, INPUT_SIZE, 3), 114, np.uint8)
        padded[:resized.shape[0], :resized.shape[1]] = resized
        blob = cv2.dnn.blobFromImage(padded, 1.0, (INPUT_SIZE, rows), swapRB=False)
        with self._lock:
            self._net.setInput(blob)
            output = self._net.forward()[0]
            grid, strides = self._grids.get(rows) or self._grids.setdefault(rows, _grid(rows))
        scores = output[:, 4] * output[:, 5]  # objectness × kelas 0 (person)
        keep = scores >= minimum
        if not keep.any():
            return []
        found, scores = output[keep], scores[keep]
        centers = (found[:, :2] + grid[keep]) * strides[keep]
        sizes = np.exp(found[:, 2:4]) * strides[keep]
        boxes = np.concatenate([centers - sizes / 2, sizes], axis=1) / ratio
        picked = cv2.dnn.NMSBoxes(boxes.tolist(), scores.tolist(), minimum, 0.45)
        result = []
        for index in np.array(picked).flatten():
            x, y, w, h = boxes[index]
            result.append({"box": [max(0.0, x / shown), max(0.0, y / height), min(1.0, (x + w) / shown), min(1.0, (y + h) / height)],
                           "score": float(scores[index])})
        return sorted(result, key=lambda item: item["score"], reverse=True)
