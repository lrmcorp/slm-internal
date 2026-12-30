from datetime import datetime, timezone
import os
import subprocess
import tempfile
import threading
import time
import unittest
from unittest import mock

import cv2
import numpy as np

from people_logic import FaceGallery, IdleMeter, PersonTracker, PersonTrack, ServiceCounter, RecentKeys, StorefrontCounter, Whereabouts, look_difference, vote_identity
from live_video import FFMPEG
os.environ.setdefault("CCTV_INGEST_TOKEN", "x" * 32)
import people_worker as pw


def person(x, y=0.9, height=0.5, width=0.12):
    return {"box": [x - width / 2, y - height, x + width / 2, y], "score": 0.9}


def track(name, x, staff_id=None, checked=True):
    return PersonTrack(name, person(x)["box"], 0, 0, staff_id=staff_id, face_checked=checked)


def vector(seed, noise=0.0):
    base = np.random.default_rng(seed).normal(size=128)
    if noise:
        base += np.random.default_rng(seed + 999).normal(size=128) * noise
    return (base / np.linalg.norm(base)).astype(np.float32)


staff = lambda t: t.staff_id is not None


class TrackerTest(unittest.TestCase):
    def test_same_person_keeps_id_and_two_people_stay_apart(self):
        tracker = PersonTracker()
        a, b = tracker.update([person(.2), person(.7)], 0)
        for second in range(1, 6):
            seen = tracker.update([person(.7 - .02 * second), person(.2 + .02 * second)], second)
            self.assertEqual({a.id, b.id}, {t.id for t in seen})
        self.assertAlmostEqual(.3, a.foot[0], 3)

    def test_name_needs_two_votes(self):
        tracker, t = PersonTracker(), track("a", .5)
        tracker.tracks = [t]
        vote_identity(tracker, t, 3)
        self.assertIsNone(t.staff_id)
        vote_identity(tracker, t, 3)
        self.assertEqual(3, t.staff_id)
        vote_identity(tracker, t, 4)
        self.assertEqual(3, t.staff_id)

    def test_name_belongs_to_one_person_per_camera(self):
        tracker, a, b = PersonTracker(), track("a", .2, 3), track("b", .7)
        tracker.tracks = [a, b]
        for _ in range(2):
            vote_identity(tracker, b, 3)
        self.assertEqual((None, 3), (a.staff_id, b.staff_id))


class CrossingTest(unittest.TestCase):
    """Dua orang saling menutupi, lalu terpisah lagi."""
    def cross(self, admin_look, customer_look):
        tracker = PersonTracker()
        admin = tracker.update([{**person(.4), "look": admin_look}, {**person(.6), "look": customer_look}], 0)[0]
        tracker.name(admin, 1)
        tracker.update([{**person(.48), "look": admin_look}, {**person(.52), "look": customer_look}], 1)
        seen = tracker.update([{**person(.35), "look": admin_look}, {**person(.65), "look": customer_look}], 2)
        return tracker, admin, seen

    def test_different_clothes_keep_the_name(self):
        look = ClothingTest().look
        _, admin, seen = self.cross(look((60, 60, 200)), look((200, 90, 40)))
        self.assertEqual([1, None], [t.staff_id for t in seen])

    def test_same_clothes_lose_the_name_until_one_face_match(self):
        look = ClothingTest().look((60, 60, 200))
        tracker, _, seen = self.cross(look, look)
        self.assertEqual([None, None], [t.staff_id for t in seen])
        self.assertEqual([{1}, {1}], [t.maybe for t in seen])
        vote_identity(tracker, seen[1], 1)
        self.assertEqual([(None, set()), (1, set())], [(t.staff_id, t.maybe) for t in seen])


class FlowTest(unittest.TestCase):
    def test_box_follows_the_person_between_detections_and_rewinds_to_an_older_picture(self):
        rng = np.random.default_rng(3)
        ground, body = rng.integers(90, 110, (288, 352, 3), np.uint8), rng.integers(0, 255, (18, 6, 3), np.uint8).repeat(8, 0).repeat(8, 1)
        def scene(x):
            image = ground.copy()
            image[100:244, x:x + 48] = body
            return image
        state = pw.CameraState(1)
        start = [100 / 352, 100 / 288, 148 / 352, 244 / 288]
        t = PersonTrack("a", list(start), 0, 0)
        state.tracker.tracks = [t]
        for step in range(6):
            t.last_seen = step * .2
            state.follow(scene(100 + 4 * step), step * .2)
        self.assertAlmostEqual(120 / 352, t.box[0], 2)
        dx, dy = state.moves_since(scene(108), 1.0)["a"]
        self.assertAlmostEqual(12 / 352, dx, 2)
        self.assertAlmostEqual(0, dy, 2)


