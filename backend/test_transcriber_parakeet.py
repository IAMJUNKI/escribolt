import tempfile
import types
import unittest
from unittest.mock import patch

from backend.transcriber import PARAKEET_CHUNK_SECONDS, Transcriber

PARAKEET_MODEL = "mlx-community/parakeet-tdt-0.6b-v3"


def token(text, start, duration=0.1):
    return types.SimpleNamespace(text=text, start=start, duration=duration, end=start + duration)


def sentence(text, tokens):
    return types.SimpleNamespace(text=text, tokens=tokens, start=tokens[0].start, end=tokens[-1].end)


class FakeParakeetModel:
    """Shaped like mlx_audio's Parakeet: generate() takes no language or prompt, returns an AlignedResult."""

    def __init__(self, result):
        self.result = result
        self.calls = []

    def generate(self, path, *, chunk_duration=None, overlap_duration=15.0, **kwargs):
        self.calls.append({"path": path, "chunk_duration": chunk_duration, "overlap_duration": overlap_duration, **kwargs})
        return self.result


class FakeUtils:
    def __init__(self, model):
        self.model = model

    def load_model(self, _path):
        return self.model


def make_result():
    first = sentence(" Hola equipo.", [token(" Hol", 0.0), token("a", 0.1), token(" equipo", 0.3), token(".", 0.5)])
    second = sentence(" Nos vemos.", [token(" Nos", 1.0), token(" vemos", 1.2), token(".", 1.4)])
    return types.SimpleNamespace(text="Hola equipo. Nos vemos.", sentences=[first, second])


