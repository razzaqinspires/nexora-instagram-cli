from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from nexora_instagram_auth.core import atomic_save_settings, list_saved_reels_with_session


class FakeCollection:
    def __init__(self, collection_id, collection_type, name="Saved"):
        self.id = collection_id
        self.type = collection_type
        self.name = name


class FakeMedia:
    def __init__(
        self,
        code,
        *,
        media_type=2,
        product_type="clips",
        taken_at=None,
        caption="Build log #robotic",
        username="creator",
        play_count=1200,
    ):
        self.pk = "pk-" + code
        self.code = code
        self.media_type = media_type
        self.product_type = product_type
        self.taken_at = taken_at if taken_at is not None else datetime(2026, 12, 1, tzinfo=timezone.utc)
        self.caption_text = caption
        self.user = type("User", (), {"username": username})()
        self.play_count = play_count
        self.view_count = None
        self.like_count = 80
        self.comment_count = 7


class FakeClient:
    def __init__(self, collections=None, medias=None):
        self.calls = []
        self._collections = collections if collections is not None else [
            FakeCollection("all", "ALL_MEDIA_AUTO_COLLECTION", "All saved"),
            FakeCollection("named", "MEDIA", "Robotics"),
        ]
        self._medias = medias if medias is not None else []
        self.settings_saves = 0

    def load_settings(self, path):
        self.calls.append(("load_settings", path))

    def account_info(self):
        self.calls.append(("account_info",))
        return type("Account", (), {"username": "xarvionex"})()

    def collections(self):
        self.calls.append(("collections",))
        return self._collections

    def collection_medias(self, collection_id, amount=21):
        self.calls.append(("collection_medias", collection_id, amount))
        return self._medias

    def get_settings(self):
        self.settings_saves += 1
        return {
            "uuids": {"device_id": "fixture"},
            "authorization_data": {"sessionid": "redacted-fixture"},
        }


class InstagramSavedReelsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.session = Path(self.temp.name) / "auth_ig" / "instagrapi-settings.json"
        atomic_save_settings(self.session, {"fixture": True})

    def tearDown(self):
        self.temp.cleanup()

    def test_lists_only_unique_saved_reels_from_all_saved_collection(self):
        client = FakeClient(medias=[
            FakeMedia("REELONE"),
            FakeMedia("REELONE"),
            FakeMedia("PHOTO1", media_type=1, product_type="feed"),
            FakeMedia("VIDPOST", product_type="feed"),
            FakeMedia("BADDATE", taken_at="not-a-date"),
        ])
        result = list_saved_reels_with_session(
            self.session, limit=10, client_factory=lambda: client
        )
        self.assertEqual(result["username"], "xarvionex")
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["collectionCount"], 2)
        self.assertEqual(result["scannedCollectionCount"], 1)
        self.assertEqual(result["inspectedCount"], 5)
        self.assertEqual(result["resultCount"], 1)
        self.assertEqual(result["skippedCount"], 4)
        self.assertEqual(result["results"][0]["url"], "https://www.instagram.com/reel/REELONE/")
        self.assertEqual(result["results"][0]["source"], "saved_reels")
        self.assertEqual(result["results"][0]["username"], "creator")
        self.assertEqual(result["results"][0]["viewCount"], 1200)
        self.assertTrue(result["results"][0]["isVideo"])
        self.assertEqual(
            [call for call in client.calls if call[0] == "collection_medias"],
            [("collection_medias", "all", 10)],
        )
        self.assertEqual(client.settings_saves, 1)

    def test_falls_back_to_bounded_named_media_collections(self):
        client = FakeClient(
            collections=[
                FakeCollection("one", "MEDIA", "Robotics"),
                FakeCollection("two", "MEDIA", "Engineering"),
            ],
            medias=[FakeMedia("REELONE")],
        )
        result = list_saved_reels_with_session(
            self.session, limit=8, client_factory=lambda: client
        )
        self.assertEqual(result["scannedCollectionCount"], 2)
        self.assertEqual(result["resultCount"], 1)
        self.assertEqual(
            [call[1] for call in client.calls if call[0] == "collection_medias"],
            ["one", "two"],
        )

    def test_returns_empty_when_account_has_no_saved_collections(self):
        client = FakeClient(collections=[], medias=[])
        result = list_saved_reels_with_session(
            self.session, limit=8, client_factory=lambda: client
        )
        self.assertEqual(result["status"], "empty")
        self.assertEqual(result["results"], [])
        self.assertEqual(result["inspectedCount"], 0)
        self.assertFalse(any(call[0] == "collection_medias" for call in client.calls))

    def test_rejects_invalid_limit_before_session_or_network_access(self):
        client = FakeClient()
        for value in (0, 51):
            with self.subTest(limit=value):
                with self.assertRaisesRegex(ValueError, "limit"):
                    list_saved_reels_with_session(
                        self.session, limit=value, client_factory=lambda: client
                    )
        self.assertEqual(client.calls, [])

    def test_requires_an_existing_session(self):
        with tempfile.TemporaryDirectory() as temp:
            missing = Path(temp) / "missing-session.json"
            with self.assertRaises(FileNotFoundError):
                list_saved_reels_with_session(missing, client_factory=FakeClient)


if __name__ == "__main__":
    unittest.main()
