import gc
import importlib
import os
import time

# The app sends the model chosen in Settings through /set_model; this is only the
# fallback until it does. Choices live in backend/local_models.py.
DEFAULT_MODEL = "mlx-community/Qwen3.5-4B-MLX-4bit"

# Approximate first-download sizes, for the setup message.
MODEL_DOWNLOAD_SIZES = {
    "qwen3.5-4b": "about 3 GB",
    "qwen2.5-7b": "about 4 GB",
}

THINK_OPEN = "<think>"
THINK_CLOSE = "</think>"


def strip_think_blocks(chunks):
    """Drop a leading <think>...</think> block from a stream of text chunks.

    Qwen3.5 is asked not to think (enable_thinking=False), but a model that
    thinks anyway must not paste its reasoning into the user's text.
    """
    buffer = ""
    state = "start"  # start -> (thinking ->) passthrough
    for chunk in chunks:
        if state == "passthrough":
            yield chunk
            continue
        buffer += chunk
        if state == "start":
            stripped = buffer.lstrip()
            if not stripped:
                continue
            if THINK_OPEN.startswith(stripped) and len(stripped) < len(THINK_OPEN):
                continue  # could still become "<think>"
            if stripped.startswith(THINK_OPEN):
                state = "thinking"
                buffer = stripped[len(THINK_OPEN):]
            else:
                state = "passthrough"
                yield buffer
                buffer = ""
                continue
        if state == "thinking":
            end = buffer.find(THINK_CLOSE)
            if end < 0:
                # Keep only what could hold the start of "</think>".
                buffer = buffer[-len(THINK_CLOSE):]
                continue
            rest = buffer[end + len(THINK_CLOSE):].lstrip()
            state = "passthrough"
            buffer = ""
            if rest:
                yield rest
    if state == "start" and buffer.strip():
        yield buffer

# Measured on an M4: Qwen 3.5 4B (2.3 GB of weights) loads in 3.2-4.6 s from disk,
# about 550 MB/s. Used for the first load; later loads use the last measured time.
LOAD_BYTES_PER_SECOND = 550 * 2**20
MIN_LOAD_ESTIMATE_MS = 1000
# Seconds the last load of each model took. Kept per process, across Enhancer instances.
_last_load_seconds = {}


