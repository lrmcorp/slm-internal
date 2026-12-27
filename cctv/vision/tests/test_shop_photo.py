from datetime import datetime
import os
from pathlib import Path
import sys
import unittest
from unittest import mock

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("CCTV_INGEST_TOKEN", "x" * 32)
import people_worker as pw
from person_detector import PersonDetector
from shop_photo import ShopPhotographer, daily_kind, hide_heads

FIXTURE = str(Path(__file__).parent / "fixtures" / "person.jpg")
at = lambda hour, minute=0, day=27: datetime(2026, 12, day, hour, minute, tzinfo=pw.WIB)


class ShopPhotoTest(unittest.TestCase):
    def camera(self, people=()):
        return ShopPhotographer(mock.Mock(detect=mock.Mock(return_value=list(people))), "07:00-19:00", 4)

    def kinds(self, camera):
        return [(p.kind, p.camera_id) for p in camera.outbox]

    def test_opening_and_closing_windows(self):
        times = (at(6, 59), at(7), at(7, 59), at(8), at(18, 49), at(18, 50), at(18, 59), at(19))
        self.assertEqual([None, "open", "open", None, None, "close", "close", None], [daily_kind("07:00-19:00", t) for t in times])
        self.assertIsNone(daily_kind("buka", at(7)))
        self.assertIsNone(daily_kind("20:00-04:00", at(20)))

    def test_one_photo_per_camera_per_day_and_waits_for_the_main_stream(self):
        camera, image = self.camera(), np.zeros((1080, 960, 3), np.uint8)
        camera.look(1, None, 0, 0, at(7))
        self.assertEqual([], self.kinds(camera))
        for number, day in ((1, 27), (1, 27), (2, 27), (1, 28)):
            camera.look(number, image, 0, 0, at(7, 5, day))
        self.assertEqual([("open", 1), ("open", 2), ("open", 1)], self.kinds(camera))
        self.assertEqual((720, 1280), cv2.imdecode(np.frombuffer(camera.outbox[0].jpeg, np.uint8), 1).shape[:2])

    def test_busy_needs_two_checks_and_waits_thirty_minutes(self):
        camera, image = self.camera(), np.zeros((1080, 960, 3), np.uint8)
        for now, customers in ((0, 5), (2, 1), (4, 4), (6, 4), (8, 9), (1700, 9), (1810, 9)):
            camera.look(1, image, customers, now, at(12))
        self.assertEqual([4, 9], [p.people for p in camera.outbox])

    def test_heads_are_unrecognisable_and_the_rest_is_untouched(self):
        image = cv2.resize(cv2.imread(FIXTURE), (700, 700))
        people = PersonDetector().detect(image, 0.2)
        hidden = hide_heads(image.copy(), people)
        x1, y1, x2, y2 = [int(v * 700) for v in people[0]["box"]]
        head = hidden[y1:y1 + int((y2 - y1) * 0.35), x1:x2]
        self.assertLessEqual(len(np.unique(head.reshape(-1, 3), axis=0)), 16)
        self.assertTrue((hidden[int(y1 + (y2 - y1) * 0.6):, :] == image[int(y1 + (y2 - y1) * 0.6):, :]).all() or len(people) > 1)

    def test_rejected_photo_is_dropped_and_failed_one_is_kept(self):
        worker = pw.PeopleWorker(mock.Mock(headers={}), mock.Mock(detect=mock.Mock(return_value=[])), mock.Mock())
        for status, left in ((503, 1), (422, 0)):
            worker.photos.outbox.clear()
            worker.photos._take("open", 1, np.zeros((90, 160, 3), np.uint8), 0, at(7))
            reply = mock.Mock(status_code=status, json=lambda: {})
            reply.raise_for_status.side_effect = pw.requests.HTTPError() if status == 503 else None
            worker.session.post.side_effect = lambda url, **_: reply if url.endswith("moments") else mock.Mock(json=lambda: {})
            worker.sync(True)
            self.assertEqual(left, len(worker.photos.outbox))


if __name__ == "__main__":
    unittest.main()
