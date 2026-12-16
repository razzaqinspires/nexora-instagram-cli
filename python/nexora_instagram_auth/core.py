from __future__ import annotations

import json
import os
import re
import tempfile
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any


_SAFE_TOKEN = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]{0,63}$")
_SAFE_CLASS = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,63}$")
_GENERIC_CLASSES = {"BaseException", "Exception", "RuntimeError", "Error"}


class PrivateMediaError(PermissionError):
    """Raised when private media is blocked by the configured default policy."""



def safe_error_summary(error: BaseException) -> dict[str, Any]:
    """Return allow-listed error metadata; never expose messages or payloads."""
    status_code: int | None = None
    error_type: str | None = None
    exception_class = "UnknownError"
    current: BaseException | None = error
    seen: set[int] = set()

    for _ in range(4):
        if current is None or id(current) in seen:
            break
        seen.add(id(current))

        name = type(current).__name__
        if exception_class == "UnknownError" and name not in _GENERIC_CLASSES and _SAFE_CLASS.fullmatch(name):
            exception_class = name

        raw_type = getattr(current, "error_type", None)
        if isinstance(raw_type, str) and _SAFE_TOKEN.fullmatch(raw_type):
            error_type = error_type or raw_type

        response = getattr(current, "response", None)
        raw_status = getattr(response, "status_code", None)
        if raw_status is None and isinstance(response, dict):
            raw_status = response.get("status_code")
        if raw_status is None:
            raw_status = getattr(current, "code", None)
        if status_code is None and isinstance(raw_status, int) and 100 <= raw_status <= 599:
            status_code = raw_status

        current = current.__cause__ or current.__context__

    return {
        "status_code": status_code,
        "error_type": error_type,
        "exception_class": exception_class,
    }



def _reject_symlink_components(path: str | Path) -> Path:
    """Resolve an absolute lexical path while refusing symlinked components."""
    target = Path(path).expanduser()
    if not target.is_absolute():
        target = Path.cwd() / target
    target = Path(os.path.abspath(target))
    current = Path(target.anchor)
    for component in target.parts[1:]:
        current = current / component
        try:
            metadata = current.lstat()
        except FileNotFoundError:
            continue
        if os.path.islink(current):
            raise ValueError("Session path contains a symbolic-link component.")
    return target


def atomic_save_settings(path: str | Path, settings: dict[str, Any]) -> Path:
    """Write private session settings atomically with restrictive permissions."""
    target = _reject_symlink_components(path)
    if not isinstance(settings, dict):
        raise TypeError("Session settings must be a JSON object.")

    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    target = _reject_symlink_components(target)

    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{target.name}.",
        suffix=".tmp",
        dir=str(target.parent),
    )
    temporary = Path(temporary_name)
    try:
        if os.name != "nt":
            os.chmod(temporary, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(settings, handle, ensure_ascii=False, separators=(",", ":"))
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, target)
        if os.name != "nt":
            os.chmod(target, 0o600)
            os.chmod(target.parent, 0o700)
        return target
    except Exception:
        try:
            temporary.unlink(missing_ok=True)
        finally:
            raise


def read_settings_file(path: str | Path) -> dict[str, Any] | None:
    target = _reject_symlink_components(path)
    if not target.exists():
        return None
    data = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Session settings file is not a JSON object.")
    return data


def import_saved_session(
    source_path: str | Path,
    session_path: str | Path,
    *,
    replace: bool = False,
) -> Path:
    """Copy an existing instagrapi settings file into Nexora's private session store.

    Import is offline: it never contacts Instagram or prints session material.
    The source file is left untouched.
    """
    source = _reject_symlink_components(source_path)
    target = _reject_symlink_components(session_path)
    if source == target:
        raise ValueError("Source file is already the active Python session.")
    if not source.is_file():
        raise FileNotFoundError("The source session file does not exist or is not a regular file.")
    if target.exists() and not replace:
        raise FileExistsError("A Python session already exists; pass --replace to replace it.")

    settings = read_settings_file(source)
    authorization = settings.get("authorization_data") if settings else None
    if (
        not isinstance(settings, dict)
        or not isinstance(settings.get("uuids"), dict)
        or not isinstance(settings.get("device_settings"), dict)
        or not isinstance(authorization, dict)
        or not isinstance(authorization.get("sessionid"), str)
        or not authorization["sessionid"].strip()
    ):
        raise ValueError(
            "The source is not an authenticated instagrapi settings file. "
            "Expected uuids, device_settings, and authorization_data.sessionid."
        )

    return atomic_save_settings(target, settings)


