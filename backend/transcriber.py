import contextlib
import fnmatch
import functools
import gc
import importlib
import json
import os
import re
import tempfile
import time
import wave
from pathlib import Path
from threading import Lock, Thread
from types import ModuleType
from typing import Callable, Optional


class TranscriberRuntimeError(RuntimeError):
    """Raised when the local MLX transcription runtime is unavailable."""


SSL_CERT_ENV_KEYS = ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE")
TRUTHY_ENV_VALUES = {"1", "true", "yes", "on"}
FALSY_ENV_VALUES = {"0", "false", "no", "off"}

LOCAL_STT_TARGET_RMS = 0.05
LOCAL_STT_LOW_RMS_THRESHOLD = 0.025
LOCAL_STT_MAX_GAIN = 4.0
LOCAL_STT_TARGET_PEAK = 0.95
LOCAL_STT_MIN_SIGNAL_PEAK = 0.01
LOCAL_STT_TRIM_PAD_SECONDS = 0.40
LOCAL_STT_MIN_TRIM_SECONDS = 0.05
LOCAL_STT_MIN_RAW_EDGE_SILENCE_SECONDS = 0.75
LOCAL_STT_TRIM_MIN_DURATION_SECONDS = 4.0

# Whisper sometimes gets stuck in a decoding loop and emits the same word or
# phrase hundreds of times ("bueno, bueno, bueno, ..."). A run this long is never
# real speech, so it is collapsed to a single occurrence.
# The files mlx_audio's loader downloads for a Hugging Face model. Kept in sync with
# mlx_audio.stt.utils.get_model_path so a pre-download leaves nothing for it to fetch.
MODEL_DOWNLOAD_PATTERNS = (
    "*.json",
    "*.safetensors",
    "*.py",
    "*.model",
    "*.tiktoken",
    "*.txt",
    "*.jsonl",
    "*.yaml",
)
MODEL_DOWNLOAD_PROGRESS_INTERVAL_SECONDS = 0.5
# Parakeet attends over the whole input, so long recordings are decoded in
# overlapping windows. On a 3-minute Spanish/English test, 30 s windows kept
# 465 words where 120 s windows kept 281 and one pass kept 193 (Whisper: 694).
# The speech model types the app bundles. mlx_audio works out a model's type by
# listing the folders in mlx_audio/stt/models, but the packaged app keeps that
# code in an archive: only folders that ship data files (Whisper's) exist on
# disk, so Parakeet would fail with "Model type None not supported".
BUNDLED_STT_MODEL_TYPES = ("whisper", "parakeet")
PARAKEET_CHUNK_SECONDS = 30.0
PARAKEET_OVERLAP_SECONDS = 5.0

REPETITION_MAX_PHRASE_WORDS = 8
REPETITION_MIN_REPEATS_SINGLE_WORD = 5
REPETITION_MIN_REPEATS_PHRASE = 4
_REPETITION_NORMALIZE_RE = re.compile(r"[^\w]+", re.UNICODE)


def _normalize_repetition_token(token):
    return _REPETITION_NORMALIZE_RE.sub("", token).casefold()


def collapse_repetition_loops(text):
    """Collapse runaway repeats of a word/short phrase into a single occurrence."""
    if not isinstance(text, str) or not text:
        return text
    tokens = text.split()
    if len(tokens) < REPETITION_MIN_REPEATS_SINGLE_WORD:
        return text
    keys = [_normalize_repetition_token(token) for token in tokens]
    out = []
    i = 0
    changed = False
    total = len(tokens)
    while i < total:
        collapsed = False
        for size in range(1, REPETITION_MAX_PHRASE_WORDS + 1):
            if i + size * 2 > total:
                break
            phrase = keys[i:i + size]
            if not any(phrase):
                continue
            repeats = 1
            while keys[i + repeats * size:i + (repeats + 1) * size] == phrase:
                repeats += 1
            min_repeats = REPETITION_MIN_REPEATS_SINGLE_WORD if size == 1 else REPETITION_MIN_REPEATS_PHRASE
            if repeats >= min_repeats:
                out.extend(tokens[i:i + size])
                i += repeats * size
                changed = True
                collapsed = True
                break
        if not collapsed:
            out.append(tokens[i])
            i += 1
    if not changed:
        return text
    return " ".join(out)


# Whisper always encodes 30 s windows. Plain dictation decodes without
# timestamps (much faster), but then Whisper can only advance a whole window, so
# longer audio is cut beforehand at its quietest moment instead of mid-word.
WHISPER_SAMPLE_RATE = 16000
WHISPER_WINDOW_SECONDS = 30.0
SILENCE_SPLIT_MIN_CHUNK_SECONDS = 10.0
SILENCE_SPLIT_FRAME_SECONDS = 0.03
SILENCE_SPLIT_SMOOTH_SECONDS = 0.3
SILENCE_SPLIT_TIE_RATIO = 1.15
# mlx_audio Whisper generate() defaults, repeated where Escribolt decodes a window itself.
WHISPER_FALLBACK_TEMPERATURES = (0.0, 0.2, 0.4, 0.6, 0.8, 1.0)
WHISPER_SHORT_FALLBACK_TEMPERATURES = (0.0, 0.5, 1.0)  # windows under 2 s
WHISPER_COMPRESSION_RATIO_THRESHOLD = 2.4
WHISPER_LOGPROB_THRESHOLD = -1.0
WHISPER_NO_SPEECH_THRESHOLD = 0.6


