import unittest
from unittest.mock import patch

from backend.enhancer import Enhancer, strip_think_blocks


class EnhancerLoadStatusTests(unittest.TestCase):
    def _create_enhancer(self):
        enhancer = Enhancer("mlx-community/Qwen2.5-7B-Instruct-4bit")
        enhancer._load_fn = lambda _model_path: (object(), object())
        enhancer._generate_fn = lambda *args, **kwargs: ""
        return enhancer

    def test_first_qwen_load_explains_download_size_and_wait(self):
        enhancer = self._create_enhancer()
        statuses = []

        with patch.object(enhancer, "_has_cached_model_files", return_value=False):
            enhancer.load_model(on_status=lambda stage, message: statuses.append((stage, message)))

        loading_message = next(message for stage, message in statuses if stage == "loading-model")
        self.assertIn("Downloading Qwen", loading_message)
        self.assertIn("about 4 GB", loading_message)
        self.assertIn("several minutes", loading_message)

    def test_cached_qwen_load_does_not_claim_a_download(self):
        enhancer = self._create_enhancer()
        statuses = []

        with patch.object(enhancer, "_has_cached_model_files", return_value=True):
            enhancer.load_model(on_status=lambda stage, message: statuses.append((stage, message)))

        loading_message = next(message for stage, message in statuses if stage == "loading-model")
        self.assertIn("Loading cached Qwen", loading_message)
        self.assertNotIn("Downloading", loading_message)

    def test_first_qwen35_load_names_the_model_and_its_size(self):
        enhancer = Enhancer("mlx-community/Qwen3.5-4B-MLX-4bit")
        enhancer._load_fn = lambda _model_path: (object(), object())
        enhancer._generate_fn = lambda *args, **kwargs: ""
        statuses = []

        with patch.object(enhancer, "_has_cached_model_files", return_value=False):
            enhancer.load_model(on_status=lambda stage, message: statuses.append((stage, message)))

        loading_message = next(message for stage, message in statuses if stage == "loading-model")
        self.assertIn("Downloading Qwen 3.5 (about 3 GB)", loading_message)


class FakeTokenizer:
    def __init__(self):
        self.template_kwargs = None

    def apply_chat_template(self, messages, **kwargs):
        self.template_kwargs = kwargs
        return "prompt"


class EnhancerStreamTests(unittest.TestCase):
    def _stream(self, pieces):
        enhancer = Enhancer("mlx-community/Qwen3.5-4B-MLX-4bit")
        tokenizer = FakeTokenizer()
        enhancer.model = object()
        enhancer.tokenizer = tokenizer
        enhancer._load_fn = lambda _model_path: (enhancer.model, tokenizer)
        enhancer._generate_fn = lambda *args, **kwargs: ""
        enhancer._stream_generate_fn = lambda *args, **kwargs: iter(
            [type("Response", (), {"text": piece})() for piece in pieces]
        )
        return "".join(enhancer.stream_completion([{"role": "user", "content": "hi"}])), tokenizer

    def test_stream_turns_thinking_off(self):
        text, tokenizer = self._stream(["Hello", " there"])
        self.assertEqual(text, "Hello there")
        self.assertIs(tokenizer.template_kwargs["enable_thinking"], False)

    def test_stream_drops_a_think_block_the_model_writes_anyway(self):
        text, _ = self._stream(["<thi", "nk>\nplan the ", "answer</th", "ink>\n\n", "Clean text."])
        self.assertEqual(text, "Clean text.")


class StripThinkBlocksTests(unittest.TestCase):
    def test_plain_text_passes_through_unchanged(self):
        self.assertEqual("".join(strip_think_blocks(["  Dear team", ",\n", "thanks"])), "  Dear team,\nthanks")

    def test_text_that_only_starts_like_a_tag_is_kept(self):
        self.assertEqual("".join(strip_think_blocks(["<", "b>bold</b>"])), "<b>bold</b>")

    def test_unfinished_think_block_yields_nothing(self):
        self.assertEqual("".join(strip_think_blocks(["<think>still thinking"])), "")

    def test_short_answer_is_not_lost(self):
        self.assertEqual("".join(strip_think_blocks(["<"])), "<")


if __name__ == "__main__":
    unittest.main()
