"""On-device models Escribolt can download, list and remove.

The ids match the ones the Electron app stores in settings (`model` for the
local AI model, `localSttModel` for the speech model). Labels, sizes and the
trade-offs shown to the user live in src/main/ai/localModelCatalog.js; this
module only knows which Hugging Face repos may be touched and how to fetch,
measure and delete them in the Hugging Face cache.
"""

import atexit
import fnmatch
import importlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Callable, Optional

LOCAL_MODELS = {
    "whisper-turbo": {"kind": "stt", "repo": "mlx-community/whisper-large-v3-turbo-4bit"},
    "parakeet-v3": {"kind": "stt", "repo": "mlx-community/parakeet-tdt-0.6b-v3"},
    "qwen35": {"kind": "llm", "repo": "mlx-community/Qwen3.5-4B-MLX-4bit"},
    "qwen": {"kind": "llm", "repo": "mlx-community/Qwen2.5-7B-Instruct-4bit"},
}

# Models no longer offered. Listed only while still on disk, so they can be removed;
# never downloaded again.
RETIRED_LOCAL_MODELS = {
    "gemma": {"kind": "llm", "repo": "mlx-community/gemma-3-12b-it-qat-4bit"},
}

# Every file mlx_audio's and mlx_lm's loaders fetch, so a download from Settings
# leaves nothing for the loader to fetch on first use.
DOWNLOAD_PATTERNS = (
    "*.json",
    "*.safetensors",
    "*.py",
    "*.model",
    "*.tiktoken",
    "*.txt",
    "*.jsonl",
    "*.yaml",
    "*.jinja",
)
PROGRESS_INTERVAL_SECONDS = 0.5
# How long a stopped download process gets to exit before it is killed.
STOP_GRACE_SECONDS = 5.0


def model_entry(model_id, include_retired=False):
    model_id = str(model_id or "")
    entry = LOCAL_MODELS.get(model_id) or (RETIRED_LOCAL_MODELS.get(model_id) if include_retired else None)
    return dict(entry, id=model_id) if entry else None


def model_id_for_repo(repo):
    for model_id, entry in LOCAL_MODELS.items():
        if entry["repo"] == repo:
            return model_id
    return None


def hub_cache_dir() -> Path:
    # huggingface_hub 1.x+ no longer exposes `constants` as a package attribute.
    constants = importlib.import_module("huggingface_hub.constants")
    return Path(constants.HF_HUB_CACHE)


def repo_cache_dir(repo, cache_dir: Optional[Path] = None) -> Path:
    root = cache_dir if cache_dir is not None else hub_cache_dir()
    return Path(root) / ("models--" + str(repo).replace("/", "--"))