def find_silence_split_points(
    audio,
    sample_rate=WHISPER_SAMPLE_RATE,
    max_chunk_seconds=WHISPER_WINDOW_SECONDS,
    min_chunk_seconds=SILENCE_SPLIT_MIN_CHUNK_SECONDS,
):
    """Sample offsets that cut `audio` into chunks no longer than max_chunk_seconds.

    Each cut is at the quietest moment (smoothed RMS) between min_chunk_seconds and
    max_chunk_seconds after the previous cut. Among moments nearly as quiet as the
    quietest, the latest wins, so chunks stay long and there are fewer of them.
    """
    import numpy as np

    total = int(len(audio))
    max_len = int(max_chunk_seconds * sample_rate)
    if total <= max_len:
        return []

    frame = max(1, int(SILENCE_SPLIT_FRAME_SECONDS * sample_rate))
    n_frames = total // frame
    frames = np.asarray(audio[: n_frames * frame], dtype=np.float32).reshape(n_frames, frame)
    energy = np.sqrt(np.mean(np.square(frames), axis=1))
    width = max(1, int(round(SILENCE_SPLIT_SMOOTH_SECONDS / SILENCE_SPLIT_FRAME_SECONDS)))
    smooth = np.convolve(energy, np.ones(width) / width, mode="same")

    cuts = []
    pos = 0
    while total - pos > max_len:
        lo = (pos + int(min_chunk_seconds * sample_rate)) // frame
        hi = (pos + max_len) // frame
        window = smooth[lo:hi]
        if window.size == 0:
            cut = pos + max_len
        else:
            quiet = np.nonzero(window <= window.min() * SILENCE_SPLIT_TIE_RATIO + 1e-7)[0]
            cut = min((lo + int(quiet[-1])) * frame + frame // 2, pos + max_len)
        cuts.append(cut)
        pos = cut
    return cuts


class Transcriber:
    engine = "mlx-audio-plus"

    def __init__(self, model_path="mlx-community/whisper-large-v3-turbo-4bit"):
        self.model_path = model_path
        self._mlx_audio_stt_utils: Optional[ModuleType] = None
        self._model = None
        self._loaded_model_path: Optional[str] = None
        self._runtime_failure: Optional[str] = None
        self._model_ready = False
        self._warmup_ran = False
        self._lock = Lock()

    def _emit_status(self, on_status: Optional[Callable[..., None]], stage: str, message: str, progress: Optional[dict] = None):
        if progress is None:
            print(f"[transcriber] {stage}: {message}")
        if callable(on_status):
            if progress is None:
                on_status(stage, message)
            else:
                on_status(stage, message, progress)

    def _configure_ssl_certificates(self):
        try:
            import certifi
            cert_path = certifi.where()
        except Exception:
            return None

        if not cert_path or not os.path.exists(cert_path):
            return None

        for env_key in SSL_CERT_ENV_KEYS:
            current_path = os.environ.get(env_key)
            if not current_path or not os.path.exists(current_path):
                os.environ[env_key] = cert_path
        return cert_path

    def _env_flag_enabled(self, name):
        return os.environ.get(name, "").strip().lower() in TRUTHY_ENV_VALUES

    def _env_flag_disabled(self, name):
        return os.environ.get(name, "").strip().lower() in FALSY_ENV_VALUES

    def _configure_huggingface_downloads(self):
        self._configure_ssl_certificates()
        if os.environ.get("HF_HUB_ENABLE_HF_TRANSFER") is not None:
            return
        if not self._env_flag_enabled("ESCRIBOLT_ENABLE_HF_TRANSFER"):
            return
        try:
            if importlib.util.find_spec("hf_transfer") is not None:
                os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
        except Exception:
            pass

    def _find_cached_model_weights_file(self):
        try:
            hub = importlib.import_module("huggingface_hub")
            try_to_load_from_cache = getattr(hub, "try_to_load_from_cache", None)
            if not callable(try_to_load_from_cache):
                return None
            for filename in ("model.safetensors", "weights.safetensors", "weights.npz"):
                cached_path = try_to_load_from_cache(self.model_path, filename)
                if isinstance(cached_path, str) and os.path.exists(cached_path):
                    return cached_path
        except Exception:
            return None
        return None

    def _resolve_model_load_path(self):
        if os.path.exists(self.model_path):
            return self.model_path, True

        cached_weights_file = self._find_cached_model_weights_file()
        if cached_weights_file:
            return Path(cached_weights_file).parent, True

        return self.model_path, False

    def _has_cached_model_weights(self):
        if os.path.exists(self.model_path):
            return True
        return self._find_cached_model_weights_file() is not None

    def _is_whisper_model(self):
        return "whisper" in str(self.model_path or "").lower()

    def _is_parakeet_model(self):
        return "parakeet" in str(self.model_path or "").lower()

    def _use_direct_cached_whisper_loader(self):
        return os.environ.get("ESCRIBOLT_USE_DIRECT_WHISPER_CACHE", "0") == "1"

    def _install_whisper_timing(self):
        """Use Escribolt's numpy copy of mlx_audio's Whisper word-timing module.

        Upstream's version needs numba (+ llvmlite) and scipy, ~150 MB that the
        packaged backend no longer ships. Word timestamps are used for You/Them
        labels on local meeting transcripts, so the module must stay working.
        Set ESCRIBOLT_UPSTREAM_WHISPER_TIMING=1 to use the upstream module
        (only works where numba and scipy are installed, e.g. the dev venv).
        """
        if os.environ.get("ESCRIBOLT_UPSTREAM_WHISPER_TIMING", "0") == "1":
            return
        import sys

        if "mlx_audio.stt.models.whisper.timing" in sys.modules:
            return
        try:
            from . import whisper_timing
        except ImportError:
            import whisper_timing  # backend/ on sys.path instead of the package
        whisper_timing.install_whisper_timing()

    @staticmethod
    def _install_tokenizer_cache():
        """Cache mlx_audio's Whisper tiktoken encoding between calls.

        Upstream rebuilds it from the ~50k-line vocab file twice per generate()
        call, about 0.25 s per dictation on an M4. The encoding is immutable.
        """
        try:
            tokenizer_module = importlib.import_module("mlx_audio.stt.models.whisper.tokenizer")
        except Exception as error:
            print(f"[transcriber] tokenizer cache skipped: {error}")
            return
        original = getattr(tokenizer_module, "get_encoding", None)
        if not callable(original) or getattr(original, "_escribolt_cached", False):
            return
        cached = functools.lru_cache(maxsize=4)(original)
        cached._escribolt_cached = True
        tokenizer_module.get_encoding = cached

    @staticmethod
    def _install_bundled_model_types(stt_utils):
        """Let mlx_audio find every bundled model type, even with no folder on disk."""
        original = getattr(stt_utils, "get_available_models", None)
        if not callable(original) or getattr(original, "_escribolt_bundled", False):
            return

        def get_available_models():
            try:
                found = list(original())
            except Exception:
                found = []
            return found + [name for name in BUNDLED_STT_MODEL_TYPES if name not in found]

        get_available_models._escribolt_bundled = True
        stt_utils.get_available_models = get_available_models

    @staticmethod
    def _install_resample_fallback(stt_utils):
        """mlx_audio resamples non-16 kHz input with scipy, which is not bundled.

        The app always hands the backend 16 kHz audio, so this is only a
        safety net: fall back to linear interpolation when scipy is missing.
        """
        original = getattr(stt_utils, "resample_audio", None)
        if not callable(original) or getattr(original, "_escribolt_fallback", False):
            return

        def resample_audio(audio, orig_sr, target_sr):
            try:
                return original(audio, orig_sr, target_sr)
            except ImportError:
                import numpy as np

                audio = np.asarray(audio)
                if orig_sr == target_sr or audio.shape[0] == 0:
                    return audio
                length = max(1, int(round(audio.shape[0] * target_sr / float(orig_sr))))
                src = np.arange(audio.shape[0], dtype=np.float64)
                dst = np.linspace(0, audio.shape[0] - 1, length)
                if audio.ndim == 1:
                    return np.interp(dst, src, audio).astype(audio.dtype)
                return np.stack(
                    [np.interp(dst, src, audio[:, c]) for c in range(audio.shape[1])], axis=1
                ).astype(audio.dtype)

        resample_audio._escribolt_fallback = True
        stt_utils.resample_audio = resample_audio

    def _load_cached_whisper_model(self, model_path):
        timings = {}

        def mark(name, started_at):
            timings[name] = round((time.monotonic() - started_at) * 1000.0, 2)

        model_dir = Path(model_path)
        self._install_whisper_timing()
        started = time.monotonic()
        whisper_module = importlib.import_module("mlx_audio.stt.models.whisper.whisper")
        mx = importlib.import_module("mlx.core")
        nn = importlib.import_module("mlx.nn")
        mlx_utils = importlib.import_module("mlx.utils")
        mark("importsMs", started)

        started = time.monotonic()
        with open(str(model_dir / "config.json"), "r") as config_file:
            config = json.loads(config_file.read())
        config.pop("model_type", None)
        quantization = config.pop("quantization", None)
        model_args = whisper_module.ModelDimensions(**config)
        mark("configMs", started)

        weights_path = model_dir / "model.safetensors"
        if not weights_path.exists():
            weights_path = model_dir / "weights.safetensors"
        if not weights_path.exists():
            weights_path = model_dir / "weights.npz"
        if not weights_path.exists():
            raise FileNotFoundError(f"No local Whisper weights found in {model_dir}")

        started = time.monotonic()
        weights = mx.load(str(weights_path))
        mark("weightsLoadMs", started)

        started = time.monotonic()
        model = whisper_module.Model(model_args, mx.float16)
        mark("constructMs", started)

        if quantization is not None:
            started = time.monotonic()
            class_predicate = (
                lambda path, module: isinstance(module, (nn.Linear, nn.Embedding))
                and f"{path}.scales" in weights
            )
            nn.quantize(model, **quantization, class_predicate=class_predicate)
            mark("quantizeMs", started)

        started = time.monotonic()
        model.update(mlx_utils.tree_unflatten(list(weights.items())))
        model._model_path = model_dir
        mark("updateMs", started)

        started = time.monotonic()
        mx.eval(model.parameters())
        mark("evalMs", started)

        print(f"[transcriber] direct Whisper load timings: {json.dumps(timings, separators=(',', ':'))}")
        return model

    def _ensure_runtime(self, on_status: Optional[Callable[[str, str], None]] = None):
        if self._mlx_audio_stt_utils is None:
            try:
                self._configure_huggingface_downloads()
                self._emit_status(
                    on_status,
                    "importing-runtime",
                    "Importing mlx-audio-plus speech runtime.",
                )
                self._install_whisper_timing()
                self._mlx_audio_stt_utils = importlib.import_module("mlx_audio.stt.utils")
                self._install_resample_fallback(self._mlx_audio_stt_utils)
                self._install_bundled_model_types(self._mlx_audio_stt_utils)
                self._install_tokenizer_cache()
                self._runtime_failure = None
            except Exception as error:
                self._mark_runtime_failure(error)
                raise TranscriberRuntimeError(self._runtime_failure) from error

    def _ensure_model(self, on_status: Optional[Callable[[str, str], None]] = None):
        self._ensure_runtime(on_status=on_status)
        if self._model is not None and self._loaded_model_path == self.model_path:
            return self._model

        load_model = getattr(self._mlx_audio_stt_utils, "load_model", None)
        if not callable(load_model):
            raise TranscriberRuntimeError("mlx_audio.stt.utils.load_model is unavailable")
        started = time.monotonic()
        load_path, cached = self._resolve_model_load_path()
        if not cached:
            downloaded_path = self._download_model_with_progress(on_status=on_status)
            if downloaded_path is not None:
                load_path, cached = downloaded_path, True
        action = "Loading cached" if cached else "Downloading and loading"
        setup_note = (
            "This app session still needs a warm-up pass."
            if cached
            else "First setup can take several minutes."
        )
        self._emit_status(
            on_status,
            "loading-model",
            f"{action} {self.model_path}. {setup_note}",
        )
        if cached and load_path != self.model_path:
            print(f"[transcriber] resolved cached model snapshot: {load_path}")
        if cached and isinstance(load_path, Path) and self._is_whisper_model() and self._use_direct_cached_whisper_loader():
            self._model = self._load_cached_whisper_model(load_path)
        else:
            self._model = load_model(load_path)
        self._loaded_model_path = self.model_path
        duration_ms = round((time.monotonic() - started) * 1000.0, 2)
        self._emit_status(
            on_status,
            "model-loaded",
            f"Local speech model loaded in {duration_ms} ms.",
        )
        return self._model

    def _model_download_total_bytes(self, hub):
        """Total size of the files the loader will download, or None when the Hub can't say."""
        try:
            info = hub.HfApi().model_info(self.model_path, files_metadata=True)
        except Exception as error:
            print(f"[transcriber] model size lookup failed: {type(error).__name__}: {error}")
            return None
        total = 0
        for sibling in getattr(info, "siblings", None) or []:
            name = getattr(sibling, "rfilename", "") or ""
            size = getattr(sibling, "size", None)
            if isinstance(size, int) and any(fnmatch.fnmatch(name, pattern) for pattern in MODEL_DOWNLOAD_PATTERNS):
                total += size
        return total or None

    def _model_cache_blobs_dir(self, hub):
        # huggingface_hub 1.x+ no longer exposes `constants` as a package attribute.
        try:
            constants = importlib.import_module("huggingface_hub.constants")
        except ImportError:
            constants = getattr(hub, "constants", None)
        cache_root = getattr(constants, "HF_HUB_CACHE", None)
        if not cache_root:
            return None
        repo_folder = "models--" + str(self.model_path).replace("/", "--")
        return Path(cache_root) / repo_folder / "blobs"

    @staticmethod
    def _directory_size_bytes(directory):
        if directory is None or not directory.exists():
            return 0
        total = 0
        for entry in directory.iterdir():
            try:
                if entry.is_file():
                    total += entry.stat().st_size
            except OSError:
                continue
        return total

    def _download_model_with_progress(self, on_status=None):
        """Download the model before loading it, reporting bytes as they arrive.

        Returns the local snapshot path, or None when huggingface_hub is unavailable
        (the loader then downloads the model itself, without progress).
        """
        try:
            hub = importlib.import_module("huggingface_hub")
        except ImportError:
            return None
        snapshot_download = getattr(hub, "snapshot_download", None)
        if not callable(snapshot_download):
            return None

        total_bytes = self._model_download_total_bytes(hub)
        blobs_dir = self._model_cache_blobs_dir(hub)
        baseline_bytes = self._directory_size_bytes(blobs_dir)
        outcome = {}

        def run_download():
            try:
                outcome["path"] = snapshot_download(
                    self.model_path,
                    allow_patterns=list(MODEL_DOWNLOAD_PATTERNS),
                )
            except BaseException as error:  # re-raised on the calling thread
                outcome["error"] = error

        def report(downloaded_bytes):
            if total_bytes:
                downloaded_bytes = min(downloaded_bytes, total_bytes)
            self._emit_status(
                on_status,
                "downloading-model",
                f"Downloading the speech model {self.model_path}. This happens once.",
                progress={"downloadedBytes": int(downloaded_bytes), "totalBytes": total_bytes},
            )

        self._emit_status(on_status, "downloading-model", f"Downloading the speech model {self.model_path}. This happens once.")
        report(0)
        worker = Thread(target=run_download, name="escribolt-model-download", daemon=True)
        worker.start()
        last_reported = -1
        while worker.is_alive():
            worker.join(MODEL_DOWNLOAD_PROGRESS_INTERVAL_SECONDS)
            cache_bytes = self._directory_size_bytes(blobs_dir)
            # With a known total, files kept from an interrupted download count as done;
            # without one, only what this run fetched is shown.
            downloaded = cache_bytes if total_bytes else max(0, cache_bytes - baseline_bytes)
            if downloaded != last_reported:
                report(downloaded)
                last_reported = downloaded

        if "error" in outcome:
            raise outcome["error"]
        if total_bytes:
            report(total_bytes)
        return Path(outcome["path"]) if outcome.get("path") else None

    def _mark_runtime_failure(self, error):
        self._mlx_audio_stt_utils = None
        self._model = None
        self._loaded_model_path = None
        self._model_ready = False
        self._warmup_ran = False
        self._runtime_failure = f"{type(error).__name__}: {error}"
        print(f"[transcriber] Local MLX audio runtime unavailable: {self._runtime_failure}")

    def _write_dummy_audio_file(self):
        tmp = tempfile.NamedTemporaryFile(prefix="escribolt-local-stt-warmup-", suffix=".wav", delete=False)
        tmp_path = tmp.name
        tmp.close()
        with wave.open(tmp_path, "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(16000)
            wav_file.writeframes(b"\x00\x00" * 8000)
        return tmp_path

    def _extract_text(self, result):
        if isinstance(result, dict):
            text = result.get("text")
        elif isinstance(result, str):
            text = result
        else:
            text = getattr(result, "text", "")
        return collapse_repetition_loops(text.strip()) if isinstance(text, str) else None

    @staticmethod
    def _extract_language(result):
        """The language Whisper used: the one requested, or the one it detected."""
        if isinstance(result, dict):
            language = result.get("language")
        else:
            language = getattr(result, "language", None)
        return language.strip().lower() if isinstance(language, str) and language.strip() else None

    def _preprocess_audio_for_whisper(self, audio_path, warmup=False):
        if warmup or not self._env_flag_enabled("ESCRIBOLT_PREPROCESS_LOCAL_STT_AUDIO"):
            return audio_path, None

        try:
            import numpy as np
            import soundfile as sf
        except Exception as error:
            print(f"[transcriber] audio-preprocess skipped: unavailable dependencies ({error})")
            return audio_path, None

        try:
            data, sample_rate = sf.read(audio_path, dtype="float32", always_2d=True)
        except Exception as error:
            print(f"[transcriber] audio-preprocess skipped: failed to read audio ({error})")
            return audio_path, None

        if data.size == 0 or sample_rate <= 0:
            return audio_path, None

        mono = data.mean(axis=1).astype("float32", copy=False)
        mono = np.nan_to_num(mono, nan=0.0, posinf=0.0, neginf=0.0)
        if mono.size == 0:
            return audio_path, None

        original_frames = int(mono.size)
        original_duration = original_frames / float(sample_rate)
        original_peak = float(np.max(np.abs(mono))) if mono.size else 0.0
        original_rms = float(np.sqrt(np.mean(mono * mono))) if mono.size else 0.0

        if original_peak < LOCAL_STT_MIN_SIGNAL_PEAK or original_duration < 0.2:
            return audio_path, None

        processed = mono
        trim_start = 0
        trim_end = mono.size
        frame_size = max(1, int(sample_rate * 0.03))
        hop_size = max(1, int(sample_rate * 0.01))
        if original_duration >= LOCAL_STT_TRIM_MIN_DURATION_SECONDS and mono.size >= frame_size:
            frame_rms = []
            frame_starts = []
            for start in range(0, mono.size - frame_size + 1, hop_size):
                frame = mono[start:start + frame_size]
                frame_rms.append(float(np.sqrt(np.mean(frame * frame))))
                frame_starts.append(start)

            if frame_rms:
                rms_values = np.asarray(frame_rms, dtype="float32")
                noise_floor = float(np.percentile(rms_values, 20))
                threshold = max(0.001, noise_floor * 1.8, original_peak * 0.008)
                voiced_indexes = np.flatnonzero(rms_values > threshold)
                if voiced_indexes.size > 0:
                    pad = int(sample_rate * LOCAL_STT_TRIM_PAD_SECONDS)
                    first_frame = int(frame_starts[int(voiced_indexes[0])])
                    last_frame = int(frame_starts[int(voiced_indexes[-1])] + frame_size)
                    raw_leading_silence = first_frame / float(sample_rate)
                    raw_trailing_silence = (mono.size - last_frame) / float(sample_rate)
                    trim_start = (
                        max(0, first_frame - pad)
                        if raw_leading_silence >= LOCAL_STT_MIN_RAW_EDGE_SILENCE_SECONDS
                        else 0
                    )
                    trim_end = (
                        min(mono.size, last_frame + pad)
                        if raw_trailing_silence >= LOCAL_STT_MIN_RAW_EDGE_SILENCE_SECONDS
                        else mono.size
                    )
                    trimmed_seconds = (trim_start + (mono.size - trim_end)) / float(sample_rate)
                    if trim_end > trim_start and trimmed_seconds >= LOCAL_STT_MIN_TRIM_SECONDS:
                        processed = mono[trim_start:trim_end]
                    else:
                        trim_start = 0
                        trim_end = mono.size

        processed_peak = float(np.max(np.abs(processed))) if processed.size else 0.0
        processed_rms = float(np.sqrt(np.mean(processed * processed))) if processed.size else 0.0
        gain = 1.0
        if processed_peak >= LOCAL_STT_MIN_SIGNAL_PEAK and 0 < processed_rms < LOCAL_STT_LOW_RMS_THRESHOLD:
            gain = min(
                LOCAL_STT_MAX_GAIN,
                LOCAL_STT_TARGET_RMS / processed_rms,
                LOCAL_STT_TARGET_PEAK / processed_peak,
            )
            if gain > 1.05:
                processed = np.clip(processed * gain, -1.0, 1.0)
            else:
                gain = 1.0

        changed = trim_start != 0 or trim_end != mono.size or gain > 1.0
        if not changed:
            return audio_path, None

        tmp = tempfile.NamedTemporaryFile(prefix="escribolt-local-stt-input-", suffix=".wav", delete=False)
        processed_path = tmp.name
        tmp.close()
        try:
            sf.write(processed_path, processed, sample_rate, subtype="PCM_16")
        except Exception:
            try:
                os.unlink(processed_path)
            except OSError:
                pass
            raise

        processed_peak_after = float(np.max(np.abs(processed))) if processed.size else 0.0
        processed_rms_after = float(np.sqrt(np.mean(processed * processed))) if processed.size else 0.0
        print(
            "[transcriber] audio-preprocess: "
            f"duration={original_duration:.2f}s->{processed.size / float(sample_rate):.2f}s "
            f"rms={original_rms:.5f}->{processed_rms_after:.5f} "
            f"peak={original_peak:.5f}->{processed_peak_after:.5f} "
            f"gain={gain:.2f} trim_start={trim_start / float(sample_rate):.2f}s "
            f"trim_end={(mono.size - trim_end) / float(sample_rate):.2f}s"
        )
        return processed_path, processed_path

    @staticmethod
    def _plain_segments(result):
        """Timed segments as plain JSON: [{start, end, text, words: [{word, start, end}]}]."""
        raw = result.get("segments") if isinstance(result, dict) else getattr(result, "segments", None)
        segments = []
        for segment in raw or []:
            if not isinstance(segment, dict):
                continue
            words = []
            for word in segment.get("words") or []:
                if not isinstance(word, dict):
                    continue
                words.append({
                    "word": str(word.get("word", "")),
                    "start": float(word.get("start", 0.0)),
                    "end": float(word.get("end", 0.0)),
                })
            segments.append({
                "start": float(segment.get("start", 0.0)),
                "end": float(segment.get("end", 0.0)),
                "text": collapse_repetition_loops(str(segment.get("text", "")).strip()),
                "words": words,
            })
        return segments

    @staticmethod
    def _read_long_audio_for_splitting(audio_path):
        """Mono 16 kHz samples when the file is longer than one Whisper window.

        Returns (samples, True) for long audio, (None, True) for audio that fits in
        one window, and (None, False) when the file can't be inspected, so the
        caller keeps Whisper's own timestamp-based windowing.
        """
        try:
            import soundfile as sf

            info = sf.info(audio_path)
            if info.samplerate != WHISPER_SAMPLE_RATE:
                return None, False
            if info.frames <= int(WHISPER_WINDOW_SECONDS * WHISPER_SAMPLE_RATE):
                return None, True
            data, _ = sf.read(audio_path, dtype="float32", always_2d=True)
            return data.mean(axis=1).astype("float32", copy=False), True
        except Exception as error:
            print(f"[transcriber] silence split skipped: {error}")
            return None, False

    def _generate_plain_text(self, generate, audio_path, kwargs):
        """Transcribe for text only, skipping Whisper timestamps when it's safe.

        With timestamps Whisper decodes an extra 30 s window for the last fraction
        of a second after the final timestamp, and that near-empty window often
        triggers temperature fallback (hallucinated retries): 1.4 s+ per
        dictation on an M4. Without them it can only jump whole windows, so audio
        longer than one window is first cut at silences and decoded chunk by chunk.
        With no language set, the first window detects it in the same encoder
        pass it decodes with (see _detect_and_decode_one_window).
        """
        samples, can_skip_timestamps = self._read_long_audio_for_splitting(audio_path)
        if not can_skip_timestamps:
            return generate(audio_path, **kwargs)

        fast_kwargs = {**kwargs, "without_timestamps": True}
        model = getattr(generate, "__self__", None)

        def decode_window(audio):
            if "language" not in fast_kwargs and self._can_decode_windows_directly(model):
                try:
                    return self._detect_and_decode_one_window(model, audio, fast_kwargs.get("initial_prompt"))
                except Exception as error:
                    print(f"[transcriber] single-pass language detection skipped: {type(error).__name__}: {error}")
            return generate(audio, **fast_kwargs)

        if samples is None:
            return decode_window(audio_path)

        bounds = [0, *find_silence_split_points(samples), len(samples)]
        texts = []
        language = None
        for start, end in zip(bounds, bounds[1:]):
            chunk_result = decode_window(samples[start:end])
            text = chunk_result.get("text") if isinstance(chunk_result, dict) else getattr(chunk_result, "text", chunk_result)
            if isinstance(text, str) and text.strip():
                texts.append(text.strip())
            language = language or self._extract_language(chunk_result)
            if language and "language" not in fast_kwargs:
                # Detect once; every chunk is the same speaker and recording.
                fast_kwargs["language"] = language
        return {"text": " ".join(texts), "language": language}

    @staticmethod
    def _can_decode_windows_directly(model):
        return (
            callable(getattr(model, "decode", None))
            and getattr(model, "is_multilingual", False) is True
            and getattr(model, "dims", None) is not None
        )

    @staticmethod
    def _encode_whisper_prompt(model, text):
        tokenizer_module = importlib.import_module("mlx_audio.stt.models.whisper.tokenizer")
        tokenizer = tokenizer_module.get_tokenizer(
            model.is_multilingual,
            num_languages=model.num_languages,
            model_path=getattr(model, "_model_path", None),
        )
        return tokenizer.encode(" " + text.strip())

    def _detect_and_decode_one_window(self, model, audio, initial_prompt=None):
        """Detect the language and transcribe one <=30 s window with a single encoder pass.

        mlx_audio's generate() runs the encoder once to detect the language, discards
        it, then runs it again to decode the same window: about 1 s extra per
        auto-detect dictation on an M4. Whisper's decoder can detect the language
        from the features it decodes with, so this calls model.decode() directly
        and repeats what generate() does around it for one window without
        timestamps: the vocabulary prompt, temperature fallback and silence skip.
        """
        audio_module = importlib.import_module("mlx_audio.stt.models.whisper.audio")
        decoding_module = importlib.import_module("mlx_audio.stt.models.whisper.decoding")
        n_frames = audio_module.N_FRAMES

        mel = audio_module.log_mel_spectrogram(audio, n_mels=model.dims.n_mels, padding=audio_module.N_SAMPLES)
        content_frames = mel.shape[-2] - n_frames
        # The window padded with real silence, as generate() detects the language on.
        # (generate() decodes a copy padded with zeros instead; detecting on that one
        # flipped a Spanish test recording to Galician, which was 52/46 either way.)
        segment = mel[:n_frames].astype(model.dtype)
        duration = content_frames * audio_module.HOP_LENGTH / audio_module.SAMPLE_RATE

        prompt = self._encode_whisper_prompt(model, initial_prompt) if initial_prompt else None
        temperatures = WHISPER_FALLBACK_TEMPERATURES if duration >= 2.0 else WHISPER_SHORT_FALLBACK_TEMPERATURES
        language = None
        result = None
        for temperature in temperatures:
            options = decoding_module.DecodingOptions(
                language=language,
                temperature=temperature,
                without_timestamps=True,
                prompt=prompt,
            )
            result = model.decode(segment, options)
            # Retries keep the language the first attempt detected, like generate().
            language = language or result.language
            needs_fallback = (
                result.compression_ratio > WHISPER_COMPRESSION_RATIO_THRESHOLD
                or result.avg_logprob < WHISPER_LOGPROB_THRESHOLD
            )
            if result.no_speech_prob > WHISPER_NO_SPEECH_THRESHOLD:
                needs_fallback = False  # silence
            if not needs_fallback:
                break

        is_silence = (
            result.no_speech_prob > WHISPER_NO_SPEECH_THRESHOLD
            and result.avg_logprob <= WHISPER_LOGPROB_THRESHOLD
        )
        return {"text": "" if is_silence else result.text, "language": result.language}

    @staticmethod
    def _mlx_core():
        try:
            return importlib.import_module("mlx.core")
        except Exception:
            return None

    @classmethod
    def _clear_mlx_cache(cls):
        """Hand MLX's cache of freed GPU buffers back to the system. Returns True when it ran."""
        mx = cls._mlx_core()
        clear_cache = getattr(mx, "clear_cache", None) or getattr(getattr(mx, "metal", None), "clear_cache", None)
        if not callable(clear_cache):
            return False
        try:
            clear_cache()
            return True
        except Exception as error:
            print(f"[transcriber] MLX cache clear skipped: {error}")
            return False

    @classmethod
    @contextlib.contextmanager
    def _model_memory_scope(cls):
        """Keep the model's memory in RAM while it runs, then free MLX's buffer cache.

        Idle, macOS may swap the model out under memory pressure. Run from swap, a
        transcription keeps paging its weights in and out: a Parakeet session left
        idle for an hour went from 0.6 s to 17 s for the same clip. Wiring the memory
        for the call (as mlx_audio does for Voxtral and mlx-lm for its models) pages
        it in once. MLX also keeps the buffers a call freed (0.7 GB after a 9 s
        Parakeet clip) and hands them to the next call: once swapped out, reusing
        them is slow too. Clearing that cache takes about 2 ms.
        """
        mx = cls._mlx_core()
        old_limit = None
        try:
            metal = getattr(mx, "metal", None)
            if callable(getattr(mx, "set_wired_limit", None)) and metal is not None and metal.is_available():
                device_info = getattr(mx, "device_info", None) or metal.device_info
                old_limit = mx.set_wired_limit(device_info()["max_recommended_working_set_size"])
        except Exception as error:
            print(f"[transcriber] MLX wired limit skipped: {error}")
            old_limit = None
        try:
            yield
        finally:
            if old_limit is not None:
                try:
                    # The limit must not change while an evaluation is still running.
                    mx.synchronize()
                    mx.set_wired_limit(old_limit)
                except Exception as error:
                    print(f"[transcriber] MLX wired limit restore failed: {error}")
            cls._clear_mlx_cache()

    def _transcribe_audio(self, audio_path, language=None, warmup=False, on_status=None, initial_prompt=None, with_segments=False, include_language=False):
        model = self._ensure_model(on_status=on_status)
        generate = getattr(model, "generate", None)
        if not callable(generate):
            raise TranscriberRuntimeError("mlx_audio STT model.generate is unavailable")

        with self._model_memory_scope():
            return self._run_model(
                generate, audio_path, language=language, warmup=warmup, on_status=on_status,
                initial_prompt=initial_prompt, with_segments=with_segments, include_language=include_language,
            )

    def _run_model(self, generate, audio_path, language=None, warmup=False, on_status=None, initial_prompt=None, with_segments=False, include_language=False):
        if self._is_parakeet_model():
            return self._transcribe_parakeet(
                generate, audio_path, warmup=warmup, on_status=on_status,
                with_segments=with_segments, include_language=include_language,
            )

        kwargs = {"verbose": False}
        if not warmup:
            # Feeding the previous window's text back in as the prompt is the main
            # trigger for Whisper's repetition loops on long recordings.
            kwargs["condition_on_previous_text"] = False
        if with_segments and not warmup:
            kwargs["word_timestamps"] = True
        if language:
            kwargs["language"] = language
        if initial_prompt and not warmup:
            kwargs["initial_prompt"] = initial_prompt
        if warmup:
            self._emit_status(
                on_status,
                "dummy-inference",
                "Running silent warm-up transcription to compile MLX kernels.",
            )
        transcribe_audio_path, cleanup_audio_path = self._preprocess_audio_for_whisper(audio_path, warmup=warmup)
        try:
            if with_segments or warmup:
                result = generate(transcribe_audio_path, **kwargs)
            else:
                result = self._generate_plain_text(generate, transcribe_audio_path, kwargs)
        finally:
            if cleanup_audio_path:
                try:
                    os.unlink(cleanup_audio_path)
                except OSError:
                    pass
        self._runtime_failure = None
        self._model_ready = True
        if warmup:
            self._warmup_ran = True
            self._emit_status(
                on_status,
                "warmup-complete",
                "Silent warm-up transcription completed.",
            )
        if with_segments and include_language:
            return self._extract_text(result), self._plain_segments(result), self._extract_language(result)
        if with_segments:
            return self._extract_text(result), self._plain_segments(result)
        if include_language:
            return self._extract_text(result), self._extract_language(result)
        return self._extract_text(result)

    @staticmethod
    def _parakeet_segments(result):
        """Parakeet sentences in the shape Whisper segments use, with words rebuilt from subword tokens."""
        segments = []
        for sentence in getattr(result, "sentences", None) or []:
            words = []
            current = None
            for token in getattr(sentence, "tokens", None) or []:
                piece = str(getattr(token, "text", "") or "")
                if not piece:
                    continue
                start = float(getattr(token, "start", 0.0))
                end = float(getattr(token, "end", start))
                if current is None or piece.startswith(" "):
                    if current is not None:
                        words.append(current)
                    current = {"word": piece, "start": start, "end": end}
                else:
                    current["word"] += piece
                    current["end"] = end
            if current is not None:
                words.append(current)
            segments.append({
                "start": float(getattr(sentence, "start", 0.0)),
                "end": float(getattr(sentence, "end", 0.0)),
                "text": collapse_repetition_loops(str(getattr(sentence, "text", "")).strip()),
                "words": words,
            })
        return segments

    def _transcribe_parakeet(self, generate, audio_path, warmup=False, on_status=None, with_segments=False, include_language=False):
        """Parakeet detects the language itself and takes no vocabulary prompt; it reports no language."""
        if warmup:
            self._emit_status(
                on_status,
                "dummy-inference",
                "Running silent warm-up transcription to compile MLX kernels.",
            )
        result = generate(
            audio_path,
            chunk_duration=PARAKEET_CHUNK_SECONDS,
            overlap_duration=PARAKEET_OVERLAP_SECONDS,
            verbose=False,
        )
        self._runtime_failure = None
        self._model_ready = True
        if warmup:
            self._warmup_ran = True
            self._emit_status(on_status, "warmup-complete", "Silent warm-up transcription completed.")
        text = self._extract_text(result)
        if with_segments and include_language:
            return text, self._parakeet_segments(result), None
        if with_segments:
            return text, self._parakeet_segments(result)
        if include_language:
            return text, None
        return text

    def is_runtime_imported(self):
        return self._mlx_audio_stt_utils is not None

    def is_model_loaded(self):
        return self._model_ready

    def has_warmup_ran(self):
        return self._warmup_ran

    def has_model_in_memory(self):
        return self._model is not None

    def preload(self, on_status: Optional[Callable[[str, str], None]] = None):
        """Load the model if it is not in memory, without running it. True when this call loaded it.

        After an idle unload, MLX's kernels are still compiled, so the reload is the
        whole cost (about 0.35 s for Parakeet) and the next transcription runs at full speed.
        """
        with self._lock:
            if self._model is not None and self._loaded_model_path == self.model_path:
                return False
            try:
                model = self._ensure_model(on_status=on_status)
                # MLX loads weights lazily: without this, the first transcription would read them.
                mx = self._mlx_core()
                parameters = getattr(model, "parameters", None)
                if mx is not None and callable(parameters):
                    mx.eval(parameters())
            except TranscriberRuntimeError:
                raise
            except Exception as error:
                self._mark_runtime_failure(error)
                raise TranscriberRuntimeError(self._runtime_failure) from error
            return True

    def warm(self, on_status: Optional[Callable[[str, str], None]] = None):
        with self._lock:
            self._ensure_runtime(on_status=on_status)
            if self.is_model_loaded() and self.has_warmup_ran():
                return {
                    "runtime_imported": True,
                    "model_loaded": True,
                    "warmup_ran": True,
                    "engine": self.engine,
                }

            dummy_audio_path = self._write_dummy_audio_file()
            try:
                self._transcribe_audio(dummy_audio_path, warmup=True, on_status=on_status)
            except TranscriberRuntimeError:
                raise
            except Exception as error:
                self._mark_runtime_failure(error)
                raise TranscriberRuntimeError(self._runtime_failure) from error
            finally:
                try:
                    os.unlink(dummy_audio_path)
                except OSError:
                    pass
            return {
                "runtime_imported": True,
                "model_loaded": self.is_model_loaded(),
                "warmup_ran": self.has_warmup_ran(),
                "engine": self.engine,
            }

    def transcribe(self, audio_path, language=None, initial_prompt=None, include_language=False):
        """Transcribe a file. With include_language, returns (text, language code)."""
        if not os.path.exists(audio_path):
            raise FileNotFoundError(f"Audio file not found: {audio_path}")

        with self._lock:
            try:
                self._ensure_runtime()
                lang_info = f" (lang={language})" if language else " (auto-detect)"
                print(f"Transcribing {audio_path} with {self.model_path}{lang_info}...")
                return self._transcribe_audio(
                    audio_path, language=language, initial_prompt=initial_prompt, include_language=include_language,
                )
            except TranscriberRuntimeError:
                raise
            except Exception as error:
                self._mark_runtime_failure(error)
                raise TranscriberRuntimeError(self._runtime_failure) from error

    def transcribe_with_segments(self, audio_path, language=None, initial_prompt=None, include_language=False):
        """Like transcribe(), plus timed segments with word times (for meeting speaker labels)."""
        if not os.path.exists(audio_path):
            raise FileNotFoundError(f"Audio file not found: {audio_path}")

        with self._lock:
            try:
                self._ensure_runtime()
                return self._transcribe_audio(
                    audio_path, language=language, initial_prompt=initial_prompt, with_segments=True,
                    include_language=include_language,
                )
            except TranscriberRuntimeError:
                raise
            except Exception as error:
                self._mark_runtime_failure(error)
                raise TranscriberRuntimeError(self._runtime_failure) from error

    def release_resources(self):
        """
        Release MLX cache state after idle periods.
        mlx-audio-plus does not expose a stable model-holder API, so this clears
        local readiness flags and any available MLX Metal cache.
        """
        with self._lock:
            released = bool(self._model is not None or self._model_ready or self._warmup_ran)
            self._model_ready = False
            self._warmup_ran = False

            self._model = None
            self._loaded_model_path = None

            gc.collect()
            self._clear_mlx_cache()
            return released

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        t = Transcriber()
        print(t.transcribe(sys.argv[1]))
