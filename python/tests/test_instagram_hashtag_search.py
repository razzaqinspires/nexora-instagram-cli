from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from nexora_instagram_auth.core import (
    atomic_save_settings,
    search_hashtag_reels_batch_with_session,
    discover_recent_hashtag_reels_with_session,
)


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
                if query == "#missingclips":
                    return {"reels_serp_modules": [{}]}
                return {"status": "ok"}

        client = MalformedClient()
        for hashtag, message in [
            ("#robotic", "missing reels_serp_modules"),
            ("#missingclips", "missing a valid clips list"),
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


class FakeMedia:
    def __init__(
        self, code="RECENT01", *, timestamp=None, product_type="clips",
        media_type=2, pk="987654", owner_id="77", username="creator_account",
        caption="Robotics project #robotic", view_count=15000, play_count=16000,
        like_count=900, comment_count=42, viewer_has_saved=False,
        like_and_view_counts_disabled=False,
    ):
        from datetime import datetime, timezone
        self.pk = pk
        self.id = f"{pk}_{owner_id}"
        self.code = code
        self.taken_at = datetime.fromtimestamp(
            timestamp if timestamp is not None else 1797415200, tz=timezone.utc
        )
        self.media_type = media_type
        self.product_type = product_type
        self.user = type("User", (), {"pk": owner_id, "username": username})()
        self.caption_text = caption
        self.view_count = view_count
        self.play_count = play_count
        self.like_count = like_count
        self.comment_count = comment_count
        self.viewer_has_saved = viewer_has_saved
        self.like_and_view_counts_disabled = like_and_view_counts_disabled


class RecentDiscoveryClient(FakeClient):
    def __init__(self, now):
        super().__init__()
        self.user_id = "100"
        self.now = now
        self.graphql_calls = []
        self.mobile_calls = []
        self.info_calls = []
        self.insight_calls = []
        self.pages = {}

    def hashtag_info(self, name):
        return type("Hashtag", (), {"id": "178900", "media_count": 123456})()

    def hashtag_medias_paginated_gql(self, name, amount=27, end_cursor=None):
        self.graphql_calls.append((name, end_cursor))
        return self.pages.get((name, end_cursor), ([], None))

    def hashtag_medias_paginated_v1(self, name, amount=27, tab_key="recent", end_cursor=None):
        self.mobile_calls.append((name, tab_key, end_cursor))
        return self.pages.get(("mobile", name, tab_key, end_cursor), ([], None))

    def media_info(self, media_pk, use_cache=True):
        self.info_calls.append((str(media_pk), use_cache))
        return self.details[str(media_pk)]

    def insights_media(self, media_pk):
        self.insight_calls.append(int(media_pk))
        return {
            "inline_insights_node": {
                "metrics": [{"name": "save_count", "value": 12}]
            }
        }


class RecentHashtagDiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.session = Path(self.temp.name) / "auth_ig" / "instagrapi-settings.json"
        atomic_save_settings(self.session, {"fixture": True})
        self.now = 1797418800

    def tearDown(self):
        self.temp.cleanup()

    def test_discovers_newest_recent_reels_paginates_and_enriches_metrics(self):
        from datetime import datetime, timezone
        client = RecentDiscoveryClient(self.now)
        newest = FakeMedia("NEWEST01", timestamp=self.now - 3600, pk="101")
        older = FakeMedia("OLDER001", timestamp=self.now - 7200, pk="102")
        stale = FakeMedia("STALE001", timestamp=self.now - 45 * 86400, pk="103")
        photo = FakeMedia("PHOTO001", timestamp=self.now - 1200, pk="104", media_type=1, product_type="feed")
        client.pages[("robotic", None)] = ([older, stale, photo], "CURSOR_A")
        client.pages[("robotic", "CURSOR_A")] = ([newest], None)
        client.details = {
            "101": FakeMedia("NEWEST01", timestamp=self.now - 3600, pk="101", view_count=15000, play_count=16000, like_count=900, comment_count=42),
            "102": FakeMedia("OLDER001", timestamp=self.now - 7200, pk="102", view_count=5000, play_count=5500, like_count=300, comment_count=20),
        }
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["#robotic"], limit_per_hashtag=5, max_age_days=30,
                client_factory=lambda: client, now=self.now,
            )

        group = result["hashtags"][0]
        self.assertEqual(result["username"], "nexora_owner")
        self.assertEqual(group["mediaCount"], 123456)
        self.assertEqual(group["status"], "ok")
        self.assertEqual(group["staleCount"], 1)
        self.assertEqual([item["shortcode"] for item in group["results"]], ["NEWEST01", "OLDER001"])
        newest_result = group["results"][0]
        self.assertEqual(newest_result["url"], "https://www.instagram.com/reel/NEWEST01/")
        self.assertEqual(newest_result["viewCount"], 15000)
        self.assertEqual(newest_result["playCount"], 16000)
        self.assertEqual(newest_result["likeCount"], 900)
        self.assertEqual(newest_result["commentCount"], 42)
        self.assertIsNone(newest_result["saveCount"])
        self.assertEqual(newest_result["saveCountStatus"], "not_exposed_for_public_media")
        self.assertFalse(newest_result["viewerHasSaved"])
        self.assertEqual(client.graphql_calls, [("robotic", None), ("robotic", "CURSOR_A")])
        self.assertEqual(client.mobile_calls, [])
        self.assertEqual(client.info_calls, [("101", False), ("102", False)])
        self.assertEqual(client.insight_calls, [])
        self.assertEqual(client.settings_saves, 0)
        self.assertFalse(result["sessionPersisted"])
        self.assertEqual(result["metadataCompleteCount"], 2)
        self.assertEqual(result["metadataPartialCount"], 0)

    def test_uses_mobile_clips_source_when_public_graphql_has_no_reels(self):
        client = RecentDiscoveryClient(self.now)
        reel = FakeMedia("MOBILE01", timestamp=self.now - 1800, pk="201")
        client.pages[("robotic", None)] = ([], None)
        client.pages[("mobile", "robotic", "clips", None)] = ([reel], None)
        client.details = {"201": reel}
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], client_factory=lambda: client, now=self.now
            )
        self.assertEqual(result["hashtags"][0]["results"][0]["shortcode"], "MOBILE01")
        self.assertEqual(client.mobile_calls, [("robotic", "clips", None)])

    def test_reads_saves_only_from_owner_insights_and_never_confuses_viewer_saved(self):
        client = RecentDiscoveryClient(self.now)
        reel = FakeMedia("OWNREEL01", timestamp=self.now - 600, pk="301", owner_id="100", viewer_has_saved=True)
        client.pages[("robotic", None)] = ([reel], None)
        client.details = {"301": reel}
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], client_factory=lambda: client, now=self.now
            )
        item = result["hashtags"][0]["results"][0]
        self.assertEqual(item["saveCount"], 12)
        self.assertEqual(item["saveCountStatus"], "available")
        self.assertTrue(item["viewerHasSaved"])
        self.assertEqual(client.insight_calls, [301])
        self.assertEqual(client.settings_saves, 0)

    def test_hidden_like_count_is_reported_as_unavailable_not_zero(self):
        client = RecentDiscoveryClient(self.now)
        reel = FakeMedia("HIDDEN01", timestamp=self.now - 600, pk="401", like_count=-1, like_and_view_counts_disabled=True)
        client.pages[("robotic", None)] = ([reel], None)
        client.details = {"401": reel}
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], client_factory=lambda: client, now=self.now
            )
        item = result["hashtags"][0]["results"][0]
        self.assertIsNone(item["likeCount"])
        self.assertTrue(item["likeCountHidden"])

    def test_http_401_is_unauthorized_and_does_not_try_mobile_fallback(self):
        class UnauthorizedError(Exception):
            def __init__(self):
                self.response = type("Response", (), {"status_code": 401})()

        class UnauthorizedClient(RecentDiscoveryClient):
            def hashtag_medias_paginated_gql(self, name, amount=27, end_cursor=None):
                self.graphql_calls.append((name, end_cursor))
                raise UnauthorizedError()

        client = UnauthorizedClient(self.now)
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic", "engine"], client_factory=lambda: client, now=self.now
            )

        self.assertEqual(result["status"], "unauthorized")
        self.assertEqual(result["hashtags"][0]["status"], "unauthorized")
        self.assertEqual(result["hashtags"][0]["attempts"][0]["status"], "unauthorized")
        self.assertTrue(result["stoppedForAccessGuard"])
        self.assertEqual(client.graphql_calls, [("robotic", None)])
        self.assertEqual(client.mobile_calls, [])
        self.assertEqual(client.settings_saves, 0)
        self.assertFalse(result["sessionPersisted"])
        self.assertFalse(result["publishingPerformed"])

    def test_rate_limit_and_challenge_have_distinct_statuses_and_stop_fallback(self):
        class RateLimitError(Exception):
            pass

        class ChallengeRequired(Exception):
            pass

        class FailingClient(RecentDiscoveryClient):
            def __init__(self, now, error):
                super().__init__(now)
                self.error = error

            def hashtag_medias_paginated_gql(self, name, amount=27, end_cursor=None):
                self.graphql_calls.append((name, end_cursor))
                raise self.error

        for error, expected in [
            (RateLimitError(), "rate_limited"),
            (ChallengeRequired(), "challenge_required"),
        ]:
            with self.subTest(expected=expected):
                client = FailingClient(self.now, error)
                with patch("time.sleep"):
                    result = discover_recent_hashtag_reels_with_session(
                        self.session, ["robotic"], client_factory=lambda: client, now=self.now
                    )
                self.assertEqual(result["status"], expected)
                self.assertEqual(result["hashtags"][0]["status"], expected)
                self.assertEqual(result["hashtags"][0]["attempts"][0]["status"], expected)
                self.assertTrue(result["stoppedForAccessGuard"])
                self.assertEqual(client.mobile_calls, [])
                self.assertEqual(client.settings_saves, 0)

    def test_http_200_private_error_is_unexpected_response_not_network_failure_or_empty(self):
        class PrivateError(Exception):
            def __init__(self):
                self.response = type("Response", (), {"status_code": 200})()

        class UnexpectedResponseClient(RecentDiscoveryClient):
            def hashtag_medias_paginated_gql(self, name, amount=27, end_cursor=None):
                self.graphql_calls.append((name, end_cursor))
                raise PrivateError()

        client = UnexpectedResponseClient(self.now)
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], client_factory=lambda: client, now=self.now
            )

        self.assertEqual(result["status"], "response_unexpected")
        self.assertEqual(result["hashtags"][0]["status"], "response_unexpected")
        attempt = result["hashtags"][0]["attempts"][0]
        self.assertEqual(attempt["status"], "response_unexpected")
        self.assertEqual(attempt["error"]["statusCode"], 200)
        self.assertEqual(attempt["error"]["exceptionClass"], "PrivateError")
        self.assertFalse(result["stoppedForAccessGuard"])
        self.assertEqual(client.graphql_calls, [("robotic", None)])
        self.assertEqual(client.mobile_calls, [])
        self.assertEqual(client.settings_saves, 0)
        self.assertFalse(result["sessionPersisted"])
        self.assertFalse(result["publishingPerformed"])

    def test_source_failure_is_not_reported_as_empty(self):
        class NetworkFailureClient(RecentDiscoveryClient):
            def hashtag_medias_paginated_gql(self, name, amount=27, end_cursor=None):
                self.graphql_calls.append((name, end_cursor))
                raise ConnectionError("fixture network failure")

        client = NetworkFailureClient(self.now)
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], client_factory=lambda: client, now=self.now
            )
        self.assertEqual(result["status"], "source_unavailable")
        self.assertEqual(result["hashtags"][0]["status"], "source_unavailable")
        self.assertEqual(result["hashtags"][0]["attempts"][0]["status"], "source_unavailable")
        self.assertFalse(result["stoppedForAccessGuard"])
        self.assertEqual(client.mobile_calls, [])
        self.assertEqual(client.settings_saves, 0)

    def test_successful_zero_results_remain_empty(self):
        client = RecentDiscoveryClient(self.now)
        client.pages[("robotic", None)] = ([], None)
        with patch("time.sleep"):
            result = discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], client_factory=lambda: client, now=self.now
            )
        self.assertEqual(result["status"], "empty")
        self.assertEqual(result["hashtags"][0]["status"], "empty")
        self.assertEqual(result["hashtags"][0]["attempts"][0]["status"], "empty")
        self.assertFalse(result["stoppedForAccessGuard"])
        self.assertEqual(client.settings_saves, 0)

    def test_rejects_invalid_age_and_does_not_login(self):
        client = RecentDiscoveryClient(self.now)
        with self.assertRaisesRegex(ValueError, "Maximum age"):
            discover_recent_hashtag_reels_with_session(
                self.session, ["robotic"], max_age_days=0, client_factory=lambda: client, now=self.now
            )
        self.assertFalse(any(call[0] == "login" for call in client.calls))


if __name__ == "__main__":
    unittest.main()