def _snapshot_dir(repo_dir: Path) -> Optional[Path]:
    ref = repo_dir / "refs" / "main"
    snapshots = repo_dir / "snapshots"
    try:
        if ref.is_file():
            candidate = snapshots / ref.read_text().strip()
            if candidate.is_dir():
                return candidate
        if snapshots.is_dir():
            dirs = sorted((p for p in snapshots.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime)
            return dirs[-1] if dirs else None
    except OSError:
        return None
    return None


def _has_weights(snapshot: Path) -> bool:
    if not (snapshot / "config.json").exists():
        return False
    index_path = snapshot / "model.safetensors.index.json"
    if index_path.exists():
        try:
            import json

            shards = set(json.loads(index_path.read_text()).get("weight_map", {}).values())
        except (OSError, ValueError):
            return False
        return bool(shards) and all((snapshot / shard).exists() for shard in shards)
    return any((snapshot / name).exists() for name in ("model.safetensors", "weights.safetensors", "weights.npz"))


def directory_size_bytes(directory: Optional[Path]) -> int:
    """Bytes of a repo's blobs, partial downloads included.

    huggingface_hub 2.x keeps finished Xet files in a cache-wide shared store
    (hub/blobs/<xx>/<sha256>) and leaves a symlink in the repo's blobs/, so a
    symlink counts as the size of the file it points to.
    """
    if directory is None or not directory.exists():
        return 0
    total = 0
    for entry in directory.iterdir():
        try:
            if entry.is_file():  # follows symlinks into the shared store
                total += entry.stat().st_size
        except OSError:
            continue
    return total


def _delete_repo_from_cache(repo, cache_root: Path) -> None:
    """Remove a model the way huggingface_hub does, so blobs in the shared store
    that no other model uses are deleted too; then clear what is left (partial files)."""
    try:
        hub = importlib.import_module("huggingface_hub")
        info = hub.scan_cache_dir(cache_root)
        hashes = [
            revision.commit_hash
            for cached in info.repos
            if cached.repo_id == repo and cached.repo_type == "model"
            for revision in cached.revisions
        ]
        if hashes:
            info.delete_revisions(*hashes).execute()
    except Exception as error:
        print(f"[local_models] cache scan delete failed for {repo}: {type(error).__name__}: {error}")
    repo_dir = repo_cache_dir(repo, cache_root)
    if repo_dir.exists():
        shutil.rmtree(repo_dir)


def inspect_repo(repo, cache_dir: Optional[Path] = None) -> dict:
    """Whether a repo is fully downloaded, and how much disk it uses (partial files included)."""
    repo_dir = repo_cache_dir(repo, cache_dir)
    snapshot = _snapshot_dir(repo_dir) if repo_dir.is_dir() else None
    return {
        "downloaded": bool(snapshot and _has_weights(snapshot)),
        "sizeOnDiskBytes": directory_size_bytes(repo_dir / "blobs"),
    }


def remote_download_bytes(repo) -> Optional[int]:
    """Size of the files a download fetches, or None when the Hub can't be reached."""
    try:
        hub = importlib.import_module("huggingface_hub")
        info = hub.HfApi().model_info(repo, files_metadata=True)
    except Exception as error:
        print(f"[local_models] size lookup failed for {repo}: {type(error).__name__}: {error}")
        return None
    total = 0
    for sibling in getattr(info, "siblings", None) or []:
        name = getattr(sibling, "rfilename", "") or ""
        size = getattr(sibling, "size", None)
        if isinstance(size, int) and any(fnmatch.fnmatch(name, pattern) for pattern in DOWNLOAD_PATTERNS):
            total += size
    return total or None


def download_worker_command(repo, result_path, cache_dir: Optional[Path] = None) -> list:
    """The command that downloads one model in its own process (see model_download_worker)."""
    args = [f"--download-model={repo}", f"--result={result_path}", f"--parent-pid={os.getpid()}"]
    if cache_dir is not None:
        args.append(f"--cache-dir={cache_dir}")
    if getattr(sys, "frozen", False):
        return [sys.executable, *args]  # the packaged backend binary; start_backend.py hands off
    return [sys.executable, "-m", "backend.model_download_worker", *args]


class ProcessFetch:
    """A download in its own process, so stopping it really stops it."""

    def __init__(self, repo, cache_dir: Optional[Path] = None, command: Optional[list] = None):
        handle, self._result_path = tempfile.mkstemp(prefix="escribolt-download-", suffix=".json")
        os.close(handle)
        env = dict(os.environ, HF_HUB_DISABLE_PROGRESS_BARS="1")
        self._process = subprocess.Popen(
            command or download_worker_command(repo, self._result_path, cache_dir),
            cwd=str(Path(__file__).resolve().parent.parent),
            env=env,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
        )

    def running(self) -> bool:
        return self._process.poll() is None

    def stop(self) -> None:
        if self.running():
            self._process.terminate()
            try:
                self._process.wait(STOP_GRACE_SECONDS)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait()
        self._cleanup()

    def error(self) -> Optional[BaseException]:
        """The failure, once the process has exited; None when it succeeded."""
        code = self._process.poll()
        if code in (None, 0):
            self._cleanup()
            return None
        details = {}
        try:
            with open(self._result_path, encoding="utf-8") as handle:
                details = json.load(handle) or {}
        except (OSError, ValueError):
            pass
        self._cleanup()
        message = details.get("message") or f"the download process exited with code {code}"
        errno = details.get("errno")
        return OSError(errno, message) if isinstance(errno, int) else RuntimeError(message)

    def _cleanup(self):
        try:
            os.unlink(self._result_path)
        except OSError:
            pass


class ThreadFetch:
    """A download function run in a thread. Used by tests: it cannot be interrupted."""

    def __init__(self, download_fn, repo, kwargs):
        self._error = None

        def run():
            try:
                download_fn(repo, **kwargs)
            except BaseException as error:
                self._error = error

        self._thread = threading.Thread(target=run, name=f"escribolt-model-fetch-{repo}", daemon=True)
        self._thread.start()

    def running(self) -> bool:
        return self._thread.is_alive()

    def stop(self) -> None:
        return None

    def error(self) -> Optional[BaseException]:
        return self._error


class LocalModelManager:
    """Downloads run one per model, each in its own process; the UI polls list_models()."""

    def __init__(self, cache_dir: Optional[Path] = None, snapshot_download: Optional[Callable] = None,
                 size_lookup: Callable = remote_download_bytes, start_fetch: Optional[Callable] = None):
        self._cache_dir = cache_dir
        self._snapshot_download = snapshot_download
        self._size_lookup = size_lookup
        self._start_fetch = start_fetch
        self._lock = threading.Lock()
        self._jobs = {}
        self._fetches = {}
        self._workers = {}
        atexit.register(self.stop_all)

    def _cache_root(self) -> Path:
        return self._cache_dir if self._cache_dir is not None else hub_cache_dir()

    def _begin_fetch(self, repo):
        if self._start_fetch is not None:
            return self._start_fetch(repo)
        if self._snapshot_download is not None:
            kwargs = {"allow_patterns": list(DOWNLOAD_PATTERNS)}
            if self._cache_dir is not None:
                kwargs["cache_dir"] = str(self._cache_dir)
            return ThreadFetch(self._snapshot_download, repo, kwargs)
        return ProcessFetch(repo, self._cache_dir)

    def stop_all(self):
        """Stop every download when the backend exits, so none carries on alone."""
        with self._lock:
            fetches = list(self._fetches.values())
        for fetch in fetches:
            try:
                fetch.stop()
            except Exception:
                pass

    def download_state(self, model_id) -> Optional[dict]:
        with self._lock:
            job = self._jobs.get(model_id)
            return dict(job) if job else None

    def list_models(self, active_paths=()) -> list:
        active = set(active_paths or ())
        root = self._cache_root()
        models = []
        for model_id, entry in LOCAL_MODELS.items():
            state = inspect_repo(entry["repo"], root)
            job = self.download_state(model_id)
            if job and job.get("status") == "done" and state["downloaded"]:
                job = None
            models.append({
                "id": model_id,
                "kind": entry["kind"],
                "repo": entry["repo"],
                "downloaded": state["downloaded"],
                "sizeOnDiskBytes": state["sizeOnDiskBytes"],
                "active": entry["repo"] in active,
                "download": job,
            })
        for model_id, entry in RETIRED_LOCAL_MODELS.items():
            state = inspect_repo(entry["repo"], root)
            if state["sizeOnDiskBytes"] <= 0:
                continue
            models.append({
                "id": model_id,
                "kind": entry["kind"],
                "repo": entry["repo"],
                "downloaded": state["downloaded"],
                "sizeOnDiskBytes": state["sizeOnDiskBytes"],
                "active": entry["repo"] in active,
                "download": None,
                "retired": True,
            })
        return models

    def start_download(self, model_id) -> dict:
        entry = model_entry(model_id)
        if entry is None:
            return {"status": "error", "message": f"Unknown model: {model_id}"}
        with self._lock:
            job = self._jobs.get(model_id)
            if job and job.get("status") == "downloading":
                return {"status": "ok", "download": dict(job)}
            if job and job.get("status") == "cancelling":
                return {"status": "error", "message": "Still stopping the last download. Try again in a moment."}
            job = {
                "status": "downloading",
                "downloadedBytes": 0,
                "totalBytes": None,
                "error": None,
                "startedAt": time.time(),
            }
            self._jobs[model_id] = job
        worker = threading.Thread(
            target=self._run_download, args=(model_id, entry["repo"]),
            name=f"escribolt-model-download-{model_id}", daemon=True,
        )
        with self._lock:
            self._workers[model_id] = worker
        worker.start()
        return {"status": "ok", "download": dict(job)}

    def _update_job(self, model_id, **updates):
        with self._lock:
            job = self._jobs.get(model_id)
            if job is not None:
                job.update(updates)

    def _run_download(self, model_id, repo):
        blobs_dir = repo_cache_dir(repo, self._cache_root()) / "blobs"
        baseline = directory_size_bytes(blobs_dir)
        total = self._size_lookup(repo)
        self._update_job(model_id, totalBytes=total)
        try:
            fetch = self._begin_fetch(repo)
        except Exception as error:
            print(f"[local_models] could not start the download of {repo}: {type(error).__name__}: {error}")
            self._update_job(model_id, status="error", error=_friendly_download_error(error))
            return
        with self._lock:
            self._fetches[model_id] = fetch
        try:
            while fetch.running():
                time.sleep(PROGRESS_INTERVAL_SECONDS)
                if self._is_cancelling(model_id):
                    return
                on_disk = directory_size_bytes(blobs_dir)
                # With a known total, files kept from an interrupted download count as done.
                downloaded = on_disk if total else max(0, on_disk - baseline)
                self._update_job(model_id, downloadedBytes=min(downloaded, total) if total else downloaded)
        finally:
            with self._lock:
                self._fetches.pop(model_id, None)
        if self._is_cancelling(model_id):
            return

        error = fetch.error()
        if error is not None:
            print(f"[local_models] download failed for {repo}: {type(error).__name__}: {error}")
            self._update_job(model_id, status="error", error=_friendly_download_error(error))
            return
        final = directory_size_bytes(blobs_dir)
        self._update_job(model_id, status="done", downloadedBytes=total or final, totalBytes=total or final)

    def _is_cancelling(self, model_id) -> bool:
        with self._lock:
            job = self._jobs.get(model_id)
            return bool(job and job.get("status") == "cancelling")

    def cancel_download(self, model_id, active_paths=()) -> dict:
        """Stop a download and delete what it left on disk."""
        entry = model_entry(model_id)
        if entry is None:
            return {"status": "error", "message": f"Unknown model: {model_id}"}
        with self._lock:
            job = self._jobs.get(model_id)
            if not job or job.get("status") not in ("downloading", "cancelling"):
                return {"status": "ok", "cancelled": False}
            job["status"] = "cancelling"
            fetch = self._fetches.get(model_id)
            worker = self._workers.get(model_id)
        if fetch is not None:
            fetch.stop()
        if worker is not None:
            worker.join(STOP_GRACE_SECONDS + PROGRESS_INTERVAL_SECONDS * 4)
        freed = 0
        if entry["repo"] not in set(active_paths or ()):
            freed = directory_size_bytes(repo_cache_dir(entry["repo"], self._cache_root()) / "blobs")
            _delete_repo_from_cache(entry["repo"], self._cache_root())
        with self._lock:
            self._jobs.pop(model_id, None)
            self._workers.pop(model_id, None)
        return {"status": "ok", "cancelled": True, "freedBytes": freed}

    def delete(self, model_id, active_paths=()) -> dict:
        entry = model_entry(model_id, include_retired=True)
        if entry is None:
            return {"status": "error", "message": f"Unknown model: {model_id}"}
        if entry["repo"] in set(active_paths or ()):
            return {"status": "error", "message": "This model is in use. Choose another model before removing it."}
        job = self.download_state(model_id)
        if job and job.get("status") == "downloading":
            return {"status": "error", "message": "This model is still downloading. Wait for it to finish, then remove it."}
        repo_dir = repo_cache_dir(entry["repo"], self._cache_root())
        freed = directory_size_bytes(repo_dir / "blobs")
        _delete_repo_from_cache(entry["repo"], self._cache_root())
        with self._lock:
            self._jobs.pop(model_id, None)
        return {"status": "ok", "freedBytes": freed}


def _friendly_download_error(error) -> str:
    detail = str(error).strip() or type(error).__name__
    lowered = detail.lower()
    if "no space" in lowered or isinstance(error, OSError) and getattr(error, "errno", None) == 28:
        return "Not enough disk space to download this model."
    if any(token in lowered for token in ("connection", "timed out", "offline", "resolve", "network")):
        return "Could not reach Hugging Face. Check your internet connection and try again."
    return f"Download failed: {detail}"
