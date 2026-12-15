import json
import os
import shutil
import threading
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import backend.main as backend_main
import sys

from backend import model_download_worker
from backend.local_models import (
    LOCAL_MODELS, RETIRED_LOCAL_MODELS, LocalModelManager, ProcessFetch, download_worker_command, inspect_repo, repo_cache_dir,
)

PARAKEET = LOCAL_MODELS["parakeet-v3"]["repo"]
WHISPER = LOCAL_MODELS["whisper-turbo"]["repo"]
QWEN35 = LOCAL_MODELS["qwen35"]["repo"]
GEMMA = RETIRED_LOCAL_MODELS["gemma"]["repo"]


def write_snapshot(cache_root, repo, files, commit="abc123"):
    """Lay out a Hugging Face cache entry: blobs, a snapshot of symlinks, and refs/main.

    Give each repo in one cache its own commit: huggingface_hub deletes revisions by
    hash across every repo (real commit hashes never collide).
    """
    repo_dir = repo_cache_dir(repo, Path(cache_root))
    blobs = repo_dir / "blobs"
    snapshot = repo_dir / "snapshots" / commit
    blobs.mkdir(parents=True, exist_ok=True)
    snapshot.mkdir(parents=True, exist_ok=True)
    (repo_dir / "refs").mkdir(exist_ok=True)
    (repo_dir / "refs" / "main").write_text(commit)
    for index, (name, content) in enumerate(files.items()):
        blob = blobs / f"blob{index}"
        blob.write_bytes(content if isinstance(content, bytes) else content.encode())
        (snapshot / name).symlink_to(blob)
    return repo_dir


