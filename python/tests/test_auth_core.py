from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

# Keep `python -m unittest discover -s python/tests` working from the repo root.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nexora_instagram_auth.core import (
    atomic_save_settings,
    default_session_path,
    import_saved_session,
    perform_login,
    read_settings_file,
    safe_error_summary,
    verify_saved_session,
)


class FakeMediaUser:
    def __init__(self, is_private=False):
        self.is_private = is_private


class FakeMedia:
    def __init__(self, media_type=2, product_type="clips", is_private=False):
        self.media_type = media_type
        self.product_type = product_type
        self.user = FakeMediaUser(is_private)
        self.caption_text = "fixture caption"
        self.code = "fixtureCode"
        self.pk = "123456"


class FakeSearchUser:
    username = "example_account"
    full_name = "Example Account"
    is_private = False
    follower_count = 1234


class FakeOperationClient:
    def __init__(self, media=None):
        self.media = media or FakeMedia()
        self.calls = []
        self.settings_saves = 0

    def load_settings(self, path):
        self.calls.append(("load_settings", path))

    def account_info(self):
        return FakeAccount("xarvionex")

    def get_settings(self):
        self.settings_saves += 1
        return {"uuids": {"device_id": "fixture"}, "authorization_data": {"sessionid": "redacted-fixture"}}

    def user_info_by_username(self, username):
        self.calls.append(("user_info_by_username", username))
        return type("FakeProfile", (), {
            "username": username,
            "full_name": "Xarvionex",
            "biography": "Profile fixture",
            "follower_count": 100,
            "following_count": 50,
            "media_count": 12,
            "is_private": False,
            "is_verified": False,
        })()

    def search_users(self, query):
        self.calls.append(("search_users", query))
        return [FakeSearchUser()]

    def media_pk_from_url(self, url):
        self.calls.append(("media_pk_from_url", url))
        return "123456"

    def media_info(self, media_pk):
        self.calls.append(("media_info", media_pk))
        return self.media

    def clip_download(self, media_pk, folder):
        target = Path(folder) / "clip.mp4"
        target.write_bytes(b"video-fixture")
        self.calls.append(("clip_download", media_pk))
        return target

    def video_download(self, media_pk, folder, overwrite=False):
        target = Path(folder) / "video.mp4"
        target.write_bytes(b"video-fixture")
        self.calls.append(("video_download", media_pk, overwrite))
        return target

    def photo_download(self, media_pk, folder, overwrite=False):
        target = Path(folder) / "photo.jpg"
        target.write_bytes(b"photo-fixture")
        self.calls.append(("photo_download", media_pk, overwrite))
        return target

    def album_download(self, media_pk, folder, overwrite=False):
        targets = [Path(folder) / "album-1.jpg", Path(folder) / "album-2.jpg"]
        for target in targets:
            target.write_bytes(b"photo-fixture")
        self.calls.append(("album_download", media_pk, overwrite))
        return targets

    def clip_upload(self, file_path, caption, thumbnail):
        self.calls.append(("clip_upload", file_path, caption, thumbnail))
        return FakeMedia()

    def video_upload(self, file_path, caption, thumbnail):
        self.calls.append(("video_upload", file_path, caption, thumbnail))
        return FakeMedia()

    def logout(self):
        self.calls.append(("logout",))


class AuthenticatedOperationsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.session = self.root / "auth_ig" / "instagrapi-settings.json"
        atomic_save_settings(self.session, {"fixture": True})

    def tearDown(self):
        self.temp.cleanup()

    def test_search_users_uses_existing_session_without_password_login(self):
        from nexora_instagram_auth.core import search_users_with_session
        client = FakeOperationClient()
        result = search_users_with_session(self.session, "@example", client_factory=lambda: client)
        self.assertEqual(result["username"], "xarvionex")
        self.assertEqual(result["results"][0]["username"], "example_account")
        self.assertIn(("search_users", "example"), client.calls)
        self.assertEqual(client.settings_saves, 1)
        self.assertFalse(any(call[0] == "login" for call in client.calls))

    def test_profile_lookup_uses_existing_session_without_password_login(self):
        from nexora_instagram_auth.core import get_user_profile_with_session
        client = FakeOperationClient()
        result = get_user_profile_with_session(self.session, "@xarvionex", client_factory=lambda: client)
        self.assertEqual(result["authenticatedAs"], "xarvionex")
        self.assertEqual(result["profile"]["username"], "xarvionex")
        self.assertEqual(result["profile"]["followers"], 100)
        self.assertIn(("user_info_by_username", "xarvionex"), client.calls)
        self.assertEqual(client.settings_saves, 1)
        self.assertFalse(any(call[0] == "login" for call in client.calls))

    def test_download_routes_reels_to_clip_downloader(self):
        from nexora_instagram_auth.core import download_media_with_session
        client = FakeOperationClient(FakeMedia(media_type=2, product_type="clips"))
        result = download_media_with_session(
            self.session, "https://www.instagram.com/reel/fixture/", self.root / "downloads",
            client_factory=lambda: client,
        )
        self.assertEqual(result["files"][0].endswith("clip.mp4"), True)
        self.assertIn(("clip_download", "123456"), client.calls)
        self.assertEqual(result["caption"], "fixture caption")

    def test_download_saves_complete_caption_hashtags_and_source_metadata(self):
        from nexora_instagram_auth.core import download_media_with_session
        media = FakeMedia(media_type=2, product_type="clips")
        media.caption_text = "Line one ✨\\n\\n#robotik #AI #teknologi"
        media.user.username = "source_creator"
        media.user.full_name = "Source Creator"
        client = FakeOperationClient(media)
        result = download_media_with_session(
            self.session, "https://www.instagram.com/reel/fixture/", self.root / "downloads",
            client_factory=lambda: client,
        )

        self.assertEqual(result["caption"], media.caption_text)
        self.assertEqual(result["hashtags"], ["#robotik", "#AI", "#teknologi"])
        self.assertEqual(Path(result["captionPath"]).read_text(encoding="utf-8"), media.caption_text)
        metadata = json.loads(Path(result["metadataPath"]).read_text(encoding="utf-8"))
        self.assertEqual(metadata["caption"]["text"], media.caption_text)
        self.assertEqual(metadata["caption"]["hashtags"], ["#robotik", "#AI", "#teknologi"])
        self.assertEqual(metadata["owner"]["username"], "source_creator")
        self.assertEqual(metadata["source"]["shortcode"], "fixtureCode")
        if os.name != "nt":
            self.assertEqual(Path(result["captionPath"]).stat().st_mode & 0o777, 0o600)
            self.assertEqual(Path(result["metadataPath"]).stat().st_mode & 0o777, 0o600)

    def test_download_routes_carousels_to_album_downloader(self):
        from nexora_instagram_auth.core import download_media_with_session
        client = FakeOperationClient(FakeMedia(media_type=8, product_type=""))
        result = download_media_with_session(
            self.session, "https://www.instagram.com/p/fixture/", self.root / "downloads",
            client_factory=lambda: client,
        )
        self.assertEqual(len(result["files"]), 2)
        self.assertTrue(any(call[0] == "album_download" for call in client.calls))

    def test_download_refuses_private_media_by_default(self):
        from nexora_instagram_auth.core import download_media_with_session
        client = FakeOperationClient(FakeMedia(is_private=True))
        with self.assertRaises(PermissionError):
            download_media_with_session(
                self.session, "https://www.instagram.com/reel/fixture/", self.root / "downloads",
                client_factory=lambda: client,
            )
        self.assertFalse(any(call[0] in {"clip_download", "video_download"} for call in client.calls))


    def test_private_content_uses_a_distinct_safe_error_type(self):
        from nexora_instagram_auth.core import PrivateMediaError, download_media_with_session
        client = FakeOperationClient(FakeMedia(is_private=True))
        with self.assertRaises(PrivateMediaError):
            download_media_with_session(
                self.session, "https://www.instagram.com/reel/fixture/", self.root / "downloads",
                client_factory=lambda: client,
            )

    def test_upload_reel_uses_clip_upload_and_persists_session(self):
        from nexora_instagram_auth.core import upload_video_with_session
        video = self.root / "fixture.mp4"
        video.write_bytes(b"video-fixture")
        thumb = self.root / "thumb.jpg"
        thumb.write_bytes(b"\xff\xd8\xfffixture")
        client = FakeOperationClient()
        publish_started = []
        result = upload_video_with_session(
            self.session, video, "fixture caption", thumb, "reel",
            client_factory=lambda: client,
            on_publish_start=lambda: publish_started.append(True),
        )
        self.assertEqual(publish_started, [True])
        self.assertIn(("clip_upload", str(video), "fixture caption", str(thumb)), client.calls)
        self.assertEqual(result["permalink"], "https://www.instagram.com/reel/fixtureCode/")
        self.assertEqual(client.settings_saves, 1)

    def test_upload_feed_uses_video_upload(self):
        from nexora_instagram_auth.core import upload_video_with_session
        video = self.root / "fixture.mp4"
        video.write_bytes(b"video-fixture")
        thumb = self.root / "thumb.jpg"
        thumb.write_bytes(b"\xff\xd8\xfffixture")
        client = FakeOperationClient()
        result = upload_video_with_session(
            self.session, video, "caption", thumb, "feed",
            client_factory=lambda: client,
        )
        self.assertEqual(result["permalink"], "https://www.instagram.com/p/fixtureCode/")
        self.assertTrue(any(call[0] == "video_upload" for call in client.calls))

    def test_upload_rejects_symlinked_video(self):
        from nexora_instagram_auth.core import upload_video_with_session
        video = self.root / "fixture.mp4"
        video.write_bytes(b"video-fixture")
        linked = self.root / "linked.mp4"
        try:
            linked.symlink_to(video)
        except OSError:
            self.skipTest("symlink creation not permitted")
        thumb = self.root / "thumb.jpg"
        thumb.write_bytes(b"\xff\xd8\xfffixture")
        with self.assertRaises(ValueError):
            upload_video_with_session(self.session, linked, "", thumb, "feed", client_factory=FakeOperationClient)