class ParakeetTranscriberTests(unittest.TestCase):
    def _transcriber(self, model):
        utils = FakeUtils(model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return utils
            raise ImportError(name)

        patcher = patch("backend.transcriber.importlib.import_module", side_effect=import_module)
        patcher.start()
        self.addCleanup(patcher.stop)
        transcriber = Transcriber(model_path=PARAKEET_MODEL)
        # The weights are "cached", so no download is attempted.
        transcriber._resolve_model_load_path = lambda: (PARAKEET_MODEL, True)
        return transcriber

    def test_language_and_vocabulary_prompt_are_not_passed_to_parakeet(self):
        model = FakeParakeetModel(make_result())
        transcriber = self._transcriber(model)
        with tempfile.NamedTemporaryFile(suffix=".wav") as audio:
            text, language = transcriber.transcribe(
                audio.name, language="es", initial_prompt="Glossary: Escribolt.", include_language=True,
            )

        self.assertEqual(text, "Hola equipo. Nos vemos.")
        self.assertIsNone(language)  # Parakeet does not report the language it heard
        call = model.calls[0]
        self.assertNotIn("language", call)
        self.assertNotIn("initial_prompt", call)
        self.assertNotIn("word_timestamps", call)
        self.assertEqual(call["chunk_duration"], PARAKEET_CHUNK_SECONDS)

    def test_segments_rebuild_words_from_subword_tokens(self):
        transcriber = self._transcriber(FakeParakeetModel(make_result()))
        with tempfile.NamedTemporaryFile(suffix=".wav") as audio:
            text, segments = transcriber.transcribe_with_segments(audio.name)

        self.assertEqual(text, "Hola equipo. Nos vemos.")
        self.assertEqual([segment["text"] for segment in segments], ["Hola equipo.", "Nos vemos."])
        first_words = segments[0]["words"]
        self.assertEqual([word["word"] for word in first_words], [" Hola", " equipo."])
        self.assertAlmostEqual(first_words[0]["start"], 0.0)
        self.assertAlmostEqual(first_words[0]["end"], 0.2)
        self.assertAlmostEqual(first_words[1]["end"], 0.6)
        self.assertAlmostEqual(segments[1]["start"], 1.0)

    def test_warm_up_runs_through_parakeet(self):
        model = FakeParakeetModel(types.SimpleNamespace(text="", sentences=[]))
        transcriber = self._transcriber(model)
        result = transcriber.warm()
        self.assertTrue(result["model_loaded"])
        self.assertTrue(result["warmup_ran"])
        self.assertEqual(len(model.calls), 1)


class IdleUnloadTests(unittest.TestCase):
    def setUp(self):
        self.loads = 0
        model = FakeParakeetModel(make_result())
        test = self

        class CountingUtils:
            def load_model(self, _path):
                test.loads += 1
                return model

        utils = CountingUtils()

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return utils
            raise ImportError(name)

        patcher = patch("backend.transcriber.importlib.import_module", side_effect=import_module)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.transcriber = Transcriber(model_path=PARAKEET_MODEL)
        self.transcriber._resolve_model_load_path = lambda: (PARAKEET_MODEL, True)

    def test_preload_loads_only_when_the_model_is_not_in_memory(self):
        self.assertTrue(self.transcriber.preload())
        self.assertFalse(self.transcriber.preload())
        self.assertEqual(self.loads, 1)
        self.assertTrue(self.transcriber.has_model_in_memory())

    def test_unloaded_model_comes_back_on_preload_or_transcription(self):
        self.transcriber.preload()
        self.assertTrue(self.transcriber.release_resources())
        self.assertFalse(self.transcriber.has_model_in_memory())
        self.assertFalse(self.transcriber.release_resources())  # nothing left to release

        self.assertTrue(self.transcriber.preload())
        self.transcriber.release_resources()
        with tempfile.NamedTemporaryFile(suffix=".wav") as audio:
            self.assertEqual(self.transcriber.transcribe(audio.name), "Hola equipo. Nos vemos.")
        self.assertEqual(self.loads, 3)


class FakeMlxCore:
    """Records the wired-limit and cache calls the transcriber makes around the model."""

    def __init__(self, events):
        self.events = events
        self.metal = types.SimpleNamespace(is_available=lambda: True)

    def device_info(self):
        return {"max_recommended_working_set_size": 12_000}

    def set_wired_limit(self, limit):
        self.events.append(("set_wired_limit", limit))
        return 0

    def synchronize(self):
        self.events.append(("synchronize",))

    def clear_cache(self):
        self.events.append(("clear_cache",))


class ModelMemoryTests(unittest.TestCase):
    """Memory is wired only while the model runs, and MLX's buffer cache is freed after every call."""

    def _transcriber(self, model, events):
        utils = FakeUtils(model)
        mx = FakeMlxCore(events)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return utils
            if name == "mlx.core":
                return mx
            raise ImportError(name)

        patcher = patch("backend.transcriber.importlib.import_module", side_effect=import_module)
        patcher.start()
        self.addCleanup(patcher.stop)
        transcriber = Transcriber(model_path=PARAKEET_MODEL)
        transcriber._resolve_model_load_path = lambda: (PARAKEET_MODEL, True)
        return transcriber

    def test_memory_is_wired_during_the_call_and_the_cache_freed_after(self):
        events = []
        model = FakeParakeetModel(make_result())
        original_generate = model.generate
        model.generate = lambda *args, **kwargs: (events.append(("generate",)), original_generate(*args, **kwargs))[1]
        transcriber = self._transcriber(model, events)
        with tempfile.NamedTemporaryFile(suffix=".wav") as audio:
            self.assertEqual(transcriber.transcribe(audio.name), "Hola equipo. Nos vemos.")

        self.assertEqual(events, [
            ("set_wired_limit", 12_000),
            ("generate",),
            ("synchronize",),
            ("set_wired_limit", 0),
            ("clear_cache",),
        ])

    def test_warm_up_frees_the_cache_too(self):
        events = []
        transcriber = self._transcriber(FakeParakeetModel(types.SimpleNamespace(text="", sentences=[])), events)
        transcriber.warm()
        self.assertEqual(events[-1], ("clear_cache",))

    def test_limit_is_restored_and_cache_freed_when_the_model_fails(self):
        events = []
        model = FakeParakeetModel(make_result())

        def failing_generate(*_args, **_kwargs):
            raise ValueError("decode failed")

        model.generate = failing_generate
        transcriber = self._transcriber(model, events)
        with tempfile.NamedTemporaryFile(suffix=".wav") as audio:
            with self.assertRaises(Exception):
                transcriber.transcribe(audio.name)

        self.assertEqual(events[-3:], [("synchronize",), ("set_wired_limit", 0), ("clear_cache",)])


if __name__ == "__main__":
    unittest.main()


class BundledModelTypeTests(unittest.TestCase):
    def test_parakeet_is_found_when_its_folder_is_not_on_disk(self):
        """The packaged app only has folders for models that ship data files (Whisper's)."""
        import mlx_audio.stt.utils as stt_utils

        with patch.object(stt_utils, "get_available_models", lambda: ["whisper", "wav2vec"]):
            with self.assertRaises(ValueError):
                stt_utils.get_model_and_args(None, ["parakeet", "tdt", "0.6b", "v3"])

            Transcriber._install_bundled_model_types(stt_utils)
            Transcriber._install_bundled_model_types(stt_utils)  # installing twice is harmless
            _arch, model_type = stt_utils.get_model_and_args(None, ["parakeet", "tdt", "0.6b", "v3"])
            self.assertEqual(model_type, "parakeet")
            _arch, model_type = stt_utils.get_model_and_args(None, ["whisper", "large", "v3", "turbo", "4bit"])
            self.assertEqual(model_type, "whisper")
            self.assertEqual(stt_utils.get_available_models().count("whisper"), 1)