class ClothingTest(unittest.TestCase):
    def look(self, colour, light=1.0):
        frame = np.clip(np.full((288, 352, 3), colour, float) * light, 0, 255).astype(np.uint8)
        return pw.clothing_look(frame, [.4, .2, .6, .9])

    def test_same_clothes_in_other_light_stay_similar_and_other_clothes_differ(self):
        red, blue, black, white = (60, 60, 200), (200, 90, 40), (40, 40, 40), (210, 210, 210)
        for colour in (red, blue, black, white):
            for light in (.7, 1.2):
                self.assertLess(look_difference(self.look(colour), self.look(colour, light)), PersonTracker.OTHER_PERSON)
        self.assertGreater(look_difference(self.look(red), self.look(blue)), PersonTracker.OTHER_PERSON)
        self.assertGreater(look_difference(self.look(black), self.look(white)), PersonTracker.OTHER_PERSON)
        self.assertEqual(0, look_difference(None, self.look(red)))

    def test_customer_does_not_take_over_the_name_of_a_hidden_admin(self):
        red, blue = self.look((60, 60, 200)), self.look((200, 90, 40))
        for customer_look, taken in ((blue, False), (red, True)):
            tracker = PersonTracker()
            admin = tracker.update([{**person(.45), "look": red}], 0)[0]
            admin.staff_id = 1
            other = tracker.update([{**person(.55), "look": customer_look}], 2)[0]
            self.assertEqual(taken, other is admin)
            self.assertIs(admin, tracker.update([{**person(.45), "look": red}], 4)[0])


class WhereaboutsTest(unittest.TestCase):
    def test_stays_join_split_and_follow_the_newest_camera(self):
        where, events = Whereabouts(), []
        for now in range(0, 1000, 10):
            events += where.see(1, 14, now)
        self.assertEqual([(0, 890)], [(e["start"], e["end"]) for e in events])
        where.see(1, 12, 1005)
        self.assertEqual([(1, 12, 1005)], where.latest())
        self.assertEqual([], where.close(1100))
        closed = where.close(1295)
        self.assertEqual([(14, 890, 990)], [(camera, e["start"], e["end"]) for camera, e in closed])
        self.assertEqual([12], [camera for camera, _ in where.close(1300, everything=True)])

    def test_gap_is_not_counted_as_present(self):
        where = Whereabouts()
        where.see(1, 14, 0)
        where.see(1, 14, 100)
        event = where.see(1, 14, 700)[0]
        self.assertEqual((0, 100, 100), (event["start"], event["end"], event["seconds"]))
        self.assertEqual(700, where.stays[(1, 14)].start)


class ServedTest(unittest.TestCase):
    def meet(self, seconds, x=.6, other=None, admins={1}):
        counter, events = ServiceCounter(), []
        admin, customer = track("admin", .5, 1), other or track("c", x)
        for now in range(seconds + 1):
            events += counter.update([admin, customer], admins, staff, now)
        for now in range(seconds + 1, seconds + 8):
            events += counter.update([admin], admins, staff, now)
        return events

    def test_fifteen_seconds_counts_once(self):
        events = self.meet(15)
        self.assertEqual(1, len(events))
        self.assertEqual((1, 15, True), (events[0]["staff_id"], events[0]["seconds"], events[0]["verified"]))

    def test_short_far_colleague_or_non_admin_does_not_count(self):
        self.assertEqual([], self.meet(14))
        self.assertEqual([], self.meet(60, x=.95))
        self.assertEqual([], self.meet(60, other=track("b", .6, 2)))
        self.assertEqual([], self.meet(60, admins={9}))

    def test_name_in_doubt_for_a_moment_continues_but_mostly_doubtful_does_not_count(self):
        for sure, expected in ((range(0, 12), 1), (range(0, 3), 0)):
            counter, events = ServiceCounter(), []
            admin, customer = track("admin", .5, 1), track("c", .6)
            for now in range(20):
                admin.staff_id, admin.maybe = (1, set()) if now in sure else (None, {1})
                events += counter.update([admin, customer], {1}, lambda t: bool(t.names), now)
            events += counter.flush(20, lambda t: bool(t.names))
            self.assertEqual(expected, len(events))

    def test_same_face_is_not_counted_twice(self):
        counter, events = ServiceCounter(), []
        for start, name in ((0, "c1"), (100, "c2")):
            customer = track(name, .6)
            customer.face_key = "wajah"
            for now in range(start, start + 20):
                events += counter.update([track("admin", .5, 1), customer], {1}, staff, now)
            events += counter.update([], {1}, staff, start + 30)
        self.assertEqual(1, len(events))