class FakeResponse:
    def __init__(self, status_code: int):
        self.status_code = status_code


class FakeInstagramError(Exception):
    def __init__(self, message: str, status_code: int, error_type: str):
        super().__init__(message)
        self.response = FakeResponse(status_code)
        self.error_type = error_type


class FakeAccount:
    def __init__(self, username: str):
        self.username = username


class FakeClient:
    def __init__(self, username: str):
        self.expected_username = username
        self.login_calls = 0
        self.load_settings_calls = []
        self.account_info_calls = 0
        self.challenge_code_handler = None

    def load_settings(self, path: str, override_app_version: bool = False):
        self.load_settings_calls.append({
            "path": path,
            "override_app_version": override_app_version,
        })

    def login(self, username: str, password: str, verification_code: str = ""):
        self.login_calls += 1
        return password == "secret"

    def account_info(self):
        self.account_info_calls += 1
        return FakeAccount(self.expected_username)

    def get_settings(self):
        return {"uuid": "test-device", "authorization_data": {"test": "private"}}


class AuthCoreTests(unittest.TestCase):
    def test_safe_error_summary_keeps_allowlisted_metadata_only(self):
        error = FakeInstagramError("private response and credential text", 400, "needs_upgrade")
        result = safe_error_summary(error)
        self.assertEqual(result["status_code"], 400)
        self.assertEqual(result["error_type"], "needs_upgrade")
        self.assertEqual(result["exception_class"], "FakeInstagramError")
        self.assertNotIn("private response", json.dumps(result))

    def test_safe_error_summary_reads_nested_status_and_class(self):
        outer = RuntimeError("must not be logged")
        outer.__cause__ = FakeInstagramError("secret body", 429, "rate_limit_error")
        result = safe_error_summary(outer)
        self.assertEqual(result["status_code"], 429)
        self.assertEqual(result["error_type"], "rate_limit_error")
        self.assertEqual(result["exception_class"], "FakeInstagramError")

    def test_atomic_session_save_and_read(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "auth_ig" / "session.json"
            saved = atomic_save_settings(path, {"uuids": {"device_id": "test"}, "authorization_data": {}})
            self.assertEqual(read_settings_file(saved)["uuids"]["device_id"], "test")
            if os.name != "nt":
                self.assertEqual(saved.stat().st_mode & 0o777, 0o600)
                self.assertEqual(saved.parent.stat().st_mode & 0o777, 0o700)

    def test_refuses_symlink_session_target(self):
        if not hasattr(os, "symlink"):
            self.skipTest("symlinks unavailable")
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            real = root / "real.json"
            real.write_text("{}", encoding="utf-8")
            link = root / "link.json"
            try:
                link.symlink_to(real)
            except OSError:
                self.skipTest("symlink creation not permitted")
            with self.assertRaises(ValueError):
                atomic_save_settings(link, {"test": True})
            with self.assertRaises(ValueError):
                read_settings_file(link)


    def test_refuses_symlinked_parent_directory(self):
        if not hasattr(os, "symlink"):
            self.skipTest("symlinks unavailable")
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            real_dir = root / "real"
            real_dir.mkdir()
            linked_dir = root / "linked"
            try:
                linked_dir.symlink_to(real_dir, target_is_directory=True)
            except OSError:
                self.skipTest("directory symlink creation not permitted")
            target = linked_dir / "auth_ig" / "session.json"
            with self.assertRaisesRegex(ValueError, "symbolic-link"):
                atomic_save_settings(target, {"secret": "must-not-write"})
            with self.assertRaisesRegex(ValueError, "symbolic-link"):
                read_settings_file(target)
            self.assertFalse((real_dir / "auth_ig").exists())

    def test_import_saved_instagrapi_session_copies_private_settings_offline(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "selfbot-session.json"
            source_settings = {
                "uuids": {"phone_id": "test-phone-id"},
                "authorization_data": {"sessionid": "redacted-test-session"},
                "device_settings": {"app_version": "449.0.0.52.84"},
                "user_agent": "test-agent",
            }
            source.write_text(json.dumps(source_settings), encoding="utf-8")
            target = root / "auth_ig" / "instagrapi-settings.json"
            imported = import_saved_session(source, target)
            self.assertEqual(imported, target)
            self.assertEqual(read_settings_file(target), source_settings)
            self.assertEqual(json.loads(source.read_text(encoding="utf-8")), source_settings)
            if os.name != "nt":
                self.assertEqual(target.stat().st_mode & 0o777, 0o600)
                self.assertEqual(target.parent.stat().st_mode & 0o777, 0o700)

    def test_import_rejects_node_or_unauthed_session_format(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "node-session.json"
            source.write_text(json.dumps({"cookies": [], "deviceString": "node"}), encoding="utf-8")
            target = root / "auth_ig" / "instagrapi-settings.json"
            with self.assertRaisesRegex(ValueError, "authenticated instagrapi settings"):
                import_saved_session(source, target)
            self.assertFalse(target.exists())

    def test_import_does_not_replace_existing_session_without_opt_in(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "source.json"
            source.write_text(json.dumps({
                "uuids": {},
                "authorization_data": {"sessionid": "redacted-test-session"},
                "device_settings": {},
            }), encoding="utf-8")
            target = root / "auth_ig" / "instagrapi-settings.json"
            atomic_save_settings(target, {"existing": "preserve"})
            with self.assertRaises(FileExistsError):
                import_saved_session(source, target)
            self.assertEqual(read_settings_file(target), {"existing": "preserve"})

    def test_import_rejects_symlinked_source(self):
        if not hasattr(os, "symlink"):
            self.skipTest("symlinks unavailable")
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source_file = root / "real.json"
            source_file.write_text("{}", encoding="utf-8")
            link = root / "linked.json"
            try:
                link.symlink_to(source_file)
            except OSError:
                self.skipTest("symlink creation not permitted")
            with self.assertRaises(ValueError):
                import_saved_session(link, root / "auth_ig" / "instagrapi-settings.json")

    def test_default_session_is_separate_from_node_session(self):
        path = default_session_path("/tmp/nexora")
        self.assertEqual(path.as_posix(), "/tmp/nexora/auth_ig/instagrapi-settings.json")
        self.assertNotEqual(path.name, "session.json")

    def test_login_verifies_identity_before_persisting_settings(self):
        with tempfile.TemporaryDirectory() as temp:
            session_path = Path(temp) / "auth_ig" / "instagrapi-settings.json"
            client = FakeClient("xarvionex")
            username = perform_login(
                "xarvionex",
                "secret",
                session_path,
                client_factory=lambda: client,
            )
            self.assertEqual(username, "xarvionex")
            self.assertEqual(client.login_calls, 1)
            self.assertEqual(client.account_info_calls, 1)
            self.assertEqual(read_settings_file(session_path)["uuid"], "test-device")

    def test_login_does_not_persist_session_for_wrong_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            session_path = Path(temp) / "auth_ig" / "instagrapi-settings.json"
            client = FakeClient("another_account")
            with self.assertRaisesRegex(RuntimeError, "identity does not match"):
                perform_login(
                    "xarvionex",
                    "secret",
                    session_path,
                    client_factory=lambda: client,
                )
            self.assertFalse(session_path.exists())
            self.assertEqual(client.login_calls, 1)


    def test_login_can_explicitly_migrate_saved_app_profile(self):
        with tempfile.TemporaryDirectory() as temp:
            session_path = Path(temp) / "auth_ig" / "instagrapi-settings.json"
            atomic_save_settings(session_path, {"old_profile": True})
            client = FakeClient("xarvionex")
            perform_login(
                "xarvionex", "secret", session_path,
                client_factory=lambda: client, migrate_app_profile=True,
            )
            self.assertTrue(client.load_settings_calls[0]["override_app_version"])

    def test_login_does_not_override_saved_app_profile_by_default(self):
        with tempfile.TemporaryDirectory() as temp:
            session_path = Path(temp) / "auth_ig" / "instagrapi-settings.json"
            atomic_save_settings(session_path, {"existing_profile": True})
            client = FakeClient("xarvionex")
            perform_login("xarvionex", "secret", session_path, client_factory=lambda: client)
            self.assertFalse(client.load_settings_calls[0]["override_app_version"])

    def test_verify_saved_session_never_calls_password_login(self):
        with tempfile.TemporaryDirectory() as temp:
            session_path = Path(temp) / "auth_ig" / "instagrapi-settings.json"
            atomic_save_settings(session_path, {"authorization_data": {"private": "value"}})
            client = FakeClient("xarvionex")
            username = verify_saved_session(session_path, client_factory=lambda: client)
            self.assertEqual(username, "xarvionex")
            self.assertFalse(client.load_settings_calls[0]["override_app_version"])
            self.assertEqual(client.login_calls, 0)
            self.assertEqual(client.account_info_calls, 1)

    def test_verify_saved_session_rejects_wrong_identity_without_overwriting(self):
        with tempfile.TemporaryDirectory() as temp:
            session_path = Path(temp) / "auth_ig" / "instagrapi-settings.json"
            atomic_save_settings(session_path, {"authorization_data": {"private": "original"}})
            before = session_path.read_text(encoding="utf-8")
            client = FakeClient("unexpected")
            with self.assertRaisesRegex(RuntimeError, "identity does not match"):
                verify_saved_session(
                    session_path, client_factory=lambda: client, expected_username="xarvionex"
                )
            self.assertEqual(session_path.read_text(encoding="utf-8"), before)
            self.assertEqual(client.login_calls, 0)

    def test_verify_saved_session_requires_existing_file(self):
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(FileNotFoundError):
                verify_saved_session(
                    Path(temp) / "missing.json",
                    client_factory=lambda: FakeClient("xarvionex"),
                )


if __name__ == "__main__":
    unittest.main()