def default_session_path(project_root: str | Path) -> Path:
    return Path(project_root) / "auth_ig" / "instagrapi-settings.json"


def _require_supported_instagrapi() -> None:
    try:
        installed = version("instagrapi")
    except PackageNotFoundError as exc:
        raise RuntimeError(
            "instagrapi is not installed. Install python/requirements.txt first."
        ) from exc
    numbers = tuple(int(part) for part in re.findall(r"\d+", installed)[:3])
    if numbers < (3, 2, 26):
        raise RuntimeError(
            f"instagrapi {installed} is too old; Nexora requires instagrapi 3.2.26 or newer."
        )


def perform_login(
    username: str,
    password: str,
    session_path: str | Path,
    verification_code: str = "",
    client_factory=None,
    migrate_app_profile: bool = False,
) -> str:
    """Login once through CAA and persist a private session.

    Profile migration is opt-in because it updates the app version, version
    code and Bloks hash while preserving the stored device identity.
    """
    if not re.fullmatch(r"[A-Za-z0-9._]{1,30}", username or ""):
        raise ValueError("Instagram username format is invalid.")
    if not password:
        raise ValueError("Instagram password is empty.")

    if client_factory is None:
        _require_supported_instagrapi()
        try:
            from instagrapi import Client
        except ImportError as exc:
            raise RuntimeError(
                "instagrapi is not installed. Install python/requirements.txt first."
            ) from exc
        client_factory = Client

    client = client_factory()
    saved_settings = read_settings_file(session_path)
    if saved_settings is not None:
        client.load_settings(
            str(session_path),
            override_app_version=migrate_app_profile,
        )

    from getpass import getpass

    def challenge_code_handler(_challenge_username, _choice):
        return getpass("Instagram security code (input hidden): ").strip() or None

    client.challenge_code_handler = challenge_code_handler
    authenticated = client.login(
        username,
        password,
        verification_code=verification_code or "",
    )
    if authenticated is not True:
        raise RuntimeError("Instagram did not confirm an authenticated session.")

    account = client.account_info()
    actual_username = getattr(account, "username", None)
    if not isinstance(actual_username, str) or not actual_username:
        raise RuntimeError("Instagram did not return an account identity.")
    if actual_username.casefold() != username.casefold():
        raise RuntimeError("Authenticated account identity does not match the requested username.")

    settings = client.get_settings()
    atomic_save_settings(session_path, settings)
    return actual_username


def verify_saved_session(
    session_path: str | Path,
    client_factory=None,
    expected_username: str = "",
) -> str:
    """Validate a saved session without calling login() or sending a password.

    The only Instagram operation is account_info(). A rejected session raises
    an error; it is never silently replaced by a fresh password login.
    """
    saved_settings = read_settings_file(session_path)
    if saved_settings is None:
        raise FileNotFoundError("No saved Python Instagram session was found.")

    if client_factory is None:
        _require_supported_instagrapi()
        try:
            from instagrapi import Client
        except ImportError as exc:
            raise RuntimeError(
                "instagrapi is not installed. Install python/requirements.txt first."
            ) from exc
        client_factory = Client

    client = client_factory()
    client.load_settings(str(session_path))
    account = client.account_info()
    actual_username = getattr(account, "username", None)
    if not isinstance(actual_username, str) or not actual_username:
        raise RuntimeError("Instagram did not return an account identity.")
    if expected_username and actual_username.casefold() != expected_username.casefold():
        raise RuntimeError("Authenticated account identity does not match the expected username.")

    # Update local session only after the server confirms the account identity.
    atomic_save_settings(session_path, client.get_settings())
    return actual_username



def _authenticated_client(session_path: str | Path, client_factory=None):
    """Load an existing instagrapi session without ever attempting password login."""
    settings = read_settings_file(session_path)
    if settings is None:
        raise FileNotFoundError("No saved Python Instagram session was found.")
    if client_factory is None:
        _require_supported_instagrapi()
        try:
            from instagrapi import Client
        except ImportError as exc:
            raise RuntimeError("instagrapi is not installed. Install python/requirements.txt first.") from exc
        client_factory = Client
    client = client_factory()
    client.load_settings(str(session_path))
    account = client.account_info()
    username = getattr(account, "username", None)
    if not isinstance(username, str) or not username:
        raise RuntimeError("Instagram did not return an authenticated account identity.")
    return client, username