class Enhancer:
    def __init__(self, model_path=DEFAULT_MODEL):
        self.model_path = model_path
        self.model = None
        self.tokenizer = None
        self._load_fn = None
        self._generate_fn = None
        self._stream_generate_fn = None

    def _emit_status(self, on_status, stage, message, details=None):
        if not callable(on_status):
            return
        if details is None:
            on_status(stage, message)
        else:
            on_status(stage, message, details)

    def _cached_weights_bytes(self):
        """Size of the model's weight files on disk, or None when they are not there."""
        model_dir = self.model_path if os.path.isdir(str(self.model_path)) else None
        if model_dir is None:
            try:
                hub = importlib.import_module("huggingface_hub")
                cached_config = hub.try_to_load_from_cache(self.model_path, "config.json")
            except Exception:
                return None
            if not isinstance(cached_config, str) or not os.path.exists(cached_config):
                return None
            model_dir = os.path.dirname(cached_config)
        total = 0
        for name in os.listdir(model_dir):
            if name.endswith(".safetensors"):
                try:
                    total += os.path.getsize(os.path.join(model_dir, name))
                except OSError:
                    pass
        return total or None

    def estimate_load_ms(self):
        """How long loading the model should take, or None when it must be downloaded first."""
        measured = _last_load_seconds.get(self.model_path)
        if measured:
            return max(MIN_LOAD_ESTIMATE_MS, round(measured * 1000))
        size = self._cached_weights_bytes()
        if not size:
            return None
        return max(MIN_LOAD_ESTIMATE_MS, round(size / LOAD_BYTES_PER_SECOND * 1000))

    def _has_cached_model_files(self):
        if os.path.exists(self.model_path):
            return True
        try:
            hub = importlib.import_module("huggingface_hub")
            try_to_load_from_cache = getattr(hub, "try_to_load_from_cache", None)
            if not callable(try_to_load_from_cache):
                return False
            cached_config = try_to_load_from_cache(self.model_path, "config.json")
            cached_weights = try_to_load_from_cache(self.model_path, "model.safetensors")
            if not isinstance(cached_weights, str):
                cached_weights = try_to_load_from_cache(self.model_path, "model.safetensors.index.json")
            return (
                isinstance(cached_config, str)
                and os.path.exists(cached_config)
                and isinstance(cached_weights, str)
                and os.path.exists(cached_weights)
            )
        except Exception:
            return False

    def _model_display_name(self):
        normalized = str(self.model_path or "").lower()
        if "qwen3.5" in normalized:
            return "Qwen 3.5"
        if "qwen" in normalized:
            return "Qwen"
        return "the local AI model"

    def _model_download_size(self):
        normalized = str(self.model_path or "").lower()
        for key, size in MODEL_DOWNLOAD_SIZES.items():
            if key in normalized:
                return size
        return None

    def is_model_loaded(self):
        return self.model is not None and self.tokenizer is not None

    def _ensure_runtime(self, on_status=None):
        if self._load_fn is not None and self._generate_fn is not None:
            return
        self._emit_status(on_status, "importing-runtime", "Loading local AI runtime.")
        mlx_lm = importlib.import_module("mlx_lm")
        self._load_fn = getattr(mlx_lm, "load")
        self._generate_fn = getattr(mlx_lm, "generate")

    def _ensure_stream_runtime(self):
        if self._stream_generate_fn is not None:
            return
        mlx_lm = importlib.import_module("mlx_lm")
        self._stream_generate_fn = getattr(mlx_lm, "stream_generate")

    def load_model(self, on_status=None):
        if not self.model:
            self._ensure_runtime(on_status=on_status)
            cached = self._has_cached_model_files()
            model_name = self._model_display_name()
            if cached:
                loading_message = f"Loading cached {model_name} model. This can take a moment."
            elif self._model_download_size():
                loading_message = (
                    f"Downloading {model_name} ({self._model_download_size()}) for first-time setup. "
                    "This can take several minutes. Keep Escribolt open and connected to the internet."
                )
            else:
                loading_message = (
                    f"Downloading {model_name} for first-time setup. "
                    "This can take several minutes. Keep Escribolt open and connected to the internet."
                )
            estimate_ms = self.estimate_load_ms() if cached else None
            self._emit_status(
                on_status,
                "loading-model",
                loading_message,
                {"estimatedMs": estimate_ms} if estimate_ms else None,
            )
            print(f"Loading model {self.model_path}...")
            started = time.monotonic()
            self.model, self.tokenizer = self._load_fn(self.model_path)
            if cached:
                _last_load_seconds[self.model_path] = time.monotonic() - started
            self._emit_status(on_status, "model-loaded", "Local AI model is ready.")
            print("Model loaded.")

    def stream_completion(self, messages: list[dict], max_tokens: int = 2048, on_status=None):
        """Stream a generic list of chat template messages using the local MLX model."""
        try:
            self.load_model(on_status=on_status)
            self._ensure_stream_runtime()

            # enable_thinking=False turns off Qwen3.5's reasoning; templates without it ignore it.
            prompt_text = self.tokenizer.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True, enable_thinking=False,
            )

            def raw_chunks():
                for response in self._stream_generate_fn(
                    self.model,
                    self.tokenizer,
                    prompt=prompt_text,
                    max_tokens=max_tokens,
                ):
                    text = response.text if hasattr(response, 'text') else str(response)
                    # Filter out special tokens or chat boundaries
                    if '<|' in text or 'im_end' in text or 'im_start' in text or '<|im_end|>' in text:
                        continue
                    yield text

            yield from strip_think_blocks(raw_chunks())

        except Exception as e:
            print(f"Local stream completion error: {e}")
            raise

    def unload_model(self):
        """Release loaded local LLM weights when idle."""
        had_model = self.model is not None or self.tokenizer is not None
        self.model = None
        self.tokenizer = None

        try:
            mx = importlib.import_module("mlx.core")
            metal = getattr(mx, "metal", None)
            # mx.clear_cache replaces the deprecated mx.metal.clear_cache.
            clear_cache = getattr(mx, "clear_cache", None) or (getattr(metal, "clear_cache", None) if metal is not None else None)
            if callable(clear_cache):
                clear_cache()
        except Exception:
            # Cache APIs can vary by runtime version.
            pass

        gc.collect()
        return had_model
