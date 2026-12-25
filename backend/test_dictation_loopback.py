"""End to end: a clip played into the BlackHole virtual microphone, recorded and transcribed
by the local speech model, again and again, with the backend stalled mid-dictation each time.

A dictation once lost a run of words ("It's all about finding that rhythm ... where the day
takes us. No big deal" came out "It's all about No big deal"): the recorder's Python
callback could not run while the backend was held up, so CoreAudio dropped that audio.

Opt-in, since it needs BlackHole, a cached model and a clip (about 40 s a run for a 34 s clip):

    ESCRIBOLT_LOOPBACK_CLIP=/path/to/clip34.wav venv/bin/python -m unittest backend.test_dictation_loopback

ESCRIBOLT_LOOPBACK_RUNS (default 5), ESCRIBOLT_LOOPBACK_STALL_SECONDS (default 6) and
ESCRIBOLT_LOOPBACK_MODEL (default Parakeet v3) adjust it. The reference is the model's
transcript of the clip file itself, so only words lost on the way through the microphone count.
"""
import ctypes
import difflib
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import unittest

CLIP = os.environ.get("ESCRIBOLT_LOOPBACK_CLIP", "")
RUNS = int(os.environ.get("ESCRIBOLT_LOOPBACK_RUNS", "5"))
STALL_SECONDS = float(os.environ.get("ESCRIBOLT_LOOPBACK_STALL_SECONDS", "6"))
MODEL = os.environ.get("ESCRIBOLT_LOOPBACK_MODEL", "mlx-community/parakeet-tdt-0.6b-v3")
DEVICE = "BlackHole 2ch"
# A word the model hears differently leaves one or two words unmatched; a lost stretch, many.
MAX_MISSING_RUN = 4

PLAYER = """
import sys, soundfile as sf, sounddevice as sd
data, rate = sf.read(sys.argv[1], dtype="float32")
with sd.OutputStream(samplerate=rate, channels=1, device=sys.argv[2], dtype="float32") as out:
    out.write(data.reshape(len(data), -1)[:, :1])
"""


def _words(text):
    return re.findall(r"[\w']+", text.lower())


def longest_missing_run(reference, transcript):
    """The most reference words in a row that the transcript does not have."""
    ref, got = _words(reference), _words(transcript)
    longest, cursor = 0, 0
    for block in difflib.SequenceMatcher(None, ref, got, autojunk=False).get_matching_blocks():
        longest = max(longest, block.a - cursor)
        cursor = block.a + block.size
    return longest


def _blackhole_present():
    try:
        import sounddevice as sd
        return any(DEVICE in device["name"] for device in sd.query_devices())
    except Exception:
        return False


@unittest.skipUnless(CLIP and os.path.exists(CLIP), "set ESCRIBOLT_LOOPBACK_CLIP to a speech clip")
@unittest.skipUnless(sys.platform == "darwin" and _blackhole_present(), "needs the BlackHole 2ch virtual device")
class DictationLoopbackTests(unittest.TestCase):
    def setUp(self):
        import sounddevice as sd
        import soundfile as sf
        from backend.recorder import AudioRecorder
        from backend.transcriber import Transcriber

        self.sd, self.AudioRecorder = sd, AudioRecorder
        self.saved_devices = sd.default.device
        sd.default.device = (DEVICE, DEVICE)  # this process only; the system default stays
        self.clip_seconds = sf.info(CLIP).duration
        self.temp_dir = tempfile.TemporaryDirectory()
        self.transcriber = Transcriber(model_path=MODEL)

    def tearDown(self):
        self.sd.default.device = self.saved_devices
        self.temp_dir.cleanup()

    def dictate_with_stall(self, run):
        recorder = self.AudioRecorder(output_filename=os.path.join(self.temp_dir.name, f"run{run}.wav"))
        self.assertTrue(recorder.arm())
        result = {}
        record_thread = threading.Thread(target=lambda: result.setdefault("path", recorder.record()))
        record_thread.start()
        player = subprocess.Popen([sys.executable, "-c", PLAYER, CLIP, DEVICE])
        # Hold the backend up from the middle of the clip: PyDLL calls keep the GIL.
        time.sleep(max(0.0, self.clip_seconds / 2 - STALL_SECONDS / 2))
        ctypes.PyDLL(None).usleep(int(STALL_SECONDS * 1_000_000))
        player.wait(timeout=self.clip_seconds + 30)
        time.sleep(0.15)  # the dictation key comes up just after the speech ends
        recorder.stop()
        record_thread.join(timeout=10)
        self.assertTrue(result.get("path"), f"run {run}: nothing recorded")
        return self.transcriber.transcribe(result["path"])

    def test_repeated_dictation_keeps_every_word(self):
        reference = self.transcriber.transcribe(CLIP)
        for run in range(RUNS):
            transcript = self.dictate_with_stall(run)
            missing = longest_missing_run(reference, transcript)
            print(f"[loopback] run {run + 1}/{RUNS}: longest missing run {missing} words")
            self.assertLessEqual(
                missing, MAX_MISSING_RUN,
                f"run {run + 1} lost {missing} words in a row\nreference: {reference}\ngot:       {transcript}",
            )


class LongestMissingRunTests(unittest.TestCase):
    def test_finds_the_dropped_stretch(self):
        reference = "It's all about finding that rhythm. You know, just keeping it real. No big deal."
        dropped = "It's all about No big deal."
        self.assertEqual(longest_missing_run(reference, dropped), 9)

    def test_a_word_heard_differently_is_not_a_loss(self):
        reference = "seeing where the day takes us"
        self.assertEqual(longest_missing_run(reference, "seeing what the day takes us"), 1)


if __name__ == "__main__":
    unittest.main()