def _save_client_settings(client, session_path: str | Path) -> None:
    atomic_save_settings(session_path, client.get_settings())


def search_users_with_session(
    session_path: str | Path,
    query: str,
    limit: int = 10,
    *,
    client_factory=None,
) -> dict[str, Any]:
    """Search Instagram accounts with an existing CAA session. Result limiting is local for instagrapi 3.2.26."""
    clean = str(query or "").strip().lstrip("@").strip()
    if not clean:
        raise ValueError("Search query is empty.")
    if not 1 <= int(limit) <= 50:
        raise ValueError("Search limit must be between 1 and 50.")
    client, account_username = _authenticated_client(session_path, client_factory=client_factory)
    users = client.search_users(clean) or []
    rows = []
    for user in users[: int(limit)]:
        username = getattr(user, "username", "") or ""
        if not username:
            continue
        rows.append({
            "username": username,
            "fullName": getattr(user, "full_name", "") or "",
            "isPrivate": bool(getattr(user, "is_private", False)),
            "followers": getattr(user, "follower_count", None),
            "profileUrl": f"https://www.instagram.com/{username}/",
        })
    _save_client_settings(client, session_path)
    return {"username": account_username, "results": rows}



def search_hashtag_reels_batch_with_session(
    session_path: str | Path,
    hashtags: list[str],
    limit_per_hashtag: int = 8,
    delay_ms: int = 5000,
    *,
    client_factory=None,
) -> dict[str, Any]:
    """Search Instagram's current authenticated Reels SERP for configured hashtags.

    This uses instagrapi 3.2.26's fbsearch_reels_v2 endpoint rather than the
    older hashtag sections endpoint. It does not log in, rotate proxies,
    retry challenge responses, or download media.
    """
    if not isinstance(hashtags, list) or not 1 <= len(hashtags) <= 20:
        raise ValueError("Hashtag list must contain between 1 and 20 items.")
    if not 1 <= int(limit_per_hashtag) <= 50:
        raise ValueError("Hashtag Reel search limit must be between 1 and 50.")
    if not 1000 <= int(delay_ms) <= 60000:
        raise ValueError("Hashtag request delay must be between 1000 and 60000 ms.")

    clean_hashtags = []
    for value in hashtags:
        clean = str(value or "").strip().lstrip("#").strip()
        if not re.fullmatch(r"[\w]{1,100}", clean, flags=re.UNICODE):
            raise ValueError("Hashtag format is invalid.")
        if clean.casefold() not in {item.casefold() for item in clean_hashtags}:
            clean_hashtags.append(clean)

    client, account_username = _authenticated_client(session_path, client_factory=client_factory)
    search_method = getattr(client, "fbsearch_reels_v2", None)
    if not callable(search_method):
        raise RuntimeError("Installed instagrapi does not provide fbsearch_reels_v2; install the pinned project requirements.")

    grouped = []
    for index, clean in enumerate(clean_hashtags):
        if index:
            import time
            time.sleep(int(delay_ms) / 1000)

        # The Instagram app's Reels search tab accepts the hashtag as its query.
        payload = search_method(f"#{clean}")
        if not isinstance(payload, dict) or not isinstance(payload.get("reels_serp_modules"), list):
            raise RuntimeError(
                "Instagram Reels SERP response is missing reels_serp_modules; "
                "the response format is not safe to interpret as an empty search."
            )

        rows = []
        seen = set()
        raw_clip_count = 0
        skipped_count = 0
        for module in payload["reels_serp_modules"]:
            if not isinstance(module, dict):
                raise RuntimeError("Instagram Reels SERP contains a malformed module.")
            clips = module.get("clips")
            if not isinstance(clips, list):
                raise RuntimeError("Instagram Reels SERP module is missing a valid clips list.")
            raw_clip_count += len(clips)
            for clip in clips:
                media = clip.get("media") if isinstance(clip, dict) else None
                if not isinstance(media, dict):
                    skipped_count += 1
                    continue

                code = str(media.get("code") or media.get("shortcode") or "").strip()
                if not code or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", code) or code in seen:
                    skipped_count += 1
                    continue

                try:
                    media_type = int(media.get("media_type") or (2 if media.get("video_versions") else 0))
                except (TypeError, ValueError):
                    media_type = 0
                # The source is already Instagram's Reels SERP. Keep video media
                # even when product_type is absent or uses a legacy label.
                if media_type != 2:
                    skipped_count += 1
                    continue

                taken_at = media.get("taken_at") or media.get("taken_at_timestamp")
                timestamp = None
                try:
                    if callable(getattr(taken_at, "timestamp", None)):
                        timestamp = float(taken_at.timestamp())
                    elif isinstance(taken_at, (int, float)):
                        timestamp = float(taken_at)
                    elif isinstance(taken_at, str) and taken_at.strip():
                        from datetime import datetime
                        parsed = datetime.fromisoformat(taken_at.replace("Z", "+00:00"))
                        timestamp = float(parsed.timestamp())
                except (OverflowError, OSError, TypeError, ValueError):
                    timestamp = None
                if timestamp is None or timestamp <= 0:
                    skipped_count += 1
                    continue

                user = media.get("user") if isinstance(media.get("user"), dict) else {}
                username = str(user.get("username") or "")
                caption_value = media.get("caption")
                caption = (
                    str(caption_value.get("text") or "")
                    if isinstance(caption_value, dict)
                    else str(caption_value or media.get("caption_text") or "")
                )
                title = caption.splitlines()[0][:120] if caption.strip() else (
                    f"Reel by @{username}" if username else "Instagram Reel"
                )
                view_count = media.get("view_count")
                if view_count is None:
                    view_count = media.get("video_view_count")
                if view_count is None:
                    view_count = media.get("play_count") or media.get("video_play_count")
                rows.append({
                    "url": f"https://www.instagram.com/reel/{code}/",
                    "shortcode": code,
                    "username": username,
                    "title": title,
                    "caption": caption,
                    "timestamp": timestamp,
                    "viewCount": view_count,
                    "likeCount": media.get("like_count"),
                    "commentCount": media.get("comment_count"),
                    "isVideo": True,
                })
                seen.add(code)
                if len(rows) >= int(limit_per_hashtag):
                    break
            if len(rows) >= int(limit_per_hashtag):
                break

        status = "ok" if rows else ("empty" if raw_clip_count == 0 else "filtered")
        grouped.append({
            "hashtag": f"#{clean}",
            "query": f"#{clean}",
            "results": rows,
            "status": status,
            "rawClipCount": raw_clip_count,
            "resultCount": len(rows),
            "skippedCount": skipped_count,
        })

    _save_client_settings(client, session_path)
    return {"username": account_username, "hashtags": grouped}



