import gc
import importlib
import os

# Gemma 3 12B QAT 4-bit — best quality that fits M4 16GB alongside Whisper
# DEFAULT_MODEL = "mlx-community/gemma-3-12b-it-qat-4bit"
DEFAULT_MODEL = "mlx-community/Qwen2.5-7B-Instruct-4bit"

class Enhancer:
    def __init__(self, model_path=DEFAULT_MODEL):
        self.model_path = model_path
        self.model = None
        self.tokenizer = None
        self._load_fn = None
        self._generate_fn = None
        self._stream_generate_fn = None

    def _emit_status(self, on_status, stage, message):
        if callable(on_status):
            on_status(stage, message)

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
        if "qwen" in normalized:
            return "Qwen"
        if "gemma" in normalized:
            return "Gemma"
        return "the local AI model"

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
            elif model_name == "Qwen":
                loading_message = (
                    "Downloading Qwen (about 4 GB) for first-time setup. "
                    "This can take several minutes. Keep Escribolt open and connected to the internet."
                )
            else:
                loading_message = (
                    f"Downloading {model_name} for first-time setup. "
                    "This can take several minutes. Keep Escribolt open and connected to the internet."
                )
            self._emit_status(on_status, "loading-model", loading_message)
            print(f"Loading model {self.model_path}...")
            self.model, self.tokenizer = self._load_fn(self.model_path)
            self._emit_status(on_status, "model-loaded", "Local AI model is ready.")
            print("Model loaded.")

    def stream_completion(self, messages: list[dict], max_tokens: int = 2048, on_status=None):
        """Stream a generic list of chat template messages using the local MLX model."""
        try:
            self.load_model(on_status=on_status)
            self._ensure_stream_runtime()

            prompt_text = self.tokenizer.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True
            )

            # Stream generation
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
            clear_cache = getattr(metal, "clear_cache", None) if metal is not None else None
            if callable(clear_cache):
                clear_cache()
        except Exception:
            # Cache APIs can vary by runtime version.
            pass

        gc.collect()
        return had_model
