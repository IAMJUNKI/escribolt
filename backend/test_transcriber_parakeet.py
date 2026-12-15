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