def list_saved_reels_with_session(
    session_path: str | Path,
    limit: int = 20,
    *,
    client_factory=None,
) -> dict[str, Any]:
    """List saved Instagram Reels metadata from the authenticated account.

    This operation never downloads media, changes collections, logs in,
    or publishes content. Prefer the all-saved collection; use a bounded
    number of named MEDIA collections only when it is unavailable.
    """
    if not 1 <= int(limit) <= 50:
        raise ValueError("Saved Reel limit must be between 1 and 50.")

    client, account_username = _authenticated_client(
        session_path, client_factory=client_factory
    )
    collections_method = getattr(client, "collections", None)
    media_method = getattr(client, "collection_medias", None)
    if not callable(collections_method) or not callable(media_method):
        raise RuntimeError("Installed instagrapi does not support saved collections.")

    collections = collections_method()
    if not isinstance(collections, (list, tuple)):
        raise RuntimeError("Instagram returned an invalid saved collections response.")

    all_saved = [
        item for item in collections
        if str(getattr(item, "type", "") or "") == "ALL_MEDIA_AUTO_COLLECTION"
    ]
    selected = all_saved[:1] or [
        item for item in collections
        if str(getattr(item, "type", "") or "") == "MEDIA"
    ][:10]

    rows: list[dict[str, Any]] = []
    seen_codes: set[str] = set()
    inspected_count = 0
    skipped_count = 0

    for collection in selected:
        remaining = int(limit) - inspected_count
        if remaining <= 0:
            break
        collection_id = getattr(collection, "id", None)
        if collection_id is None:
            raise RuntimeError("Instagram saved collection is missing its identifier.")

        medias = media_method(str(collection_id), amount=remaining)
        if not isinstance(medias, (list, tuple)):
            raise RuntimeError("Instagram returned an invalid saved media collection.")

        for media in medias[:remaining]:
            inspected_count += 1
            try:
                media_type = int(getattr(media, "media_type", 0) or 0)
            except (TypeError, ValueError):
                media_type = 0
            product_type = str(getattr(media, "product_type", "") or "").casefold()
            if media_type != 2 or product_type != "clips":
                skipped_count += 1
                continue

            code = str(getattr(media, "code", "") or "").strip()
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", code) or code in seen_codes:
                skipped_count += 1
                continue

            taken_at = getattr(media, "taken_at", None)
            timestamp = None
            try:
                if callable(getattr(taken_at, "timestamp", None)):
                    timestamp = float(taken_at.timestamp())
                elif isinstance(taken_at, (int, float)):
                    timestamp = float(taken_at)
                elif isinstance(taken_at, str) and taken_at.strip():
                    from datetime import datetime
                    parsed = datetime.fromisoformat(taken_at.replace("Z", "+00:00"))
                    timestamp = float(parsed.timestamp())
            except (OverflowError, OSError, TypeError, ValueError):
                timestamp = None
            if timestamp is None or timestamp <= 0:
                skipped_count += 1
                continue

            user = getattr(media, "user", None)
            username = str(getattr(user, "username", "") or "")
            caption = str(getattr(media, "caption_text", "") or "").strip()
            title = caption.splitlines()[0][:120] if caption else (
                "Reel by @" + username if username else "Instagram Reel"
            )
            view_count = getattr(media, "play_count", None)
            if view_count is None:
                view_count = getattr(media, "view_count", None)

            rows.append({
                "url": "https://www.instagram.com/reel/" + code + "/",
                "shortcode": code,
                "username": username,
                "title": title,
                "caption": caption,
                "timestamp": timestamp,
                "viewCount": view_count,
                "likeCount": getattr(media, "like_count", None),
                "commentCount": getattr(media, "comment_count", None),
                "isVideo": True,
                "source": "saved_reels",
                "collection": str(getattr(collection, "name", "") or "Saved posts"),
            })
            seen_codes.add(code)

            if len(rows) >= int(limit):
                break
        if len(rows) >= int(limit):
            break

    _save_client_settings(client, session_path)
    return {
        "username": account_username,
        "collectionCount": len(collections),
        "scannedCollectionCount": len(selected),
        "inspectedCount": inspected_count,
        "resultCount": len(rows),
        "skippedCount": skipped_count,
        "status": "ok" if rows else ("empty" if inspected_count == 0 else "filtered"),
        "results": rows,
    }