class IdleTest(unittest.TestCase):
    def test_idle_counts_from_the_start_of_stillness(self):
        meter = IdleMeter(idle_after=180)
        for now in range(0, 61):
            meter.observe("a", True, now)
        for now in range(61, 361):
            meter.observe("a", False, now)
        self.assertEqual([("a", 360, 300)], meter.take(360))
        self.assertEqual([], meter.take(361))

    def test_short_pause_and_absence_are_not_idle(self):
        meter = IdleMeter(idle_after=180)
        for now in range(0, 170):
            meter.observe("a", False, now)
        meter.observe("a", False, 5000)
        self.assertEqual([("a", 169, 0)], meter.take(5000))


class StorefrontTest(unittest.TestCase):
    ZONE = [[0, .5], [1, .5], [1, 1], [0, 1]]

    def test_standing_counts_and_passing_does_not(self):
        counter, events = StorefrontCounter(), []
        still, passing = track("s", .3), track("p", .1)
        for now in range(12):
            passing.box = person(.05 + .08 * now)["box"]
            events += counter.update([still, passing], self.ZONE, staff, now)
        self.assertEqual(1, len(events))
        self.assertEqual([], StorefrontCounter().update([still], None, staff, 1))


class GalleryTest(unittest.TestCase):
    def stay(self, gallery, seconds, step=60, start=0):
        for now in range(start, start + seconds + 1, step):
            face = gallery.remember(vector(1, .2 if now % 120 else 0), now, b"foto", 60)
        return face

    def test_candidate_only_after_two_hours_of_continuous_presence(self):
        gallery = FaceGallery()
        self.stay(gallery, 7140)
        self.assertEqual([], gallery.candidates())
        face = self.stay(gallery, 60, start=7200)
        self.assertEqual([face], gallery.candidates())

    def test_long_gap_restarts_the_clock_and_customer_photo_is_not_kept(self):
        gallery = FaceGallery()
        face = self.stay(gallery, 1700)
        self.assertIsNone(face.photo)
        self.stay(gallery, 5500, start=4000)
        self.assertEqual([], gallery.candidates())

    def test_watching_reports_only_numbers(self):
        gallery = FaceGallery()
        self.assertEqual({"faces": 0, "longest_minutes": 0}, gallery.watching())
        gallery.remember(vector(2), 0)
        self.stay(gallery, 4500)
        self.assertEqual({"faces": 1, "longest_minutes": 75}, gallery.watching())

    def test_unseen_faces_leave_ram(self):
        gallery = FaceGallery()
        gallery.remember(vector(1), 0)
        gallery.remember(vector(2), 20000)
        self.assertEqual(1, len(gallery.faces))

    def test_staff_match_and_rejected_profile_is_not_resubmitted(self):
        gallery = FaceGallery()
        gallery.set_staff([{"id": 7, "embeddings": [vector(1).tolist()]}])
        self.assertEqual(7, gallery.match_staff(vector(1, .2)))
        self.assertIsNone(gallery.match_staff(vector(2)))
        face = self.stay(gallery, 7200)
        face.submitted_id = 7
        gallery.set_staff([])
        self.assertEqual([], gallery.candidates())
        self.assertFalse(gallery.long_stay(face.key, 60))


