import json
import os
import tempfile
import unittest
from unittest.mock import patch

import backend.main as backend_main
from backend.main import (
    _is_safe_audio_path,
    _bootstrap_auth_token,
    normalize_pro_llm_provider_id,
    build_whisper_vocabulary_prompt,
    normalize_whisper_language_code,
)


class MainBackendTests(unittest.TestCase):
    def test_pro_llm_provider_id_normalizes_to_public_default(self):
        self.assertEqual(normalize_pro_llm_provider_id(None), "escribolt")
        self.assertEqual(normalize_pro_llm_provider_id(""), "escribolt")
        self.assertEqual(normalize_pro_llm_provider_id(" Escribolt "), "escribolt")
        self.assertEqual(normalize_pro_llm_provider_id("custom-provider"), "custom-provider")

    def test_whisper_vocabulary_prompt_is_short_deduped_glossary(self):
        self.assertIsNone(build_whisper_vocabulary_prompt(None))
        self.assertIsNone(build_whisper_vocabulary_prompt(["", "  "]))
        self.assertEqual(
            build_whisper_vocabulary_prompt(["Okonkwo", "okonkwo", "Acme, Inc", "Escribolt"]),
            "Glossary: Okonkwo, Acme Inc, Escribolt.",
        )
        long_prompt = build_whisper_vocabulary_prompt([f"Term{i:03d}" for i in range(500)])
        self.assertLessEqual(len(long_prompt), 620)

    def test_whisper_language_code_normalizes_regional_codes(self):
        self.assertIsNone(normalize_whisper_language_code(None))
        self.assertIsNone(normalize_whisper_language_code(""))
        self.assertIsNone(normalize_whisper_language_code("auto"))
        self.assertEqual(normalize_whisper_language_code(" es-419 "), "es")
        self.assertEqual(normalize_whisper_language_code("en_US"), "en")
        self.assertEqual(normalize_whisper_language_code("pt-BR"), "pt")
        self.assertEqual(normalize_whisper_language_code("zh-Hant"), "zh")

    def test_streaming_recording_reports_too_short_without_stale_audio_path(self):
        class FakeTooShortRecorder:
            output_filename = os.path.join(tempfile.gettempdir(), "previous-dictation.wav")

            def record_streaming(self):
                yield b"short audio"

            def get_last_error(self):
                return {
                    "code": "speech_too_short",
                    "message": "Captured speech was too short (0.12s).",
                }

        from fastapi.testclient import TestClient

        with patch.object(backend_main, "recorder", FakeTooShortRecorder()):
            client = TestClient(backend_main.app)
            response = client.post("/start_recording_stream")

        self.assertEqual(response.status_code, 200)
        payloads = [
            json.loads(line.removeprefix("data: "))
            for line in response.text.splitlines()
            if line.startswith("data: ")
        ]
        recording_done = next(payload for payload in payloads if payload.get("event") == "recording_done")
        self.assertIsNone(recording_done.get("audio_file"))
        self.assertEqual(recording_done.get("error_code"), "speech_too_short")
        self.assertIn("too short", recording_done.get("message", ""))

    def test_local_chat_forwards_first_time_model_progress(self):
        class FakeEnhancer:
            def stream_completion(self, messages, max_tokens, on_status=None):
                on_status(
                    "loading-model",
                    "Downloading Qwen (about 4 GB) for first-time setup. This can take several minutes.",
                )
                yield "Ready"

        from fastapi.testclient import TestClient

        with (
            patch.object(backend_main, "_BACKEND_AUTH_TOKEN", None),
            patch.object(backend_main, "get_enhancer", return_value=FakeEnhancer()),
            patch.object(backend_main, "load_prompt_template", return_value="Hello"),
        ):
            client = TestClient(backend_main.app)
            response = client.post(
                "/v1/chat/stream",
                json={"model": "local", "prompt_variables": {}},
            )

        self.assertEqual(response.status_code, 200)
        payloads = [
            json.loads(line.removeprefix("data: "))
            for line in response.text.splitlines()
            if line.startswith("data: ")
        ]
        progress = next(payload for payload in payloads if payload.get("event") == "progress")
        self.assertEqual(progress.get("step"), "model-setup")
        self.assertIn("Downloading Qwen", progress.get("message", ""))
        self.assertIn("several minutes", progress.get("message", ""))

    def test_removed_runtime_bootstrap_endpoint_is_not_exposed(self):
        from fastapi.testclient import TestClient

        with patch.object(backend_main, "_BACKEND_AUTH_TOKEN", None):
            response = TestClient(backend_main.app).post("/runtime/bootstrap", json={})

        self.assertEqual(response.status_code, 404)


