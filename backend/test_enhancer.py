import unittest
from unittest.mock import patch

from backend.enhancer import Enhancer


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


if __name__ == "__main__":
    unittest.main()