def get_user_profile_with_session(
    session_path: str | Path,
    username: str,
    *,
    client_factory=None,
) -> dict[str, Any]:
    """Read a public or accessible Instagram profile through an existing session."""
    clean = str(username or "").strip().lstrip("@").strip()
    if not re.fullmatch(r"[A-Za-z0-9._]{1,30}", clean):
        raise ValueError("Instagram username format is invalid.")
    client, account_username = _authenticated_client(session_path, client_factory=client_factory)
    user = client.user_info_by_username(clean)
    result = {
        "username": str(getattr(user, "username", "") or clean),
        "fullName": str(getattr(user, "full_name", "") or ""),
        "biography": str(getattr(user, "biography", "") or ""),
        "followers": getattr(user, "follower_count", None),
        "following": getattr(user, "following_count", None),
        "posts": getattr(user, "media_count", None),
        "isPrivate": bool(getattr(user, "is_private", False)),
        "isVerified": bool(getattr(user, "is_verified", False)),
        "profileUrl": f"https://www.instagram.com/{clean}/",
    }
    _save_client_settings(client, session_path)
    return {"authenticatedAs": account_username, "profile": result}



def _write_private_artifact(path: str | Path, content: str) -> Path:
    """Atomically write a download sidecar with owner-only permissions."""
    target = _reject_symlink_components(path)
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{target.name}.",
        suffix=".tmp",
        dir=str(target.parent),
    )
    temporary = Path(temporary_name)
    try:
        if os.name != "nt":
            os.chmod(temporary, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, target)
        if os.name != "nt":
            os.chmod(target, 0o600)
        return target
    except Exception:
        temporary.unlink(missing_ok=True)
        raise


def _media_timestamp(value: Any) -> str | None:
    if value is None:
        return None
    formatter = getattr(value, "isoformat", None)
    if callable(formatter):
        try:
            return formatter()
        except Exception:
            return None
    return str(value)


