import os
import sys
import tempfile
import types
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from backend.transcriber import (
    SSL_CERT_ENV_KEYS,
    Transcriber,
    TranscriberRuntimeError,
    collapse_repetition_loops,
    find_silence_split_points,
)


LOCAL_STT_MODEL = "mlx-community/whisper-large-v3-turbo-4bit"


class FakeSttModule:
    def __init__(self, result=None, on_call=None):
        self.calls = []
        self.result = {"text": "hello world"} if result is None else result
        self.on_call = on_call

    def generate(self, audio_path, **kwargs):
        call = {"audio": audio_path, **kwargs}
        self.calls.append(call)
        if self.on_call:
            return self.on_call(call)
        return self.result


class FakeUtilsModule:
    def __init__(self, model):
        self.model = model
        self.load_calls = []

    def load_model(self, model_path):
        self.load_calls.append(model_path)
        return self.model


class FakeWhisperModel(FakeSttModule):
    """A multilingual Whisper the transcriber can call decode() on for one window."""

    is_multilingual = True
    num_languages = 100

    def __init__(self, decode_results=(), **kwargs):
        super().__init__(**kwargs)
        import mlx.core as mx

        self.dims = types.SimpleNamespace(n_mels=128)
        self.dtype = mx.float16
        self.decode_results = list(decode_results)
        self.decode_options = []

    def decode(self, segment, options):
        self.decode_segment_shape = tuple(segment.shape)
        self.decode_options.append(options)
        return self.decode_results.pop(0)


def decoding_result(text="Hola a todos.", language="es", avg_logprob=-0.2, no_speech_prob=0.01, compression_ratio=1.2):
    return types.SimpleNamespace(
        text=text, language=language, avg_logprob=avg_logprob,
        no_speech_prob=no_speech_prob, compression_ratio=compression_ratio,
    )