class FakeIdleTranscriber:
    def __init__(self):
        self.in_memory = True
        self.releases = 0

    def has_model_in_memory(self):
        return self.in_memory

    def is_model_loaded(self):
        return self.in_memory

    def release_resources(self):
        self.releases += 1
        released, self.in_memory = self.in_memory, False
        return released


class FakeIdleEnhancer:
    def __init__(self):
        self.model = object()
        self.unloads = 0

    def unload_model(self):
        self.unloads += 1
        self.model = None
        return True


class IdleModelUnloadTests(unittest.TestCase):
    def setUp(self):
        self.transcriber = FakeIdleTranscriber()
        self.enhancer = FakeIdleEnhancer()
        for name, value in {
            "transcriber": self.transcriber,
            "enhancer": self.enhancer,
            "_active_model_jobs": 0,
            "_last_model_activity": 1000.0,
            "LOCAL_STT_IDLE_UNLOAD_SECONDS": 300,
            "LOCAL_LLM_IDLE_UNLOAD_SECONDS": 0,
            "_emit_memory_event": lambda *_args, **_kwargs: None,
        }.items():
            patcher = patch.object(backend_main, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_speech_model_is_unloaded_after_five_idle_minutes_and_the_llm_kept(self):
        self.assertIsNone(backend_main.release_idle_models(now=1000.0 + 299))
        released = backend_main.release_idle_models(now=1000.0 + 300)
        self.assertEqual(released, {"transcriber": True, "enhancer": False})
        self.assertEqual(self.enhancer.unloads, 0)
        # Already unloaded: later sweeps do nothing (and log nothing).
        self.assertIsNone(backend_main.release_idle_models(now=1000.0 + 900))
        self.assertEqual(self.transcriber.releases, 1)

    def test_nothing_is_unloaded_while_a_model_job_runs(self):
        backend_main._active_model_jobs = 1
        self.assertIsNone(backend_main.release_idle_models(now=1000.0 + 3600))
        self.assertEqual(self.transcriber.releases, 0)

    def test_llm_is_unloaded_when_its_limit_is_set(self):
        with patch.object(backend_main, "LOCAL_LLM_IDLE_UNLOAD_SECONDS", 600):
            self.assertEqual(backend_main.release_idle_models(now=1000.0 + 300), {"transcriber": True, "enhancer": False})
            self.assertEqual(backend_main.release_idle_models(now=1000.0 + 600), {"transcriber": False, "enhancer": True})

    def test_a_job_resets_the_idle_clock(self):
        backend_main.begin_model_activity()
        backend_main.end_model_activity()
        self.assertIsNone(backend_main.release_idle_models(now=1000.0 + 300))
        self.assertEqual(backend_main._active_model_jobs, 0)


class ModelMemoryStatusTests(unittest.TestCase):
    def setUp(self):
        import mlx.core as mx
        import mlx.nn as nn

        self.transcriber = FakeIdleTranscriber()
        self.transcriber._model = nn.Linear(64, 32)  # (64*32 + 32) float32 = 8320 bytes
        self.enhancer = FakeIdleEnhancer()
        self.enhancer.model = nn.Linear(16, 8)  # (16*8 + 8) float32 = 544 bytes
        mx.eval(self.transcriber._model.parameters(), self.enhancer.model.parameters())
        for name, value in {
            "transcriber": self.transcriber,
            "enhancer": self.enhancer,
            "_active_model_jobs": 0,
            "_last_model_activity": 1000.0,
            "LOCAL_STT_IDLE_UNLOAD_SECONDS": 300,
            "LOCAL_LLM_IDLE_UNLOAD_SECONDS": 300,
            "_emit_memory_event": lambda *_args, **_kwargs: None,
        }.items():
            patcher = patch.object(backend_main, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_status_reports_each_models_weights_and_time_until_unload(self):
        status = backend_main.get_model_memory_status(now=1000.0 + 120)
        self.assertEqual(status["speech"]["bytes"], 8320)
        self.assertEqual(status["llm"]["bytes"], 544)
        self.assertEqual(status["speech"]["unloadsInSeconds"], 180)
        self.assertEqual(status["llm"]["unloadsInSeconds"], 180)
        self.assertTrue(status["llm"]["loaded"])
        self.assertFalse(status["llm"]["inUse"])

    def test_status_names_the_catalog_id_of_each_model(self):
        with patch.object(backend_main, "get_local_llm_model_path", lambda: "mlx-community/Qwen3.5-4B-MLX-4bit"):
            self.assertEqual(backend_main.get_model_memory_status(now=1000.0)["llm"]["id"], "qwen35")
        with patch.object(backend_main, "get_local_stt_model_path", lambda: "someone/unknown-model"):
            self.assertIsNone(backend_main.get_model_memory_status(now=1000.0)["speech"]["id"])

    def test_status_has_no_countdown_while_a_model_is_in_use_or_kept_loaded(self):
        backend_main._active_model_jobs = 1
        status = backend_main.get_model_memory_status(now=1000.0 + 120)
        self.assertTrue(status["speech"]["inUse"])
        self.assertIsNone(status["speech"]["unloadsInSeconds"])
        backend_main._active_model_jobs = 0
        with patch.object(backend_main, "LOCAL_LLM_IDLE_UNLOAD_SECONDS", 0):
            self.assertIsNone(backend_main.get_model_memory_status(now=1000.0)["llm"]["unloadsInSeconds"])

    def test_unload_endpoint_releases_only_the_model_asked_for(self):
        result = backend_main.release_models(backend_main.ReleaseModelsRequest(models=["llm"]))
        self.assertEqual(result["released"], {"transcriber": False, "enhancer": True})
        self.assertFalse(result["memory"]["llm"]["loaded"])
        self.assertEqual(result["memory"]["llm"]["bytes"], 0)
        self.assertTrue(result["memory"]["speech"]["loaded"])
        self.assertEqual(self.transcriber.releases, 0)

    def test_unload_endpoint_refuses_while_a_model_is_in_use(self):
        backend_main._active_model_jobs = 1
        result = backend_main.release_models(backend_main.ReleaseModelsRequest(models=["speech"]))
        self.assertEqual(result["status"], "busy")
        self.assertEqual(self.transcriber.releases, 0)


class LocalLlmLoadProgressTests(unittest.TestCase):
    def test_idle_limits_default_to_five_minutes_for_both_models(self):
        if os.environ.get("ESCRIBOLT_MODEL_IDLE_UNLOAD_SECONDS") or os.environ.get("ESCRIBOLT_LOCAL_STT_IDLE_UNLOAD_SECONDS") \
                or os.environ.get("ESCRIBOLT_LOCAL_LLM_IDLE_UNLOAD_SECONDS"):
            self.skipTest("idle limits set in the environment")
        self.assertEqual(backend_main.LOCAL_STT_IDLE_UNLOAD_SECONDS, 300)
        self.assertEqual(backend_main.LOCAL_LLM_IDLE_UNLOAD_SECONDS, 300)

    def test_summary_stream_reports_the_model_loading_before_the_text(self):
        class LoadingEnhancer:
            model = None

            def stream_completion(self, messages, max_tokens=2048, on_status=None):
                on_status("loading-model", "Loading cached Qwen 3.5 model.", {"estimatedMs": 4000})
                on_status("model-loaded", "Local AI model is ready.")
                yield "Ship on Friday."

        from fastapi.testclient import TestClient

        with patch.object(backend_main, "get_enhancer", return_value=LoadingEnhancer()), \
                patch.object(backend_main, "_BACKEND_AUTH_TOKEN", None), \
                patch.object(backend_main, "_set_local_llm_status", lambda **_kwargs: {}):
            response = TestClient(backend_main.app).post("/stream_summary", json={"prompt": "Summarize", "selected_text": "notes"})
        events = [json.loads(line.removeprefix("data: ")) for line in response.text.splitlines() if line.startswith("data: ")]
        self.assertEqual(events[0], {
            "event": "progress", "step": "model-setup", "stage": "loading-model",
            "message": "Loading cached Qwen 3.5 model.", "estimatedMs": 4000,
        })
        self.assertEqual(events[1]["stage"], "model-loaded")
        self.assertNotIn("estimatedMs", events[1])
        self.assertEqual([e for e in events if e["event"] == "chunk"], [{"event": "chunk", "text": "Ship on Friday."}])
        self.assertEqual(events[-1], {"event": "done"})


class RecordingPreloadTests(unittest.TestCase):
    def _start_recording(self, payload):
        class FakeRecorder:
            def record(self):
                return "/tmp/escribolt-test-dictation.wav"

        from fastapi.testclient import TestClient

        with patch.object(backend_main, "recorder", FakeRecorder()), \
                patch.object(backend_main, "start_local_stt_preload") as preload:
            response = TestClient(backend_main.app).post("/start_recording", json=payload)
        self.assertEqual(response.json()["status"], "success")
        return preload.call_count

    def test_local_dictation_reloads_the_speech_model_while_recording(self):
        self.assertEqual(self._start_recording({"requested_mode": "transcription", "preload_local_stt": True}), 1)

    def test_other_recordings_leave_the_speech_model_alone(self):
        self.assertEqual(self._start_recording({"requested_mode": "transcription"}), 0)


class SafeAudioPathTests(unittest.TestCase):
    """P0-1: audio_path passed to /transcribe_file must resolve inside an allowed dir."""

    def setUp(self):
        self._original_allowed = backend_main._ALLOWED_AUDIO_DIRS
        # Build a fake allowlist mirroring how the startup hook does it
        self.temp_root = os.path.realpath(tempfile.mkdtemp())
        self.recordings_root = os.path.realpath(tempfile.mkdtemp())
        backend_main._ALLOWED_AUDIO_DIRS = (self.temp_root, self.recordings_root)

    def tearDown(self):
        backend_main._ALLOWED_AUDIO_DIRS = self._original_allowed

    def test_path_inside_temp_dir_is_allowed(self):
        sample = os.path.join(self.temp_root, "foo.wav")
        self.assertTrue(_is_safe_audio_path(sample))

    def test_path_inside_recordings_dir_is_allowed(self):
        sample = os.path.join(self.recordings_root, "rec-1.wav")
        self.assertTrue(_is_safe_audio_path(sample))

    def test_traversal_outside_temp_dir_is_rejected(self):
        evil = os.path.join(self.temp_root, "..", "etc", "passwd")
        self.assertFalse(_is_safe_audio_path(evil))

    def test_unrelated_system_path_is_rejected(self):
        self.assertFalse(_is_safe_audio_path("/etc/passwd"))
        self.assertFalse(_is_safe_audio_path("/Users/target/.ssh/id_rsa"))

    def test_empty_or_non_string_is_rejected(self):
        self.assertFalse(_is_safe_audio_path(""))
        self.assertFalse(_is_safe_audio_path(None))
        self.assertFalse(_is_safe_audio_path(123))

    def test_path_with_null_byte_is_rejected(self):
        # os.path.realpath raises on null bytes; helper must catch and return False
        self.assertFalse(_is_safe_audio_path("/tmp/foo\x00.wav"))


class AuthTokenBootstrapTests(unittest.TestCase):
    """P0-2: auth token resolution from env, file, or permissive dev mode."""

    def setUp(self):
        self._original_token = backend_main._BACKEND_AUTH_TOKEN
        self.tmpdir = tempfile.mkdtemp()
        self.tmp_token_path = os.path.join(self.tmpdir, "backend.token")
        backend_main._BACKEND_TOKEN_PATH = self.tmp_token_path

    def tearDown(self):
        backend_main._BACKEND_AUTH_TOKEN = self._original_token

    def test_env_var_token_is_used(self):
        valid = "a" * 64
        with patch.dict(os.environ, {"ESCRIBOLT_BACKEND_AUTH_TOKEN": valid}, clear=False):
            result = _bootstrap_auth_token()
        self.assertEqual(result, valid)
        self.assertEqual(backend_main._BACKEND_AUTH_TOKEN, valid)
        # Must NOT have written a file when env var was authoritative
        self.assertFalse(os.path.exists(self.tmp_token_path))

    def test_existing_disk_token_is_reused(self):
        valid = "b" * 64
        with open(self.tmp_token_path, "w") as f:
            f.write(valid + "\n")
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("ESCRIBOLT_BACKEND_AUTH_TOKEN", None)
            result = _bootstrap_auth_token()
        self.assertEqual(result, valid)
        self.assertEqual(backend_main._BACKEND_AUTH_TOKEN, valid)

    def test_no_env_no_file_yields_permissive_mode(self):
        if os.path.exists(self.tmp_token_path):
            os.unlink(self.tmp_token_path)
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("ESCRIBOLT_BACKEND_AUTH_TOKEN", None)
            result = _bootstrap_auth_token()
        self.assertIsNone(result)
        self.assertIsNone(backend_main._BACKEND_AUTH_TOKEN)

    def test_malformed_env_token_falls_through(self):
        with patch.dict(os.environ, {"ESCRIBOLT_BACKEND_AUTH_TOKEN": "not-a-token"}, clear=False):
            result = _bootstrap_auth_token()
        # No file, invalid env → permissive mode
        self.assertIsNone(result)
        self.assertIsNone(backend_main._BACKEND_AUTH_TOKEN)


class AuthMiddlewareTests(unittest.TestCase):
    """P0-2: FastAPI middleware rejects requests without a valid token."""

    def setUp(self):
        self._original_token = backend_main._BACKEND_AUTH_TOKEN
        self._original_allowed = backend_main._ALLOWED_AUDIO_DIRS
        backend_main._BACKEND_AUTH_TOKEN = "c" * 64
        backend_main._ALLOWED_AUDIO_DIRS = (os.path.realpath(tempfile.gettempdir()),)
        from fastapi.testclient import TestClient
        self.client = TestClient(backend_main.app)

    def tearDown(self):
        backend_main._BACKEND_AUTH_TOKEN = self._original_token
        backend_main._ALLOWED_AUDIO_DIRS = self._original_allowed

    def test_health_path_bypasses_auth(self):
        # /runtime/health is in the bypass list
        resp = self.client.get("/runtime/health")
        self.assertEqual(resp.status_code, 200)

    def test_health_path_with_trailing_slash_bypasses_auth(self):
        resp = self.client.get("/runtime/health/")
        self.assertEqual(resp.status_code, 200)

    def test_mutating_endpoint_rejects_no_token(self):
        resp = self.client.post("/start_recording", json={})
        self.assertEqual(resp.status_code, 401)

    def test_mutating_endpoint_rejects_wrong_token(self):
        resp = self.client.post(
            "/start_recording",
            json={},
            headers={"X-Escribolt-Token": "x" * 64},
        )
        self.assertEqual(resp.status_code, 401)

    def test_mutating_endpoint_accepts_correct_token(self):
        # /stop_recording is a safe no-op mutating endpoint that's always callable
        resp = self.client.post(
            "/stop_recording",
            headers={"X-Escribolt-Token": "c" * 64},
        )
        # 200 (stopped) is the expected outcome; 401 would mean auth failed
        self.assertNotEqual(resp.status_code, 401)


class SafeAudioPathEndpointTests(unittest.TestCase):
    """P0-1: /transcribe_file rejects paths outside the allowlist."""

    def setUp(self):
        self._original_token = backend_main._BACKEND_AUTH_TOKEN
        self._original_allowed = backend_main._ALLOWED_AUDIO_DIRS
        self.tmp_root = os.path.realpath(tempfile.mkdtemp())
        backend_main._BACKEND_AUTH_TOKEN = "d" * 64
        backend_main._ALLOWED_AUDIO_DIRS = (self.tmp_root,)
        from fastapi.testclient import TestClient
        self.client = TestClient(backend_main.app)

    def tearDown(self):
        backend_main._BACKEND_AUTH_TOKEN = self._original_token
        backend_main._ALLOWED_AUDIO_DIRS = self._original_allowed

    def test_path_outside_allowlist_rejected(self):
        resp = self.client.post(
            "/transcribe_file",
            json={"audio_path": "/etc/passwd"},
            headers={"X-Escribolt-Token": "d" * 64},
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body.get("status"), "error")
        self.assertEqual(body.get("message"), "Audio file not found")

    def test_transcribe_file_returns_the_language_whisper_used(self):
        audio_path = os.path.join(self.tmp_root, "dictation.wav")
        with open(audio_path, "wb") as handle:
            handle.write(b"RIFF")

        class FakeTranscriber:
            def transcribe(self, path, language=None, initial_prompt=None, include_language=False):
                return ("Hola a todos", "es") if include_language else "Hola a todos"

        with patch.object(backend_main, "get_transcriber", return_value=FakeTranscriber()):
            resp = self.client.post(
                "/transcribe_file",
                json={"audio_path": audio_path},
                headers={"X-Escribolt-Token": "d" * 64},
            )
        body = resp.json()
        self.assertEqual(body.get("status"), "success")
        self.assertEqual(body.get("text"), "Hola a todos")
        self.assertEqual(body.get("language"), "es")

    def test_path_with_traversal_rejected(self):
        evil = os.path.join(self.tmp_root, "..", "etc", "passwd")
        resp = self.client.post(
            "/transcribe_file",
            json={"audio_path": evil},
            headers={"X-Escribolt-Token": "d" * 64},
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body.get("status"), "error")


class PaidPlanFlowTests(unittest.TestCase):
    """Verify the auth middleware does not break the paid-user flows that
    route through the local Python backend to api.escribolt.com.

    The Electron renderer uses hand-rolled http.request calls for:
      - /stream_summary   (recordings summary in local mode)
      - /v1/chat/stream   (chat with pro/byok routing)
      - /v1/chat/title    (chat title generation)
    All three now include X-Escribolt-Token, so they pass auth and reach
    the body of the endpoint (which short-circuits with 400/500 for the
    missing real payload — that's fine; what matters is that auth does
    not block them with 401).
    """

    def setUp(self):
        self._original_token = backend_main._BACKEND_AUTH_TOKEN
        self._original_allowed = backend_main._ALLOWED_AUDIO_DIRS
        backend_main._BACKEND_AUTH_TOKEN = "e" * 64
        backend_main._ALLOWED_AUDIO_DIRS = (os.path.realpath(tempfile.gettempdir()),)
        from fastapi.testclient import TestClient
        self.client = TestClient(backend_main.app)

    def tearDown(self):
        backend_main._BACKEND_AUTH_TOKEN = self._original_token
        backend_main._ALLOWED_AUDIO_DIRS = self._original_allowed

    def test_stream_summary_paid_user_reaches_endpoint(self):
        # Auth middleware must pass (status != 401). The endpoint body will
        # likely 500 because the request body is empty, but that's the
        # endpoint's problem, not the auth layer's.
        resp = self.client.post(
            "/stream_summary",
            json={},
            headers={"X-Escribolt-Token": "e" * 64},
        )
        self.assertNotEqual(resp.status_code, 401)

    def test_v1_chat_stream_paid_user_reaches_endpoint(self):
        resp = self.client.post(
            "/v1/chat/stream",
            json={"model": "pro", "prompt_variables": {}},
            headers={"X-Escribolt-Token": "e" * 64},
        )
        self.assertNotEqual(resp.status_code, 401)

    def test_v1_chat_title_paid_user_reaches_endpoint(self):
        resp = self.client.post(
            "/v1/chat/title",
            json={"first_message": "hello", "model": "pro"},
            headers={"X-Escribolt-Token": "e" * 64},
        )
        self.assertNotEqual(resp.status_code, 401)

    def test_paid_user_endpoints_reject_missing_token(self):
        # Without the token, the same endpoints must be rejected.
        for path in ("/stream_summary", "/v1/chat/stream", "/v1/chat/title"):
            resp = self.client.post(path, json={})
            self.assertEqual(
                resp.status_code, 401,
                f"{path} should require auth, got {resp.status_code}",
            )


if __name__ == "__main__":
    unittest.main()