def _caption_hashtags(caption: str) -> list[str]:
    """Return hashtags in source order, preserving repeats and Unicode letters."""
    return [f"#{tag}" for tag in re.findall(r"(?<![\w#])#([\w]+)", caption, flags=re.UNICODE)]


def _build_source_metadata(media: Any, source_url: str, caption: str, media_type: int, product_type: str) -> dict[str, Any]:
    user = getattr(media, "user", None)
    username = str(getattr(user, "username", "") or "")
    full_name = str(getattr(user, "full_name", "") or "")
    return {
        "schemaVersion": 1,
        "source": {
            "url": source_url,
            "shortcode": str(getattr(media, "code", "") or ""),
            "mediaPk": str(getattr(media, "pk", "") or ""),
        },
        "owner": {
            "username": username,
            "fullName": full_name,
            "isPrivate": bool(getattr(user, "is_private", False)),
            "profileUrl": f"https://www.instagram.com/{username}/" if username else "",
        },
        "caption": {
            "text": caption,
            "hashtags": _caption_hashtags(caption),
        },
        "media": {
            "mediaType": media_type,
            "productType": product_type,
            "takenAt": _media_timestamp(getattr(media, "taken_at", None)),
            "videoDuration": getattr(media, "video_duration", None),
            "likeCount": getattr(media, "like_count", None),
            "commentCount": getattr(media, "comment_count", None),
            "viewCount": getattr(media, "view_count", None),
            "videoViewCount": getattr(media, "video_view_count", None),
        },
    }

def download_media_with_session(
    session_path: str | Path,
    url: str,
    output_dir: str | Path,
    max_files: int = 20,
    max_file_size_mb: float = 250,
    allow_private: bool = False,
    *,
    client_factory=None,
) -> dict[str, Any]:
    """Download one Instagram publication using the authenticated instagrapi client."""
    from pathlib import Path

    clean_url = str(url or "").strip()
    if not clean_url.startswith(("https://www.instagram.com/", "https://instagram.com/", "https://m.instagram.com/")):
        raise ValueError("Only HTTPS Instagram publication URLs are supported.")
    if not 1 <= int(max_files) <= 100:
        raise ValueError("Maximum file count must be between 1 and 100.")
    max_bytes = int(float(max_file_size_mb) * 1024 * 1024)
    if max_bytes <= 0:
        raise ValueError("Maximum file size must be greater than zero.")

    folder = _reject_symlink_components(output_dir)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    client, account_username = _authenticated_client(session_path, client_factory=client_factory)
    media_pk = client.media_pk_from_url(clean_url)
    media = client.media_info(media_pk)

    media_user = getattr(media, "user", None)
    is_private = bool(getattr(media_user, "is_private", False))
    if is_private and not allow_private:
        raise PrivateMediaError(
            "The publication belongs to a private account. Download is disabled unless the owner has granted access and the config explicitly allows it."
        )

    media_type = int(getattr(media, "media_type", 0) or 0)
    product_type = str(getattr(media, "product_type", "") or "")
    if media_type == 8:
        downloaded = client.album_download(media_pk, folder=folder, overwrite=False)
    elif media_type == 2 and product_type == "clips":
        downloaded = client.clip_download(media_pk, folder=folder)
    elif media_type == 2:
        downloaded = client.video_download(media_pk, folder=folder, overwrite=False)
    elif media_type == 1:
        downloaded = client.photo_download(media_pk, folder=folder, overwrite=False)
    else:
        raise RuntimeError(f"Unsupported Instagram media type: {media_type}.")

    if downloaded is None:
        paths = []
    elif isinstance(downloaded, (list, tuple)):
        paths = [Path(item) for item in downloaded]
    else:
        paths = [Path(downloaded)]

    safe_paths = []
    for item in paths:
        lexical_candidate = _reject_symlink_components(item)
        candidate = lexical_candidate.resolve()
        if candidate != folder.resolve() and folder.resolve() not in candidate.parents:
            raise RuntimeError("Downloader returned a file outside the requested output directory.")
        if candidate.is_symlink() or not candidate.is_file():
            continue
        if candidate.stat().st_size > max_bytes:
            candidate.unlink(missing_ok=True)
            continue
        safe_paths.append(candidate)

    # Keep the configured upper bound and remove extras produced by album helpers.
    for extra in safe_paths[int(max_files):]:
        extra.unlink(missing_ok=True)
    safe_paths = safe_paths[: int(max_files)]
    if not safe_paths:
        raise RuntimeError("Instagram returned no usable media files within the configured limits.")

    caption = getattr(media, "caption_text", "") or ""
    if not caption:
        caption_obj = getattr(media, "caption", None)
        caption = getattr(caption_obj, "text", "") or ""
    caption = str(caption)
    source_metadata = _build_source_metadata(media, clean_url, caption, media_type, product_type)
    metadata_path = _write_private_artifact(
        folder / "instagram-source.json",
        json.dumps(source_metadata, ensure_ascii=False, indent=2) + "\n",
    )
    caption_path = _write_private_artifact(folder / "caption.txt", caption)
    _save_client_settings(client, session_path)
    return {
        "username": account_username,
        "caption": caption,
        "hashtags": source_metadata["caption"]["hashtags"],
        "metadataPath": str(metadata_path),
        "captionPath": str(caption_path),
        "sourceMetadata": source_metadata,
        "mediaType": media_type,
        "productType": product_type,
        "code": str(getattr(media, "code", "") or ""),
        "files": [str(item) for item in safe_paths],
    }