class TranscriberTests(unittest.TestCase):
    def test_ssl_certificate_env_defaults_to_certifi_bundle(self):
        with tempfile.NamedTemporaryFile() as cert_file:
            fake_certifi = types.SimpleNamespace(where=lambda: cert_file.name)

            with patch.dict(sys.modules, {"certifi": fake_certifi}):
                with patch.dict(os.environ, {}, clear=False):
                    for env_key in SSL_CERT_ENV_KEYS:
                        os.environ.pop(env_key, None)

                    cert_path = Transcriber(model_path=LOCAL_STT_MODEL)._configure_ssl_certificates()

                    self.assertEqual(cert_path, cert_file.name)
                    for env_key in SSL_CERT_ENV_KEYS:
                        self.assertEqual(os.environ.get(env_key), cert_file.name)

    def test_hf_transfer_is_not_auto_enabled(self):
        with tempfile.NamedTemporaryFile() as cert_file:
            fake_certifi = types.SimpleNamespace(where=lambda: cert_file.name)

            with patch.dict(sys.modules, {"certifi": fake_certifi}):
                with patch.dict(os.environ, {}, clear=False):
                    os.environ.pop("HF_HUB_ENABLE_HF_TRANSFER", None)
                    os.environ.pop("ESCRIBOLT_ENABLE_HF_TRANSFER", None)
                    for env_key in SSL_CERT_ENV_KEYS:
                        os.environ.pop(env_key, None)

                    transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                    with patch("backend.transcriber.importlib.util.find_spec", return_value=object()) as find_spec:
                        transcriber._configure_huggingface_downloads()

                    self.assertNotIn("HF_HUB_ENABLE_HF_TRANSFER", os.environ)
                    find_spec.assert_not_called()
                    for env_key in SSL_CERT_ENV_KEYS:
                        self.assertEqual(os.environ.get(env_key), cert_file.name)

    def test_hf_transfer_can_be_enabled_explicitly(self):
        with tempfile.NamedTemporaryFile() as cert_file:
            fake_certifi = types.SimpleNamespace(where=lambda: cert_file.name)

            with patch.dict(sys.modules, {"certifi": fake_certifi}):
                with patch.dict(os.environ, {"ESCRIBOLT_ENABLE_HF_TRANSFER": "true"}, clear=False):
                    os.environ.pop("HF_HUB_ENABLE_HF_TRANSFER", None)
                    for env_key in SSL_CERT_ENV_KEYS:
                        os.environ.pop(env_key, None)

                    transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                    with patch("backend.transcriber.importlib.util.find_spec", return_value=object()) as find_spec:
                        transcriber._configure_huggingface_downloads()

                    self.assertEqual(os.environ.get("HF_HUB_ENABLE_HF_TRANSFER"), "1")
                    find_spec.assert_called_once_with("hf_transfer")

    def test_runtime_import_is_lazy_and_transcribe_uses_exact_model(self):
        fake_model = FakeSttModule(result={"text": "  hello local speech  "})
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module) as import_mock:
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            import_mock.assert_not_called()

            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                text = transcriber.transcribe(audio_file.name, language="en")

        self.assertEqual(text, "hello local speech")
        self.assertTrue(transcriber.is_runtime_imported())
        self.assertTrue(transcriber.is_model_loaded())
        self.assertFalse(transcriber.has_warmup_ran())
        self.assertEqual(fake_utils.load_calls, [LOCAL_STT_MODEL])
        self.assertEqual(fake_model.calls[0]["audio"], audio_file.name)
        self.assertEqual(fake_model.calls[0]["language"], "en")
        self.assertFalse(fake_model.calls[0]["verbose"])

    def test_uncached_model_download_reports_byte_progress(self):
        fake_model = FakeSttModule()
        fake_utils = FakeUtilsModule(fake_model)

        with tempfile.TemporaryDirectory() as cache_root:
            repo_dir = Path(cache_root) / ("models--" + LOCAL_STT_MODEL.replace("/", "--"))
            snapshot_dir = repo_dir / "snapshots" / "abc"
            blobs_dir = repo_dir / "blobs"

            def snapshot_download(repo_id, allow_patterns=None):
                self.assertEqual(repo_id, LOCAL_STT_MODEL)
                self.assertIn("*.safetensors", allow_patterns)
                blobs_dir.mkdir(parents=True, exist_ok=True)
                (blobs_dir / "weights").write_bytes(b"x" * 600)
                (blobs_dir / "config").write_bytes(b"y" * 400)
                snapshot_dir.mkdir(parents=True, exist_ok=True)
                return str(snapshot_dir)

            siblings = [
                types.SimpleNamespace(rfilename="model.safetensors", size=600),
                types.SimpleNamespace(rfilename="config.json", size=400),
                types.SimpleNamespace(rfilename="README.md", size=9999),
            ]
            fake_hub = types.SimpleNamespace(
                snapshot_download=snapshot_download,
                HfApi=lambda: types.SimpleNamespace(model_info=lambda *_args, **_kwargs: types.SimpleNamespace(siblings=siblings)),
                constants=types.SimpleNamespace(HF_HUB_CACHE=cache_root),
                try_to_load_from_cache=lambda *_args: None,
            )

            def import_module(name):
                if name == "mlx_audio.stt.utils":
                    return fake_utils
                if name == "huggingface_hub":
                    return fake_hub
                raise ImportError(name)

            events = []
            with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
                transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                transcriber._ensure_model(on_status=lambda stage, message, progress=None: events.append((stage, progress)))

        progress_events = [progress for stage, progress in events if stage == "downloading-model" and progress]
        self.assertEqual(progress_events[0], {"downloadedBytes": 0, "totalBytes": 1000})
        self.assertEqual(progress_events[-1], {"downloadedBytes": 1000, "totalBytes": 1000})
        self.assertEqual(fake_utils.load_calls, [snapshot_dir])
        self.assertIn("model-loaded", [stage for stage, _ in events])

    def test_transcribe_passes_vocabulary_prompt_to_whisper(self):
        fake_model = FakeSttModule(result={"text": "Ask Okonkwo about Escribolt"})
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                transcriber.transcribe(audio_file.name, initial_prompt="Glossary: Okonkwo, Escribolt.")
                transcriber.transcribe(audio_file.name)

        self.assertEqual(fake_model.calls[0]["initial_prompt"], "Glossary: Okonkwo, Escribolt.")
        self.assertNotIn("initial_prompt", fake_model.calls[1])

    def test_transcribe_can_return_the_detected_language(self):
        fake_model = FakeSttModule(result={"text": "Hola a todos", "language": "es", "segments": []})
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                plain = transcriber.transcribe(audio_file.name)
                text, language = transcriber.transcribe(audio_file.name, include_language=True)
                _, segments, segment_language = transcriber.transcribe_with_segments(audio_file.name, include_language=True)

        self.assertEqual(plain, "Hola a todos")
        self.assertEqual((text, language), ("Hola a todos", "es"))
        self.assertEqual((segments, segment_language), ([], "es"))
        self.assertNotIn("language", fake_model.calls[0])

    def test_transcribe_with_segments_asks_for_word_times_and_returns_plain_segments(self):
        fake_model = FakeSttModule(result={
            "text": " Hi all. ",
            "segments": [{
                "start": np.float64(0.0),
                "end": np.float64(0.8),
                "text": " Hi all.",
                "words": [
                    {"word": " Hi", "start": np.float64(0.0), "end": np.float64(0.3), "probability": 0.9},
                    {"word": " all.", "start": np.float64(0.3), "end": np.float64(0.8), "probability": 0.9},
                ],
            }],
        })
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                text, segments = transcriber.transcribe_with_segments(audio_file.name, language="en")

        self.assertEqual(text, "Hi all.")
        self.assertTrue(fake_model.calls[0]["word_timestamps"])
        self.assertEqual(segments, [{
            "start": 0.0,
            "end": 0.8,
            "text": "Hi all.",
            "words": [{"word": " Hi", "start": 0.0, "end": 0.3}, {"word": " all.", "start": 0.3, "end": 0.8}],
        }])
        self.assertIsInstance(segments[0]["start"], float)

    def test_warm_runs_silent_dummy_transcription_and_cleans_up(self):
        seen = {}

        def inspect_warmup_audio(kwargs):
            audio_path = kwargs["audio"]
            seen["path"] = audio_path
            seen["exists_during_call"] = os.path.exists(audio_path)
            with wave.open(audio_path, "rb") as wav_file:
                seen["channels"] = wav_file.getnchannels()
                seen["sample_width"] = wav_file.getsampwidth()
                seen["sample_rate"] = wav_file.getframerate()
                seen["frames"] = wav_file.getnframes()
            return {"text": ""}

        fake_model = FakeSttModule(on_call=inspect_warmup_audio)
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            status = transcriber.warm()

        self.assertTrue(status["runtime_imported"])
        self.assertTrue(status["model_loaded"])
        self.assertTrue(status["warmup_ran"])
        self.assertEqual(status["engine"], "mlx-audio-plus")
        self.assertTrue(seen["exists_during_call"])
        self.assertFalse(os.path.exists(seen["path"]))
        self.assertEqual(seen["channels"], 1)
        self.assertEqual(seen["sample_width"], 2)
        self.assertEqual(seen["sample_rate"], 16000)
        self.assertEqual(seen["frames"], 8000)
        self.assertEqual(fake_utils.load_calls, [LOCAL_STT_MODEL])

    def test_cached_whisper_snapshot_uses_direct_local_loader(self):
        fake_model = FakeSttModule(result={"text": "cached local model"})
        fake_utils = FakeUtilsModule(fake_model)

        with tempfile.TemporaryDirectory() as snapshot_dir:
            weights_path = os.path.join(snapshot_dir, "model.safetensors")
            with open(weights_path, "wb") as weights_file:
                weights_file.write(b"weights")

            class FakeHubModule:
                @staticmethod
                def try_to_load_from_cache(model_path, filename):
                    if model_path == LOCAL_STT_MODEL and filename == "model.safetensors":
                        return weights_path
                    return None

            def import_module(name):
                if name == "mlx_audio.stt.utils":
                    return fake_utils
                if name == "huggingface_hub":
                    return FakeHubModule
                raise ImportError(name)

            with patch.dict(os.environ, {"ESCRIBOLT_USE_DIRECT_WHISPER_CACHE": "1"}):
                with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
                    with patch.object(Transcriber, "_load_cached_whisper_model", return_value=fake_model) as load_cached:
                        transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                        with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                            text = transcriber.transcribe(audio_file.name)

        self.assertEqual(text, "cached local model")
        self.assertEqual(fake_utils.load_calls, [])
        load_cached.assert_called_once_with(Path(snapshot_dir))

    def test_cached_whisper_snapshot_can_disable_direct_local_loader(self):
        fake_model = FakeSttModule(result={"text": "generic cached local model"})
        fake_utils = FakeUtilsModule(fake_model)

        with tempfile.TemporaryDirectory() as snapshot_dir:
            weights_path = os.path.join(snapshot_dir, "model.safetensors")
            with open(weights_path, "wb") as weights_file:
                weights_file.write(b"weights")

            class FakeHubModule:
                @staticmethod
                def try_to_load_from_cache(model_path, filename):
                    if model_path == LOCAL_STT_MODEL and filename == "model.safetensors":
                        return weights_path
                    return None

            def import_module(name):
                if name == "mlx_audio.stt.utils":
                    return fake_utils
                if name == "huggingface_hub":
                    return FakeHubModule
                raise ImportError(name)

            with patch.dict(os.environ, {"ESCRIBOLT_USE_DIRECT_WHISPER_CACHE": "0"}):
                with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
                    with patch.object(Transcriber, "_load_cached_whisper_model") as load_cached:
                        transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                        with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                            text = transcriber.transcribe(audio_file.name)

        self.assertEqual(text, "generic cached local model")
        self.assertEqual(fake_utils.load_calls, [Path(snapshot_dir)])
        load_cached.assert_not_called()

    def test_transcribe_extracts_string_result_text(self):
        fake_model = FakeSttModule(result="  plain string result  ")
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                text = transcriber.transcribe(audio_file.name)

        self.assertEqual(text, "plain string result")

    def test_transcribe_preprocesses_quiet_edge_silence_audio(self):
        seen = {}

        def inspect_audio_path(kwargs):
            audio_path = kwargs["audio"]
            seen["path"] = audio_path
            data, sample_rate = sf.read(audio_path, dtype="float32")
            seen["sample_rate"] = sample_rate
            seen["duration"] = len(data) / sample_rate
            seen["rms"] = float(np.sqrt(np.mean(data * data)))
            seen["exists_during_call"] = os.path.exists(audio_path)
            return {"text": "processed"}

        fake_model = FakeSttModule(on_call=inspect_audio_path)
        fake_utils = FakeUtilsModule(fake_model)
        sample_rate = 16000
        silence = np.zeros(int(sample_rate * 0.3), dtype=np.float32)
        speech = np.sin(np.linspace(0, np.pi * 12, int(sample_rate * 0.8))).astype(np.float32) * 0.01
        audio = np.concatenate([silence, speech, silence])

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
            sf.write(audio_file.name, audio, sample_rate, subtype="PCM_16")
            with patch.dict(os.environ, {"ESCRIBOLT_PREPROCESS_LOCAL_STT_AUDIO": "1"}):
                with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
                    transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                    text = transcriber.transcribe(audio_file.name)
            self.assertNotEqual(seen["path"], audio_file.name)

        self.assertEqual(text, "processed")
        self.assertEqual(seen["sample_rate"], sample_rate)
        self.assertLessEqual(seen["duration"], len(audio) / sample_rate)
        self.assertGreater(seen["rms"], float(np.sqrt(np.mean(audio * audio))))
        self.assertTrue(seen["exists_during_call"])
        self.assertFalse(os.path.exists(seen["path"]))

    def test_audio_preprocessing_can_be_disabled(self):
        seen = {}

        def inspect_audio_path(kwargs):
            seen["path"] = kwargs["audio"]
            return {"text": "raw"}

        fake_model = FakeSttModule(on_call=inspect_audio_path)
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
            sf.write(audio_file.name, np.zeros(16000, dtype=np.float32), 16000, subtype="PCM_16")
            with patch.dict(os.environ, {"ESCRIBOLT_PREPROCESS_LOCAL_STT_AUDIO": "0"}):
                with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
                    transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
                    text = transcriber.transcribe(audio_file.name)
            self.assertEqual(seen["path"], audio_file.name)

        self.assertEqual(text, "raw")

    def test_warmup_retry_clears_transient_import_failure(self):
        fake_model = FakeSttModule(result={"text": ""})
        fake_utils = FakeUtilsModule(fake_model)
        attempts = {"count": 0}

        def import_module(name):
            if name != "mlx_audio.stt.utils":
                raise ImportError(name)
            attempts["count"] += 1
            if attempts["count"] == 1:
                raise ImportError("temporary download/import failure")
            return fake_utils

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with self.assertRaises(TranscriberRuntimeError):
                transcriber.warm()

            self.assertFalse(transcriber.is_runtime_imported())
            self.assertFalse(transcriber.is_model_loaded())

            status = transcriber.warm()

        self.assertEqual(attempts["count"], 2)
        self.assertTrue(status["model_loaded"])
        self.assertTrue(status["warmup_ran"])


