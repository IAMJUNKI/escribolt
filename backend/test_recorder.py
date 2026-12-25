import ctypes
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import numpy as np

from backend.recorder import AudioRecorder


class FakeInputStream:
    # The tests hand frames to _audio_callback themselves; the reader finds none.
    read_available = 0

    def __init__(self):
        self.active = False
        self.closed = False
        self.start_calls = 0
        self.stop_calls = 0
        self.close_calls = 0

    def start(self):
        self.active = True
        self.start_calls += 1

    def stop(self):
        self.active = False
        self.stop_calls += 1

    def close(self):
        self.active = False
        self.closed = True
        self.close_calls += 1


class AudioRecorderPreTriggerTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.stream = FakeInputStream()
        self.stream_patch = patch("backend.recorder.sd.InputStream", return_value=self.stream)
        self.stream_patch.start()
        self.recorder = AudioRecorder(
            output_filename=f"{self.temp_dir.name}/dictation.wav",
            pre_trigger_duration_seconds=2.0,
        )
        self.recorder.vad.is_speech = lambda *_args: True

    def tearDown(self):
        self.recorder.disarm()
        self.stream_patch.stop()
        self.temp_dir.cleanup()

    def make_frame(self, value):
        return np.full((self.recorder.chunk_size, 1), value, dtype=np.float32)

    def add_idle_frame(self, value, is_speech=True):
        frame = self.make_frame(value)
        self.recorder.vad.is_speech = lambda *_args: is_speech
        self.recorder._audio_callback(frame, len(frame), None, None)
        return frame

    def test_repeated_arm_preserves_earliest_buffered_audio(self):
        self.assertTrue(self.recorder.arm())
        self.add_idle_frame(0.1)

        self.assertTrue(self.recorder.arm())

        self.assertEqual(len(self.recorder.ring_buffer), 1)
        self.assertEqual(self.stream.start_calls, 1)

    def test_streaming_recording_emits_audio_buffered_while_armed(self):
        self.assertTrue(self.recorder.arm())
        frames = [self.add_idle_frame(value) for value in (0.1, 0.2, 0.3)]

        chunks = self.recorder.record_streaming()
        captured = [next(chunks)]
        self.recorder.stop()
        captured.extend(list(chunks))

        expected = b"".join((frame * 32767).astype(np.int16).tobytes() for frame in frames)
        self.assertEqual(b"".join(captured), expected)
        self.assertFalse(self.stream.active)

    def test_streaming_recording_preserves_stop_requested_during_handoff(self):
        self.assertTrue(self.recorder.arm())
        frames = [self.add_idle_frame(value) for value in (0.1, 0.2, 0.3)]

        result = {}
        self.recorder.stop()
        record_thread = threading.Thread(
            target=lambda: result.setdefault("chunks", list(self.recorder.record_streaming()))
        )
        record_thread.start()
        record_thread.join(timeout=1.0)
        if record_thread.is_alive():
            self.recorder.stop()
            record_thread.join(timeout=1.0)

        expected = b"".join((frame * 32767).astype(np.int16).tobytes() for frame in frames)
        self.assertFalse(record_thread.is_alive())
        self.assertEqual(b"".join(result["chunks"]), expected)

    def test_batch_recording_flushes_short_speech_that_finished_while_arming(self):
        self.assertTrue(self.recorder.arm())
        speech_frames = [self.add_idle_frame(value) for value in (0.1, 0.2, 0.3)]
        silence_frames = [self.add_idle_frame(0.0, is_speech=False) for _index in range(20)]

        result = {}
        self.recorder.stop()
        record_thread = threading.Thread(target=lambda: result.setdefault("path", self.recorder.record()))
        record_thread.start()
        record_thread.join(timeout=1.0)

        expected_frames = speech_frames + silence_frames
        expected = b"".join((frame * 32767).astype(np.int16).tobytes() for frame in expected_frames)
        actual = b"".join(frame.tobytes() for frame in self.recorder.speech_chunks)
        self.assertTrue(self.recorder.triggered)
        self.assertFalse(record_thread.is_alive())
        self.assertEqual(actual, expected)
        self.assertTrue(result["path"].endswith("dictation.wav"))

    def test_disarm_releases_microphone_and_clears_buffer(self):
        self.assertTrue(self.recorder.arm())
        self.add_idle_frame(0.1)

        self.assertTrue(self.recorder.disarm())

        self.assertFalse(self.stream.active)
        self.assertTrue(self.stream.closed)
        self.assertEqual(len(self.recorder.ring_buffer), 0)
        self.assertEqual(self.stream.stop_calls, 1)
        self.assertEqual(self.stream.close_calls, 1)

    def test_transient_portaudio_open_failure_is_retried(self):
        with patch(
            "backend.recorder.sd.InputStream",
            side_effect=[
                RuntimeError("Error opening InputStream: Internal PortAudio error [PaErrorCode -9986]"),
                self.stream,
            ],
        ) as input_stream:
            self.assertTrue(self.recorder._start_stream())

        self.assertEqual(input_stream.call_count, 2)
        self.assertIs(self.recorder._stream, self.stream)

    def test_failed_open_does_not_leave_a_stream_handle(self):
        with patch(
            "backend.recorder.sd.InputStream",
            side_effect=RuntimeError("Error opening InputStream: Invalid device"),
        ):
            self.assertFalse(self.recorder._start_stream())

        self.assertIsNone(self.recorder._stream)
        self.assertEqual(self.recorder.last_error_code, "mic_start_failed")