def upload_video_with_session(
    session_path: str | Path,
    video_path: str | Path,
    caption: str = "",
    thumbnail_path: str | Path | None = None,
    media_type: str = "feed",
    max_file_size_mb: float = 250,
    *,
    client_factory=None,
    on_publish_start=None,
) -> dict[str, Any]:
    """Publish a local MP4 using the current Python CAA session."""
    from pathlib import Path

    video = _reject_symlink_components(video_path)
    if not video.is_file():
        raise FileNotFoundError("Video file is missing or is not a regular file.")
    if video.suffix.lower() not in {".mp4", ".mov", ".m4v"}:
        raise ValueError("Upload requires an MP4, MOV, or M4V video file.")
    max_bytes = int(float(max_file_size_mb) * 1024 * 1024)
    if video.stat().st_size > max_bytes:
        raise ValueError("Video exceeds the configured maximum upload size.")
    if media_type not in {"feed", "reel"}:
        raise ValueError("Media type must be 'feed' or 'reel'.")

    thumbnail = _reject_symlink_components(thumbnail_path) if thumbnail_path else None
    if thumbnail is None or not thumbnail.is_file():
        raise FileNotFoundError("A generated or supplied JPEG thumbnail is required for video publishing.")
    with thumbnail.open("rb") as handle:
        if handle.read(3) != b"\xff\xd8\xff":
            raise ValueError("Thumbnail must be a JPEG image.")

    client, account_username = _authenticated_client(session_path, client_factory=client_factory)
    if on_publish_start is not None:
        on_publish_start()
    if media_type == "reel":
        media = client.clip_upload(str(video), str(caption or ""), thumbnail=str(thumbnail))
        prefix = "reel"
    else:
        media = client.video_upload(str(video), str(caption or ""), thumbnail=str(thumbnail))
        prefix = "p"
    _save_client_settings(client, session_path)

    code = str(getattr(media, "code", "") or "")
    media_pk = str(getattr(media, "pk", "") or "")
    permalink = f"https://www.instagram.com/{prefix}/{code}/" if code else ""
    return {
        "username": account_username,
        "mediaType": media_type,
        "code": code,
        "mediaPk": media_pk,
        "permalink": permalink,
    }


def logout_session(session_path: str | Path, local_only: bool = False) -> bool:
    """Revoke the active session unless local_only is requested, then remove local settings."""
    target = _reject_symlink_components(session_path)
    if not target.is_file():
        return False
    if not local_only:
        client, _username = _authenticated_client(target)
        client.logout()
    target.unlink(missing_ok=True)
    return True



def get_media_caption_with_session(
    session_path: str | Path, url: str, *, client_factory=None
) -> dict[str, Any]:
    """Read a publication caption via the saved session without downloading media."""
    clean_url = str(url or "").strip()
    if not clean_url.startswith(("https://www.instagram.com/", "https://instagram.com/", "https://m.instagram.com/")):
        raise ValueError("Only HTTPS Instagram publication URLs are supported.")
    client, account_username = _authenticated_client(session_path, client_factory=client_factory)
    media_pk = client.media_pk_from_url(clean_url)
    media = client.media_info(media_pk)
    caption = getattr(media, "caption_text", "") or ""
    if not caption:
        caption = getattr(getattr(media, "caption", None), "text", "") or ""
    _save_client_settings(client, session_path)
    return {"username": account_username, "caption": str(caption)}
