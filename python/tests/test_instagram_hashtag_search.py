from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from nexora_instagram_auth.core import atomic_save_settings, search_hashtag_reels_batch_with_session


def reel_payload(code="ABC123", media_type=2, include_user=True):
    payload = {
        "pk": "123456",
        "id": "123456_77",
        "code": code,
        "media_type": media_type,
        "product_type": "clips" if media_type == 2 else "feed",
        "taken_at": 1797415200,
        "caption": {"text": "Robot build progress ✨\n#robotic #engineering"},
        "play_count": 1200,
        "like_count": 80,
        "comment_count": 7,
        "video_versions": [{"url": "https://example.invalid/video.mp4", "width": 720, "height": 1280}],
    }
    if include_user:
        payload["user"] = {"pk": "77", "username": "creator_account"}
    return payload


class FakeClient:
    def __init__(self):
        self.calls = []
        self.settings_saves = 0

    def load_settings(self, path):
        self.calls.append(("load_settings", path))

    def account_info(self):
        self.calls.append(("account_info",))
        return type("Account", (), {"username": "nexora_owner"})()

    def fbsearch_reels_v2(self, query):
        self.calls.append(("fbsearch_reels_v2", query))
        if query == "#missing":
            return {"reels_serp_modules": []}
        if query == "#robotic":
            return {
                "reels_serp_modules": [
                    {
                        "clips": [
                            {"media": reel_payload()},
                            {"media": reel_payload()},
                            {"media": reel_payload(code="PHOTO1", media_type=1)},
                            {"media": None},
                        ]
                    }
                ]
            }
        if query == "#engine":
            return {"reels_serp_modules": [{"clips": [{"media": reel_payload(code="ENGINE2")}]}]}
        return {"reels_serp_modules": []}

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

    def test_searches_instagram_reels_serp_through_one_existing_session(self):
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
        self.assertEqual([item["status"] for item in result["hashtags"]], ["ok", "ok"])
        self.assertEqual([item["rawClipCount"] for item in result["hashtags"]], [4, 1])
        self.assertEqual([item["resultCount"] for item in result["hashtags"]], [1, 1])
        self.assertEqual(result["hashtags"][0]["skippedCount"], 3)

        reel = result["hashtags"][0]["results"][0]
        self.assertEqual(reel["url"], "https://www.instagram.com/reel/ABC123/")
        self.assertEqual(reel["username"], "creator_account")
        self.assertEqual(reel["title"], "Robot build progress ✨")
        self.assertEqual(reel["viewCount"], 1200)
        self.assertEqual(reel["likeCount"], 80)
        self.assertGreater(reel["timestamp"], 0)
        self.assertTrue(reel["isVideo"])

        self.assertEqual(
            [call for call in client.calls if call[0] == "fbsearch_reels_v2"],
            [("fbsearch_reels_v2", "#robotic"), ("fbsearch_reels_v2", "#engine")],
        )
        self.assertEqual(sleep.call_count, 1)
        self.assertEqual(client.settings_saves, 1)
        self.assertFalse(any(call[0] == "login" for call in client.calls))

    def test_empty_search_result_does_not_abort_later_hashtags(self):
        client = FakeClient()
        with patch("time.sleep"):
            result = search_hashtag_reels_batch_with_session(
                self.session, ["#missing", "#robotic"], client_factory=lambda: client
            )
        self.assertEqual(result["hashtags"][0]["status"], "empty")
        self.assertEqual(result["hashtags"][0]["rawClipCount"], 0)
        self.assertEqual(len(result["hashtags"][0]["results"]), 0)
        self.assertEqual(result["hashtags"][1]["status"], "ok")
        self.assertEqual(len(result["hashtags"][1]["results"]), 1)

    def test_rejects_unrecognized_serp_payload_instead_of_reporting_false_zero(self):
        class MalformedClient(FakeClient):
            def fbsearch_reels_v2(self, query):
                self.calls.append(("fbsearch_reels_v2", query))
                if query == "#missing-clips":
                    return {"reels_serp_modules": [{}]}
                return {"status": "ok"}

        client = MalformedClient()
        for hashtag, message in [
            ("#robotic", "missing reels_serp_modules"),
            ("#missing-clips", "missing a valid clips list"),
        ]:
            with self.subTest(hashtag=hashtag):
                with self.assertRaisesRegex(RuntimeError, message):
                    search_hashtag_reels_batch_with_session(
                        self.session, [hashtag], client_factory=lambda: client
                    )
        self.assertEqual(client.settings_saves, 0)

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