class AudioRecorderDeviceChangeTests(unittest.TestCase):
    """PortAudio keeps the devices it saw when initialized, so earbuds taken out stayed the microphone."""

    def setUp(self):
        self.connected = "Earbuds"  # the default input as macOS has it
        self.seen = "Earbuds"  # the default input as PortAudio last read it
        self.opened = []
        self.streams = []
        for name, replacement in (
            ("_initialized", 1),
            ("_terminate", self.terminate),
            ("_initialize", self.initialize),
            ("InputStream", self.open_stream),
        ):
            patcher = patch(f"backend.recorder.sd.{name}", replacement)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.recorder = AudioRecorder()
        self.addCleanup(self.recorder.disarm)

    def terminate(self):
        self.assertFalse(
            any(not stream.closed for stream in self.streams), "refreshed while a stream was open"
        )

    def initialize(self):
        self.seen = self.connected

    def open_stream(self, **_kwargs):
        self.opened.append(self.seen)
        if self.seen != self.connected:
            raise RuntimeError("Error opening InputStream: Internal PortAudio error [PaErrorCode -9986]")
        stream = FakeInputStream()
        self.streams.append(stream)
        return stream

    def test_dictation_follows_the_microphone_when_it_changes(self):
        for microphone in ("Earbuds", "MacBook Pro Microphone", "Earbuds"):
            self.connected = microphone
            self.assertTrue(self.recorder.arm())
            self.assertEqual(self.opened[-1], microphone)
            self.recorder.disarm()
        self.assertEqual(len(self.opened), 3)  # no failed attempt on the way

    def test_retry_uses_the_microphone_macos_switched_to_meanwhile(self):
        def switch_after_first_refresh():
            self.initialize()
            self.connected = "MacBook Pro Microphone"

        with patch("backend.recorder.sd._initialize", switch_after_first_refresh):
            self.assertTrue(self.recorder.arm())

        self.assertEqual(self.opened, ["Earbuds", "MacBook Pro Microphone"])

    def test_arming_twice_leaves_the_open_stream_alone(self):
        self.assertTrue(self.recorder.arm())
        self.assertTrue(self.recorder.arm())

        self.assertEqual(len(self.opened), 1)


class BufferedInputStream(FakeInputStream):
    """Stands in for PortAudio's blocking stream: audio piles up in real time, whatever Python is doing."""

    def __init__(self, samplerate):
        super().__init__()
        self.samplerate = samplerate
        self.started_at = None
        self.stopped_at = None
        self.frames_read = 0

    def start(self):
        super().start()
        self.started_at = time.monotonic()

    def stop(self):
        if self.stopped_at is None:
            self.stopped_at = time.monotonic()
        super().stop()

    @property
    def read_available(self):
        if self.started_at is None:
            return 0
        until = self.stopped_at if self.stopped_at is not None else time.monotonic()
        return int((until - self.started_at) * self.samplerate) - self.frames_read

    def read(self, frames):
        start = self.frames_read
        self.frames_read += frames
        return self.samples(start, frames).reshape(-1, 1), False

    @staticmethod
    def samples(start, count):
        """Each sample says when it was captured, so a skipped stretch shows up."""
        return ((np.arange(start, start + count) % 20000) / 32767.0).astype(np.float32)


def hold_gil(seconds):
    """Keep every Python thread waiting, as a backend held up mid-dictation would."""
    # PyDLL calls keep the GIL, unlike time.sleep.
    ctypes.PyDLL(None).usleep(int(seconds * 1_000_000))


class AudioRecorderStallTests(unittest.TestCase):
    """A dictation once lost 6 s of words when the backend stalled while recording."""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.temp_dir.cleanup()

    def record_with_stall(self, before, stall, after):
        stream = BufferedInputStream(16000)
        with patch("backend.recorder.sd.InputStream", return_value=stream):
            recorder = AudioRecorder(output_filename=f"{self.temp_dir.name}/dictation.wav")
            recorder.vad.is_speech = lambda *_args: True
            result = {}
            thread = threading.Thread(target=lambda: result.setdefault("path", recorder.record()))
            thread.start()
            time.sleep(before)
            hold_gil(stall)
            time.sleep(after)
            recorder.stop()
            thread.join(timeout=5.0)
        self.assertFalse(thread.is_alive())
        self.assertTrue(result.get("path"))
        return np.concatenate(recorder.speech_chunks).ravel()

    def test_audio_captured_while_python_is_held_up_is_kept(self):
        for _run in range(3):
            recorded = self.record_with_stall(before=0.3, stall=0.8, after=0.3)

            expected = (BufferedInputStream.samples(0, len(recorded)) * 32767).astype(np.int16)
            # Every sample from the first one on, in order: nothing skipped during the stall.
            self.assertTrue(np.array_equal(recorded, expected))
            # The whole 1.4 s the key was held, the stalled 0.8 s included.
            self.assertGreaterEqual(len(recorded) / 16000.0, 1.35)


if __name__ == "__main__":
    unittest.main()
