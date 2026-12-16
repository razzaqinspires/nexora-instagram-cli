from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from nexora_instagram_auth.core import atomic_save_settings, search_hashtag_reels_batch_with_session


class FakeReel:
    def __init__(self, code="ABC123", media_type=2, product_type="clips"):
        self.code = code
        self.media_type = media_type
        self.product_type = product_type
        self.caption_text = "Robot build progress ✨\n#robotic #engineering"
        self.taken_at = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
        self.view_count = 1200
        self.video_view_count = 1100
        self.like_count = 80
        self.comment_count = 7
        self.user = SimpleNamespace(username="creator_account")


class HashtagNotFound(Exception):
    pass


class FakeClient:
    def __init__(self):
        self.calls = []
        self.settings_saves = 0

    def load_settings(self, path):
        self.calls.append(("load_settings", path))

    def account_info(self):
        self.calls.append(("account_info",))
        return SimpleNamespace(username="nexora_owner")

    def hashtag_medias_reels_v1(self, hashtag, amount):
        self.calls.append(("hashtag_medias_reels_v1", hashtag, amount))
        if hashtag == "missing":
            raise HashtagNotFound("fixture hashtag does not exist")
        if hashtag == "robotic":
            return [FakeReel(), FakeReel(), FakeReel(code="PHOTO1", media_type=1, product_type="feed")]
        return [FakeReel(code="ENGINE2")]

    def get_settings(self):
        self.settings_saves += 1
        return {
            "uuids": {"device_id": "fixture"},
            "authorization_data": {"sessionid": "redacted-fixture"},
        }


class InstagramHashtagSearchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.session = Path(self.temp.name) / "auth_ig" / "instagrapi-settings.json"
        atomic_save_settings(self.session, {"fixture": True})

    def tearDown(self):
        self.temp.cleanup()

    def test_searches_reels_through_one_existing_session_and_returns_metadata(self):
        client = FakeClient()
        with patch("time.sleep") as sleep:
            result = search_hashtag_reels_batch_with_session(
                self.session,
                ["#robotic", "#engine", "#ROBOTIC"],
                limit_per_hashtag=3,
                delay_ms=5000,
                client_factory=lambda: client,
            )

        self.assertEqual(result["username"], "nexora_owner")
        self.assertEqual([item["hashtag"] for item in result["hashtags"]], ["#robotic", "#engine"])
        self.assertEqual([len(item["results"]) for item in result["hashtags"]], [1, 1])
        reel = result["hashtags"][0]["results"][0]
        self.assertEqual(reel["url"], "https://www.instagram.com/reel/ABC123/")
        self.assertEqual(reel["username"], "creator_account")
        self.assertEqual(reel["title"], "Robot build progress ✨")
        self.assertEqual(reel["viewCount"], 1200)
        self.assertEqual(reel["likeCount"], 80)
        self.assertGreater(reel["timestamp"], 0)
        self.assertTrue(reel["isVideo"])
        self.assertEqual(
            [call for call in client.calls if call[0] == "hashtag_medias_reels_v1"],
            [("hashtag_medias_reels_v1", "robotic", 3), ("hashtag_medias_reels_v1", "engine", 3)],
        )
        self.assertEqual(sleep.call_count, 1)
        self.assertEqual(client.settings_saves, 1)
        self.assertFalse(any(call[0] == "login" for call in client.calls))

    def test_missing_hashtag_does_not_abort_later_hashtags(self):
        client = FakeClient()
        with patch("time.sleep"):
            result = search_hashtag_reels_batch_with_session(
                self.session, ["#missing", "#robotic"], client_factory=lambda: client
            )
        self.assertEqual(result["hashtags"][0]["status"], "not_found")
        self.assertEqual(len(result["hashtags"][0]["results"]), 0)
        self.assertEqual(result["hashtags"][1]["status"], "ok")
        self.assertEqual(len(result["hashtags"][1]["results"]), 1)

    def test_rejects_invalid_hashtags_and_limits_before_network_access(self):
        client = FakeClient()
        with self.assertRaisesRegex(ValueError, "Hashtag format"):
            search_hashtag_reels_batch_with_session(
                self.session, ["bad hashtag"], client_factory=lambda: client
            )
        with self.assertRaisesRegex(ValueError, "limit"):
            search_hashtag_reels_batch_with_session(
                self.session, ["robotic"], limit_per_hashtag=0, client_factory=lambda: client
            )
        self.assertEqual(client.calls, [])

    def test_requires_an_existing_session(self):
        with tempfile.TemporaryDirectory() as temp:
            missing = Path(temp) / "missing-session.json"
            with self.assertRaises(FileNotFoundError):
                search_hashtag_reels_batch_with_session(
                    missing, ["robotic"], client_factory=FakeClient
                )


if __name__ == "__main__":
    unittest.main()