class SharpFeedTest(unittest.TestCase):
    def play(self, codec):
        """Rekaman uji menggantikan RTSP; pembaca dan pembuka gambarnya asli."""
        with tempfile.TemporaryDirectory() as folder:
            clip = os.path.join(folder, "uji.ts")
            subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "color=red:size=352x288:rate=10:duration=3", "-c:v", codec,
                            "-pix_fmt", "yuv420p", "-g", "10", "-preset", "ultrafast", clip], check=True, stderr=subprocess.DEVNULL)
            feed = pw.SharpFeed(1, clip, 0.0, threading.Event())
            feed.start()
            for _ in range(200):
                if feed._frame is not None:
                    break
                time.sleep(0.02)
            feed.close()
            feed.join(5)
            self.assertFalse(feed.is_alive())
            return feed

    def test_key_frames_arrive_packed_and_open_only_when_taken(self):
        for codec, name in (("libx264", "h264"), ("libx265", "hevc")):
            with self.subTest(codec):
                feed = self.play(codec)
                self.assertEqual(name, feed._frame[0])
                image = feed.take()
                self.assertEqual((288, 352, 3), image.shape)
                self.assertTrue(image[..., 2].mean() > 200 and image[..., 0].mean() < 60)
                self.assertIsNone(feed.take())

    def test_broken_picture_is_skipped(self):
        feed = pw.SharpFeed(1, "x", 1, threading.Event())
        feed._frame = "hevc", b"rusak" * 20
        self.assertIsNone(feed.take())


class DetectorTest(unittest.TestCase):
    def test_both_engines_give_the_same_answer(self):
        picture = np.random.default_rng(1).integers(0, 255, (1, 3, 416, 416)).astype(np.float32)
        fast, plain = pw.PersonDetector(fast=True)._load(), pw.PersonDetector()._load()
        answers = []
        for engine in (fast, plain):
            engine.setInput(picture)
            answers.append(np.array(engine.forward()).reshape(-1, 85))
        self.assertEqual("FastNet", type(fast).__name__)
        np.testing.assert_allclose(*answers, atol=0.01)

    def test_opencv_takes_over_without_onnxruntime(self):
        detector = pw.PersonDetector(fast=True)
        with mock.patch.dict("sys.modules", {"onnxruntime": None}):
            self.assertEqual([], detector.detect(np.zeros((288, 352, 3), np.uint8)))
        self.assertFalse(detector.fast)


class SharedCameraTest(unittest.TestCase):
    def test_same_person_on_two_cameras_is_counted_once(self):
        from types import SimpleNamespace
        shared = RecentKeys()
        zone = [[0, 0], [1, 0], [1, 1], [0, 1]]
        total = 0
        for camera in range(2):
            counter = StorefrontCounter(recent=shared)
            person = SimpleNamespace(id=f"t{camera}", foot=(0.5, 0.5), height=0.4, person_key="wajah-1", face_checked=True, staff_id=None)
            for second in range(8):
                total += len(counter.update([person], zone, lambda _: False, 100 * camera + second))
        self.assertEqual(total, 1)