class RepetitionLoopTests(unittest.TestCase):
    def test_collapses_single_word_loop(self):
        text = "Y bueno, " + "bueno, " * 120 + "que es bastante posible."
        self.assertEqual(collapse_repetition_loops(text), "Y bueno, que es bastante posible.")

    def test_collapses_trailing_word_loop(self):
        text = "vale abrazo tengo " + " ".join(["tiempo"] * 300)
        self.assertEqual(collapse_repetition_loops(text), "vale abrazo tengo tiempo")

    def test_collapses_phrase_loop(self):
        text = "Start. " + "thank you for watching. " * 10 + "End."
        self.assertEqual(collapse_repetition_loops(text), "Start. thank you for watching. End.")

    def test_keeps_natural_repetition(self):
        for text in ("bueno, bueno, vale", "no no no", "very very very good", "ha ha ha ha"):
            self.assertEqual(collapse_repetition_loops(text), text)

    def test_transcribe_disables_previous_text_conditioning_and_cleans_loops(self):
        fake_model = FakeSttModule(result={"text": "hola " + "tiempo " * 50})
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                text = transcriber.transcribe(audio_file.name)

        self.assertEqual(text, "hola tiempo")
        self.assertIs(fake_model.calls[0]["condition_on_previous_text"], False)

    def _speech_like(self, seconds, silences=(), sample_rate=16000):
        """Noise at speech level, with true silence over each (start, end) range in seconds."""
        rng = np.random.default_rng(0)
        audio = (rng.standard_normal(int(seconds * sample_rate)) * 0.1).astype("float32")
        for start, end in silences:
            audio[int(start * sample_rate):int(end * sample_rate)] = 0.0
        return audio

    def _run_plain_transcribe(self, audio, on_call=None, sample_rate=16000):
        fake_model = FakeSttModule(result={"text": " Hi all. ", "language": "en"}, on_call=on_call)
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                sf.write(audio_file.name, audio, sample_rate)
                text = transcriber.transcribe(audio_file.name)
                transcriber.transcribe_with_segments(audio_file.name)
        return text, fake_model.calls

    def test_silence_split_cuts_at_the_quiet_gaps(self):
        audio = self._speech_like(70, silences=[(22.0, 22.6), (49.0, 49.5)])
        cuts = find_silence_split_points(audio)
        self.assertEqual(len(cuts), 2)
        self.assertTrue(22.0 * 16000 <= cuts[0] <= 22.6 * 16000, cuts[0] / 16000)
        self.assertTrue(49.0 * 16000 <= cuts[1] <= 49.5 * 16000, cuts[1] / 16000)

    def test_silence_split_keeps_every_chunk_within_one_window(self):
        audio = self._speech_like(95)  # no pauses at all
        bounds = [0, *find_silence_split_points(audio), len(audio)]
        self.assertGreaterEqual(len(bounds), 5)
        for start, end in zip(bounds, bounds[1:]):
            self.assertLessEqual(end - start, 30 * 16000)
            self.assertGreater(end - start, 0)

    def test_silence_split_leaves_short_audio_whole(self):
        self.assertEqual(find_silence_split_points(self._speech_like(30)), [])

    def test_short_plain_transcribe_skips_timestamps_and_segments_keep_them(self):
        text, calls = self._run_plain_transcribe(self._speech_like(8))

        self.assertEqual(text, "Hi all.")
        plain_call, segments_call = calls
        self.assertIsInstance(plain_call["audio"], str)
        self.assertIs(plain_call["without_timestamps"], True)
        self.assertNotIn("word_timestamps", plain_call)
        self.assertNotIn("without_timestamps", segments_call)
        self.assertTrue(segments_call["word_timestamps"])

    def test_long_plain_transcribe_decodes_silence_split_chunks(self):
        replies = iter([{"text": " First part.", "language": "es"}, {"text": " second part. ", "language": "es"}])
        audio = self._speech_like(45, silences=[(25.0, 25.5)])
        text, calls = self._run_plain_transcribe(audio, on_call=lambda call: next(replies, {"text": "", "segments": []}))

        self.assertEqual(text, "First part. second part.")
        first, second = calls[0], calls[1]
        self.assertTrue(25.0 * 16000 <= len(first["audio"]) <= 25.5 * 16000)
        self.assertEqual(len(first["audio"]) + len(second["audio"]), len(audio))
        self.assertTrue(first["without_timestamps"] and second["without_timestamps"])
        self.assertNotIn("language", first)
        self.assertEqual(second["language"], "es")

    def test_plain_transcribe_keeps_timestamps_when_audio_cannot_be_inspected(self):
        fake_model = FakeSttModule(result={"text": "hello"})
        fake_utils = FakeUtilsModule(fake_model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                transcriber.transcribe(audio_file.name)  # empty file: unreadable

        self.assertNotIn("without_timestamps", fake_model.calls[0])
        self.assertIsInstance(fake_model.calls[0]["audio"], str)

    def _run_with_whisper(self, model, audio, **transcribe_kwargs):
        fake_utils = FakeUtilsModule(model)

        def import_module(name):
            if name == "mlx_audio.stt.utils":
                return fake_utils
            raise ImportError(name)

        with patch("backend.transcriber.importlib.import_module", side_effect=import_module):
            transcriber = Transcriber(model_path=LOCAL_STT_MODEL)
            with tempfile.NamedTemporaryFile(suffix=".wav") as audio_file:
                sf.write(audio_file.name, audio, 16000)
                return transcriber.transcribe(audio_file.name, **transcribe_kwargs)

    def test_auto_language_dictation_detects_and_decodes_in_one_pass(self):
        model = FakeWhisperModel()
        single_pass = {"text": "Hola a todos.", "language": "es"}
        with patch.object(Transcriber, "_detect_and_decode_one_window", return_value=single_pass) as one_window:
            text, language = self._run_with_whisper(model, self._speech_like(8), include_language=True)

        self.assertEqual((text, language), ("Hola a todos.", "es"))
        one_window.assert_called_once()
        self.assertEqual(model.calls, [])

    def test_dictation_with_a_set_language_keeps_using_generate(self):
        model = FakeWhisperModel()
        with patch.object(Transcriber, "_detect_and_decode_one_window") as one_window:
            text = self._run_with_whisper(model, self._speech_like(8), language="en")

        self.assertEqual(text, "hello world")
        one_window.assert_not_called()
        self.assertEqual(model.calls[0]["language"], "en")
        self.assertIs(model.calls[0]["without_timestamps"], True)

    def test_long_auto_language_dictation_detects_on_the_first_chunk_only(self):
        model = FakeWhisperModel(result={"text": " segunda parte.", "language": "es"})
        single_pass = {"text": "Primera parte.", "language": "es"}
        audio = self._speech_like(45, silences=[(25.0, 25.5)])
        with patch.object(Transcriber, "_detect_and_decode_one_window", return_value=single_pass) as one_window:
            text = self._run_with_whisper(model, audio)

        self.assertEqual(text, "Primera parte. segunda parte.")
        one_window.assert_called_once()
        self.assertEqual(len(model.calls), 1)
        self.assertEqual(model.calls[0]["language"], "es")

    def test_single_pass_failure_falls_back_to_generate(self):
        model = FakeWhisperModel()
        with patch.object(Transcriber, "_detect_and_decode_one_window", side_effect=RuntimeError("boom")):
            text = self._run_with_whisper(model, self._speech_like(8))

        self.assertEqual(text, "hello world")
        self.assertIs(model.calls[0]["without_timestamps"], True)
        self.assertNotIn("language", model.calls[0])

    def test_one_window_retries_warmer_and_keeps_the_detected_language(self):
        model = FakeWhisperModel(decode_results=[
            decoding_result(text="ruido", avg_logprob=-1.6),
            decoding_result(text="Hola a todos."),
        ])
        result = Transcriber()._detect_and_decode_one_window(model, self._speech_like(8))

        self.assertEqual(result, {"text": "Hola a todos.", "language": "es"})
        first, second = model.decode_options
        self.assertIsNone(first.language)
        self.assertEqual(second.language, "es")
        self.assertEqual((first.temperature, second.temperature), (0.0, 0.2))
        self.assertTrue(first.without_timestamps and second.without_timestamps)
        self.assertEqual(model.decode_segment_shape, (3000, 128))

    def test_one_window_returns_no_text_for_silence(self):
        model = FakeWhisperModel(decode_results=[
            decoding_result(text="Gracias.", language="en", avg_logprob=-1.2, no_speech_prob=0.9),
        ])
        result = Transcriber()._detect_and_decode_one_window(model, np.zeros(16000 * 3, dtype="float32"))

        self.assertEqual(result, {"text": "", "language": "en"})
        self.assertEqual(len(model.decode_options), 1)

    def test_one_window_passes_the_vocabulary_prompt_as_tokens(self):
        model = FakeWhisperModel(decode_results=[decoding_result()])
        with patch.object(Transcriber, "_encode_whisper_prompt", return_value=[11, 22]) as encode:
            Transcriber()._detect_and_decode_one_window(model, self._speech_like(8), "Glossary: Okonkwo.")

        encode.assert_called_once_with(model, "Glossary: Okonkwo.")
        self.assertEqual(model.decode_options[0].prompt, [11, 22])

if __name__ == "__main__":
    unittest.main()