def wait_for(predicate, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return False


class InspectRepoTests(unittest.TestCase):
    def test_missing_repo_is_not_downloaded(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(inspect_repo(WHISPER, Path(root)), {"downloaded": False, "sizeOnDiskBytes": 0})

    def test_single_file_model_with_config_is_downloaded(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, WHISPER, {"config.json": "{}", "model.safetensors": b"x" * 100})
            state = inspect_repo(WHISPER, Path(root))
        self.assertTrue(state["downloaded"])
        self.assertEqual(state["sizeOnDiskBytes"], 102)

    def test_interrupted_download_without_weights_is_partial(self):
        with tempfile.TemporaryDirectory() as root:
            repo_dir = write_snapshot(root, PARAKEET, {"config.json": "{}"})
            (repo_dir / "blobs" / "weights.incomplete").write_bytes(b"x" * 500)
            state = inspect_repo(PARAKEET, Path(root))
        self.assertFalse(state["downloaded"])
        self.assertEqual(state["sizeOnDiskBytes"], 502)

    def test_sharded_model_needs_every_shard(self):
        index = json.dumps({"weight_map": {"a": "model-00001.safetensors", "b": "model-00002.safetensors"}})
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, QWEN35, {
                "config.json": "{}",
                "model.safetensors.index.json": index,
                "model-00001.safetensors": b"x",
            })
            self.assertFalse(inspect_repo(QWEN35, Path(root))["downloaded"])
            snapshot = repo_cache_dir(QWEN35, Path(root)) / "snapshots" / "abc123"
            (snapshot / "model-00002.safetensors").write_bytes(b"y")
            self.assertTrue(inspect_repo(QWEN35, Path(root))["downloaded"])


class LocalModelManagerTests(unittest.TestCase):
    def test_list_marks_active_and_downloaded_models(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, WHISPER, {"config.json": "{}", "model.safetensors": b"x"})
            manager = LocalModelManager(cache_dir=Path(root))
            models = {entry["id"]: entry for entry in manager.list_models(active_paths=[WHISPER])}
        self.assertEqual(set(models), set(LOCAL_MODELS))
        self.assertTrue(models["whisper-turbo"]["downloaded"])
        self.assertTrue(models["whisper-turbo"]["active"])
        self.assertFalse(models["parakeet-v3"]["downloaded"])
        self.assertFalse(models["parakeet-v3"]["active"])
        self.assertEqual(models["parakeet-v3"]["kind"], "stt")
        self.assertEqual(models["qwen35"]["kind"], "llm")

    def test_retired_model_is_listed_only_while_on_disk_and_can_be_removed(self):
        with tempfile.TemporaryDirectory() as root:
            manager = LocalModelManager(cache_dir=Path(root), snapshot_download=lambda *a, **k: None)
            self.assertNotIn("gemma", {entry["id"] for entry in manager.list_models()})
            self.assertEqual(manager.start_download("gemma")["status"], "error")

            repo_dir = write_snapshot(root, GEMMA, {"config.json": "{}", "model.safetensors": b"x" * 10})
            listed = {entry["id"]: entry for entry in manager.list_models()}
            self.assertTrue(listed["gemma"]["retired"])
            self.assertGreater(listed["gemma"]["sizeOnDiskBytes"], 0)

            with patch("backend.local_models._delete_repo_from_cache", side_effect=lambda repo, _root: shutil.rmtree(repo_cache_dir(repo, Path(root)))):
                self.assertEqual(manager.delete("gemma")["status"], "ok")
            self.assertFalse(repo_dir.exists())

    def test_download_reports_progress_then_done(self):
        with tempfile.TemporaryDirectory() as root:
            calls = []

            def fake_snapshot_download(repo, allow_patterns=None, cache_dir=None):
                calls.append((repo, allow_patterns, cache_dir))
                write_snapshot(root, repo, {"config.json": "{}", "model.safetensors": b"x" * 998})
                return str(repo_cache_dir(repo, Path(root)) / "snapshots" / "abc123")

            manager = LocalModelManager(
                cache_dir=Path(root),
                snapshot_download=fake_snapshot_download,
                size_lookup=lambda _repo: 1000,
            )
            started = manager.start_download("parakeet-v3")
            self.assertEqual(started["status"], "ok")
            self.assertEqual(started["download"]["status"], "downloading")
            self.assertTrue(wait_for(lambda: manager.download_state("parakeet-v3")["status"] == "done"))
            state = manager.download_state("parakeet-v3")
            listed = {entry["id"]: entry for entry in manager.list_models()}

        self.assertEqual(calls[0][0], PARAKEET)
        self.assertIn("*.safetensors", calls[0][1])
        self.assertIn("*.jinja", calls[0][1])
        self.assertEqual(state["downloadedBytes"], 1000)
        self.assertEqual(state["totalBytes"], 1000)
        # A finished download shows as downloaded, without a stale progress entry.
        self.assertTrue(listed["parakeet-v3"]["downloaded"])
        self.assertIsNone(listed["parakeet-v3"]["download"])

    def test_failed_download_reports_a_readable_error(self):
        with tempfile.TemporaryDirectory() as root:
            def offline(*_args, **_kwargs):
                raise ConnectionError("Failed to resolve huggingface.co")

            manager = LocalModelManager(cache_dir=Path(root), snapshot_download=offline, size_lookup=lambda _repo: None)
            manager.start_download("qwen35")
            self.assertTrue(wait_for(lambda: manager.download_state("qwen35")["status"] == "error"))
            error = manager.download_state("qwen35")["error"]
        self.assertIn("internet connection", error)

    def test_unknown_model_is_rejected(self):
        manager = LocalModelManager(cache_dir=Path(tempfile.gettempdir()))
        self.assertEqual(manager.start_download("../../etc")["status"], "error")
        self.assertEqual(manager.delete("not-a-model")["status"], "error")

    def test_delete_removes_the_repo_and_reports_freed_space(self):
        with tempfile.TemporaryDirectory() as root:
            repo_dir = write_snapshot(root, PARAKEET, {"config.json": "{}", "model.safetensors": b"x" * 98})
            manager = LocalModelManager(cache_dir=Path(root))
            result = manager.delete("parakeet-v3", active_paths=[WHISPER])
            self.assertFalse(repo_dir.exists())
        self.assertEqual(result, {"status": "ok", "freedBytes": 100})

    def test_delete_refuses_the_model_in_use(self):
        with tempfile.TemporaryDirectory() as root:
            repo_dir = write_snapshot(root, WHISPER, {"config.json": "{}", "model.safetensors": b"x"})
            manager = LocalModelManager(cache_dir=Path(root))
            result = manager.delete("whisper-turbo", active_paths=[WHISPER])
            self.assertTrue(repo_dir.exists())
        self.assertEqual(result["status"], "error")
        self.assertIn("in use", result["message"])

    def test_delete_leaves_other_models_alone(self):
        with tempfile.TemporaryDirectory() as root:
            keep = write_snapshot(root, WHISPER, {"config.json": "{}", "model.safetensors": b"x"}, commit="1" * 40)
            write_snapshot(root, PARAKEET, {"config.json": "{}", "model.safetensors": b"y"}, commit="2" * 40)
            LocalModelManager(cache_dir=Path(root)).delete("parakeet-v3")
            self.assertTrue(keep.exists())


class SharedBlobStoreTests(unittest.TestCase):
    """huggingface_hub 2.x: finished Xet files live in hub/blobs/<xx>/<sha> behind per-repo symlinks."""

    def _shared_layout(self, root, repo, sha="ab" + "c" * 62, size=300):
        shared = Path(root) / "blobs" / sha[:2]
        shared.mkdir(parents=True, exist_ok=True)
        target = shared / sha
        target.write_bytes(b"w" * size)
        repo_dir = write_snapshot(root, repo, {"config.json": "{}"})
        link = repo_dir / "blobs" / sha
        link.symlink_to(Path("..") / ".." / "blobs" / sha[:2] / sha)
        (repo_dir / "snapshots" / "abc123" / "model.safetensors").symlink_to(link)
        return target

    def test_size_counts_files_in_the_shared_store(self):
        with tempfile.TemporaryDirectory() as root:
            self._shared_layout(root, PARAKEET, size=300)
            state = inspect_repo(PARAKEET, Path(root))
        self.assertTrue(state["downloaded"])
        self.assertEqual(state["sizeOnDiskBytes"], 302)

    def test_delete_frees_the_shared_blob_and_the_repo(self):
        with tempfile.TemporaryDirectory() as root:
            target = self._shared_layout(root, PARAKEET, size=300)
            manager = LocalModelManager(cache_dir=Path(root))
            removed = []

            def fake_delete(repo, cache_root):
                # Stand-in for huggingface_hub's sweep: unreferenced shared blobs go too.
                removed.append(repo)
                target.unlink()
                import shutil
                shutil.rmtree(repo_cache_dir(repo, cache_root))

            with patch("backend.local_models._delete_repo_from_cache", side_effect=fake_delete):
                result = manager.delete("parakeet-v3")
            self.assertEqual(removed, [PARAKEET])
            self.assertFalse(target.exists())
        self.assertEqual(result, {"status": "ok", "freedBytes": 302})



class StoppableFetch:
    """Writes a partial file, then "downloads" until it is stopped."""

    def __init__(self, cache_root, repo):
        self.stopped = threading.Event()
        blobs = repo_cache_dir(repo, Path(cache_root)) / "blobs"
        blobs.mkdir(parents=True, exist_ok=True)
        (blobs / "weights.incomplete").write_bytes(b"x" * 400)

    def running(self):
        return not self.stopped.is_set()

    def stop(self):
        self.stopped.set()

    def error(self):
        return None


class CancelDownloadTests(unittest.TestCase):
    def test_cancel_stops_the_download_and_deletes_its_files(self):
        with tempfile.TemporaryDirectory() as root:
            fetches = []

            def start_fetch(repo):
                fetches.append(StoppableFetch(root, repo))
                return fetches[-1]

            manager = LocalModelManager(cache_dir=Path(root), size_lookup=lambda _repo: 1000, start_fetch=start_fetch)
            manager.start_download("qwen35")
            self.assertTrue(wait_for(lambda: manager.download_state("qwen35")["downloadedBytes"] == 400))

            result = manager.cancel_download("qwen35")

            self.assertEqual(result, {"status": "ok", "cancelled": True, "freedBytes": 400})
            self.assertTrue(fetches[0].stopped.is_set())
            self.assertFalse(repo_cache_dir(QWEN35, Path(root)).exists())
            self.assertIsNone(manager.download_state("qwen35"))
            listed = {entry["id"]: entry for entry in manager.list_models()}
            self.assertFalse(listed["qwen35"]["downloaded"])
            self.assertIsNone(listed["qwen35"]["download"])
            # It can be downloaded again afterwards.
            self.assertEqual(manager.start_download("qwen35")["status"], "ok")
            manager.cancel_download("qwen35")

    def test_cancel_without_a_download_changes_nothing(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, WHISPER, {"config.json": "{}", "model.safetensors": b"x"})
            manager = LocalModelManager(cache_dir=Path(root))
            self.assertEqual(manager.cancel_download("whisper-turbo"), {"status": "ok", "cancelled": False})
            self.assertTrue(inspect_repo(WHISPER, Path(root))["downloaded"])
            self.assertEqual(manager.cancel_download("nope")["status"], "error")


class ProcessFetchTests(unittest.TestCase):
    def test_stop_ends_the_download_process(self):
        fetch = ProcessFetch("any/repo", command=[sys.executable, "-c", "import time; time.sleep(60)"])
        self.assertTrue(fetch.running())
        started = time.monotonic()
        fetch.stop()
        self.assertFalse(fetch.running())
        self.assertLess(time.monotonic() - started, 5)
        self.assertFalse(os.path.exists(fetch._result_path))

    def test_a_failed_download_reports_the_worker_error(self):
        with tempfile.TemporaryDirectory() as root:
            # Offline with an empty cache: the real worker fails at once, without the network.
            with patch.dict(os.environ, {"HF_HUB_OFFLINE": "1"}):
                fetch = ProcessFetch(QWEN35, cache_dir=Path(root))
            self.assertTrue(wait_for(lambda: not fetch.running(), timeout=60))
            error = fetch.error()
        self.assertIsNotNone(error)
        self.assertTrue(str(error))

    def test_worker_command_runs_this_python_in_dev_and_the_binary_when_packaged(self):
        dev = download_worker_command(QWEN35, "/tmp/r.json", Path("/cache"))
        self.assertEqual(dev[:3], [sys.executable, "-m", "backend.model_download_worker"])
        self.assertIn(f"--download-model={QWEN35}", dev)
        self.assertIn("--cache-dir=/cache", dev)
        with patch.object(sys, "frozen", True, create=True):
            packaged = download_worker_command(QWEN35, "/tmp/r.json")
        self.assertEqual(packaged[0], sys.executable)
        self.assertEqual(packaged[1], f"--download-model={QWEN35}")


class DownloadWorkerTests(unittest.TestCase):
    def test_worker_downloads_with_the_model_file_patterns(self):
        calls = []
        code = model_download_worker.main(
            [f"--download-model={PARAKEET}", "--cache-dir=/cache"],
            snapshot_download=lambda repo, **kwargs: calls.append((repo, kwargs)),
        )
        self.assertEqual(code, 0)
        self.assertEqual(calls[0][0], PARAKEET)
        self.assertEqual(calls[0][1]["cache_dir"], "/cache")
        self.assertIn("*.safetensors", calls[0][1]["allow_patterns"])

    def test_worker_writes_the_error_for_the_backend(self):
        with tempfile.TemporaryDirectory() as root:
            result = Path(root) / "result.json"

            def full_disk(*_args, **_kwargs):
                raise OSError(28, "No space left on device")

            code = model_download_worker.main([f"--download-model={PARAKEET}", f"--result={result}"], snapshot_download=full_disk)
            details = json.loads(result.read_text())
        self.assertEqual(code, 1)
        self.assertEqual(details["errno"], 28)
        self.assertIn("No space", details["message"])

class LocalModelEndpointTests(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient
        self._token = backend_main._BACKEND_AUTH_TOKEN
        self._stt_path = backend_main._local_stt_model_path
        self._transcriber = backend_main.transcriber
        self._manager = backend_main._local_model_manager
        backend_main._BACKEND_AUTH_TOKEN = "e" * 64
        self.headers = {"X-Escribolt-Token": "e" * 64}
        self.cache_root = tempfile.mkdtemp()
        backend_main._local_model_manager = LocalModelManager(cache_dir=Path(self.cache_root))
        self.client = TestClient(backend_main.app)

    def tearDown(self):
        backend_main._BACKEND_AUTH_TOKEN = self._token
        backend_main._local_stt_model_path = self._stt_path
        backend_main.transcriber = self._transcriber
        backend_main._local_model_manager = self._manager

    def test_set_stt_model_switches_and_releases_the_old_transcriber(self):
        released = []

        class OldTranscriber:
            def release_resources(self):
                released.append(True)
                return True

        backend_main._local_stt_model_path = WHISPER
        backend_main.transcriber = OldTranscriber()
        response = self.client.post("/set_stt_model", json={"model_path": PARAKEET}, headers=self.headers).json()

        self.assertEqual(response, {"status": "ok", "model": PARAKEET, "changed": True})
        self.assertEqual(released, [True])
        self.assertIsNone(backend_main.transcriber)
        self.assertEqual(backend_main.get_local_stt_model_path(), PARAKEET)
        self.assertEqual(backend_main.get_local_stt_runtime_status()["model"], PARAKEET)

    def test_set_stt_model_to_the_same_model_keeps_it_loaded(self):
        sentinel = object()
        backend_main._local_stt_model_path = WHISPER
        backend_main.transcriber = sentinel
        response = self.client.post("/set_stt_model", json={"model_path": WHISPER}, headers=self.headers).json()
        self.assertFalse(response["changed"])
        self.assertIs(backend_main.transcriber, sentinel)

    def test_list_endpoint_reports_the_active_speech_model(self):
        backend_main._local_stt_model_path = PARAKEET
        response = self.client.get("/runtime/local-models", headers=self.headers).json()
        models = {entry["id"]: entry for entry in response["models"]}
        self.assertEqual(response["activeStt"], PARAKEET)
        self.assertTrue(models["parakeet-v3"]["active"])
        self.assertFalse(models["whisper-turbo"]["active"])

    def test_delete_endpoint_refuses_the_active_speech_model(self):
        write_snapshot(self.cache_root, WHISPER, {"config.json": "{}", "model.safetensors": b"x"})
        backend_main._local_stt_model_path = WHISPER
        response = self.client.post("/runtime/local-models/delete", json={"id": "whisper-turbo"}, headers=self.headers).json()
        self.assertEqual(response["status"], "error")
        self.assertTrue(os.path.isdir(repo_cache_dir(WHISPER, Path(self.cache_root))))

    def test_cancel_endpoint_reports_nothing_to_stop(self):
        response = self.client.post("/runtime/local-models/cancel", json={"id": "qwen35"}, headers=self.headers).json()
        self.assertEqual(response, {"status": "ok", "cancelled": False})

    def test_endpoints_require_the_backend_token(self):
        response = self.client.post("/runtime/local-models/delete", json={"id": "whisper-turbo"})
        self.assertEqual(response.status_code, 401)


if __name__ == "__main__":
    unittest.main()