class WorkerTest(unittest.TestCase):
    def worker(self, people, face=None):
        session = mock.Mock(headers={})
        detector = mock.Mock(detect=mock.Mock(side_effect=lambda frame: people()))
        return pw.PeopleWorker(session, detector, face)

    def test_admin_with_customer_becomes_one_event_without_face_data(self):
        faces = mock.Mock(read=lambda frame, box: (vector(1 if box[0] < .5 else 2), np.zeros((20, 20, 3), np.uint8), 60))
        w = self.worker(lambda: [person(.45), person(.58)], faces)
        w.apply({"staff": [{"id": 1, "role": "admin", "embeddings": [vector(1).tolist()]}], "cameras": []})
        state = pw.CameraState(1)
        frame = np.random.default_rng(0).integers(0, 255, (270, 240, 3), np.uint8)
        for now in range(25):
            w.process(state, np.roll(frame, now, 1), now)
        w.queue(1, state.service.flush(25, w.is_staff), 25)
        self.assertEqual(1, len(w.outbox))
        self.assertEqual(("served", 1, True), tuple(w.outbox[0][k] for k in ("type", "staff_id", "verified")))
        self.assertEqual({"type", "staff_id", "seconds", "verified", "source_event_id", "camera_id", "started_at", "ended_at"}, set(w.outbox[0]))

    def test_still_packer_is_idle_and_moving_packer_is_not(self):
        rng = np.random.default_rng(0)
        base = rng.integers(0, 255, (270, 240, 3), np.uint8)
        for moving in (False, True):
            w = self.worker(lambda: [person(.5)])
            state = pw.CameraState(1)
            state.zones = [{"type": "packing_area", "points": [[0, 0], [1, 0], [1, 1], [0, 1]]}]
            for now in range(400):
                frame = base.copy()
                if moving:
                    y = 130 + (now % 5) * 8
                    frame[y:y + 40, 105:135] = 255
                w.process(state, frame, now)
            w.collect_idle(400)
            event = w.outbox[0]
            self.assertGreater(event["seconds"], 380)
            self.assertEqual(moving, event["idle_seconds"] == 0)

    def test_unchanged_picture_is_not_detected_again_but_people_stay_visible(self):
        w = self.worker(lambda: [person(.5)])
        state = pw.CameraState(1)
        state.zones = [{"type": "packing_area", "points": [[0, 0], [1, 0], [1, 1], [0, 1]]}]
        frame = np.random.default_rng(0).integers(0, 255, (288, 352, 3), np.uint8)
        for now in range(0, 400, 2):
            w.process(state, frame, now)
        self.assertLess(w.detector.detect.call_count, 80)
        w.collect_idle(400)
        self.assertGreater(w.outbox[0]["idle_seconds"], 380)

    def test_sharp_frame_is_used_for_detection_and_faces_only(self):
        faces = mock.Mock(read=mock.Mock(return_value=None))
        w = self.worker(lambda: [person(.5)], faces)
        state = pw.CameraState(1)
        small, sharp = np.zeros((288, 352, 3), np.uint8), np.zeros((1080, 960, 3), np.uint8)
        w.process(state, small, 0, None, False)
        faces.read.assert_not_called()
        w.process(state, np.full_like(small, 200), 2, sharp, False)
        self.assertIs(sharp, faces.read.call_args[0][0])
        self.assertIs(sharp, w.detector.detect.call_args[0][0])

    def test_streams_turns_and_fallback_when_the_small_stream_dies(self):
        self.assertEqual("rtsp://a/Streaming/Channels/1202", pw.small_stream("rtsp://a/Streaming/Channels/1201"))
        self.assertIsNone(pw.small_stream("rtsp://a/lain"))
        w = self.worker(lambda: [])
        state = w.cameras[1] = pw.CameraState(1)
        feed = w.feeds[1] = mock.Mock(last_frame=100, take=mock.Mock(return_value="kecil"))
        w.sources[1] = ("utama", "kecil")
        w.sharp[1] = mock.Mock(take=mock.Mock(return_value="utama"), fresh=mock.Mock(return_value=True), almost=mock.Mock(return_value=False))
        self.assertEqual(("kecil", "utama", False), w.next_frames(1, 100))
        state.last_turn = 100
        w.sharp[1].fresh.return_value = False
        self.assertIsNone(w.next_frames(1, 101))
        state.storefront.anchors["x"] = ((0, 0), 100)
        self.assertIsNotNone(w.next_frames(1, 101))
        w.sharp[1].almost.return_value = True
        self.assertIsNone(w.next_frames(1, 101))
        w.sharp[1].almost.return_value = False
        feed.take.return_value = None
        self.assertIsNone(w.next_frames(1, 104))
        self.assertEqual(("utama", None, True), w.next_frames(1, 120))

    def test_heavy_streams_open_only_where_needed_and_take_turns(self):
        w, clock = self.worker(lambda: []), datetime(2026, 12, 26, 5, tzinfo=timezone.utc)
        opened = lambda *a: mock.Mock(is_alive=lambda: True)
        w.max_sharp = 2
        for camera in range(1, 5):
            w.sources[camera], w.cameras[camera] = (f"utama{camera}", f"kecil{camera}"), pw.CameraState(camera)
            w.feeds[camera] = mock.Mock(last_frame=1200)
        w.photos = mock.Mock(due=lambda *a: False)
        with mock.patch.object(pw, "SharpFeed", side_effect=opened), mock.patch.object(pw, "CameraFeed", side_effect=opened):
            w.tune(1000, clock)
            self.assertEqual(({}, {}), (w.sharp, w.close))
            for camera in (1, 2, 3):
                w.cameras[camera].people_at = 1070
            w.cameras[1].close_at = 1000
            w.tune(1001, clock)
            self.assertEqual(([1, 2], [1]), (sorted(w.sharp), sorted(w.close)))
            w.tune(1070, clock)
            self.assertIn(3, w.sharp)
            self.assertEqual((2, []), (len(w.sharp), sorted(w.close)))
            w.tune(1200, clock)
            self.assertEqual({}, w.sharp)

    def test_extra_channels_share_the_recorder_address(self):
        with mock.patch.dict(os.environ, {"CCTV_CHANNELS": "1-3, 14", "CCTV_CAMERA_14_URL": "rtsp://u:p@h/Streaming/Channels/1401"}):
            self.assertEqual("rtsp://u:p@h/Streaming/Channels/201", pw.camera_url("CCTV_CAMERA_2_URL"))
            self.assertEqual("rtsp://u:p@h/Streaming/Channels/1401", pw.camera_url("CCTV_CAMERA_14_URL"))
            self.assertEqual("", pw.camera_url("CCTV_CAMERA_9_URL"))

    def test_close_following_is_limited(self):
        w, opened = self.worker(lambda: []), lambda *a: mock.Mock(is_alive=lambda: True)
        w.max_close, w.max_sharp = 2, 0
        w.photos = mock.Mock(due=lambda *a: False)
        for camera in range(1, 6):
            w.sources[camera], w.cameras[camera] = (f"utama{camera}", f"kecil{camera}"), pw.CameraState(camera)
            w.feeds[camera] = mock.Mock(last_frame=1000)
            w.cameras[camera].close_at = 990 + camera
        with mock.patch.object(pw, "CameraFeed", side_effect=opened):
            w.tune(1000, datetime(2026, 12, 26, 5, tzinfo=timezone.utc))
            self.assertEqual([4, 5], sorted(w.close))
            w.cameras[1].close_at = 1001
            w.tune(1001, datetime(2026, 12, 26, 5, tzinfo=timezone.utc))
            self.assertEqual([4, 5], sorted(w.close))

    def test_cpu_budget_slows_down_and_recovers(self):
        budget = pw.CpuBudget(0.17, 0, 0)
        used = 0
        for now in range(15, 151, 15):
            used += 15 * 0.4
            budget.update(now, used)
        self.assertEqual(pw.CpuBudget.LONGEST, budget.stretch)
        for now in range(165, 400, 15):
            budget.update(now, used)
        self.assertEqual(1.0, budget.stretch)

    def test_uploaded_photo_is_read_and_problem_is_reported(self):
        w = self.worker(lambda: [])
        photo = cv2.imencode(".jpg", np.zeros((90, 90, 3), np.uint8))[1].tobytes()
        w.session.get.return_value.content = photo
        w.faces = mock.Mock(enroll=lambda image: (None, [vector(1)], image))
        w.enroll(7)
        sent = w.session.post.call_args
        self.assertTrue(sent.args[0].endswith("/api/ingest/people/enroll/7"))
        self.assertEqual(128, len(pw.json.loads(sent.kwargs["data"]["embeddings"])[0]))
        w.faces = mock.Mock(enroll=lambda image: ("no_face", [], None))
        w.enroll(7)
        self.assertEqual({"error": "no_face"}, w.session.post.call_args.kwargs["data"])
        w.session.get.return_value.content = b"bukan gambar"
        w.enroll(7)
        self.assertEqual({"error": "bad_photo"}, w.session.post.call_args.kwargs["data"])

    def test_failed_upload_keeps_events_and_hours_use_wib(self):
        w = self.worker(lambda: [])
        w.model_folder = "/nonexistent"
        w.queue(1, [{"type": "storefront", "staff_id": None, "seconds": 6, "verified": False, "start": 0, "end": 6}], 6)
        w.session.post.return_value.raise_for_status.side_effect = pw.requests.HTTPError()
        with mock.patch.object(pw, "fetch_models", return_value=False), self.assertRaises(pw.requests.HTTPError):
            w.sync(True)
        self.assertEqual(1, len(w.outbox))
        at = lambda h: datetime(2026, 12, 26, h, 30, tzinfo=timezone.utc)
        self.assertTrue(pw.open_now("07:00-19:00", at(0)))
        self.assertFalse(pw.open_now("07:00-19:00", at(12)))
