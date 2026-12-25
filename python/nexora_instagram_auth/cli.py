from __future__ import annotations

import argparse
import getpass
import os
import platform
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

from .core import (
    default_session_path,
    import_saved_session,
    perform_login,
    read_settings_file,
    safe_error_summary,
    verify_saved_session,
    search_users_with_session,
    search_hashtag_reels_batch_with_session,
    discover_recent_hashtag_reels_with_session,
    list_saved_reels_with_session,
    download_media_with_session,
    upload_video_with_session,
    logout_session,
    get_media_caption_with_session,
    get_user_profile_with_session,
)


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SESSION = default_session_path(PROJECT_ROOT)
PINNED_VERSION = "3.2.26"


def _session_path(value: str | None) -> Path:
    if not value:
        return DEFAULT_SESSION
    candidate = Path(value).expanduser()
    return candidate if candidate.is_absolute() else (PROJECT_ROOT / candidate)


def _diagnose(session_path: Path) -> int:
    try:
        installed = version("instagrapi")
    except PackageNotFoundError:
        installed = "not-installed"

    print("[PYTHON AUTH DIAGNOSTICS]")
    print(f"[ENV] Python: {platform.python_version()} ({sys.platform})")
    print(f"[SDK] instagrapi: {installed} (pinned project version: {PINNED_VERSION})")
    print(f"[SESSION] Python settings file: {'present' if session_path.is_file() else 'absent'}")
    print("[INFO] Diagnostic is offline; it does not contact Instagram or read session contents.")
    if sys.version_info < (3, 11):
        print("[WARNING] Python 3.11 or newer is required.")
        return 1
    if installed == "not-installed":
        print("[MISSING] Install dependencies with: python -m pip install -r python/requirements.txt")
        return 1
    return 0


def _status(session_path: Path) -> int:
    if session_path.is_symlink():
        print("[ERROR] Session path is a symbolic link; refusing to inspect it.")
        return 1
    if not session_path.is_file():
        print(f"[SESSION] No Python session found: {session_path}")
        return 0
    stat = session_path.stat()
    print(f"[SESSION] Python session exists: {session_path}")
    print(f"[SESSION] Size: {stat.st_size} bytes")
    if os.name != "nt":
        mode = stat.st_mode & 0o777
        print(f"[SECURITY] File permissions: {mode:04o}")
        if mode & 0o077:
            print("[WARNING] Session permissions are broader than owner-only.")
    print("[INFO] Session contents were not read or displayed.")
    return 0


def _login(args: argparse.Namespace, session_path: Path) -> int:
    if sys.version_info < (3, 11):
        print("[ERROR] Python 3.11 or newer is required for the pinned instagrapi release.")
        return 1

    username = args.username or os.environ.get("IG_USERNAME") or (
        input("Instagram username: ").strip() if sys.stdin.isatty() else ""
    )
    if not username:
        print("[ERROR] Non-interactive login requires IG_USERNAME or an explicit username argument.")
        return 1

    password = os.environ.get("IG_PASSWORD") or (
        getpass.getpass("Instagram password (input hidden): ") if sys.stdin.isatty() else ""
    )
    if not password:
        print("[ERROR] Non-interactive login requires IG_PASSWORD in the host secret environment.")
        return 1

    verification_code = ""
    if args.two_factor:
        verification_code = os.environ.get("IG_VERIFICATION_CODE", "").strip()
        if not verification_code:
            if not sys.stdin.isatty():
                print("[ERROR] Non-interactive login requires IG_VERIFICATION_CODE in the host secret environment.")
                return 1
            verification_code = getpass.getpass("Instagram 2FA / backup code (input hidden): ").strip()
        if not verification_code:
            print("[ERROR] Two-factor code is empty.")
            return 1

    print("[LOGIN] Starting one authentication flow through instagrapi CAA (Bloks).")
    print("[LOGIN] No blind retry, proxy rotation, or fingerprint override is added by Nexora; instagrapi may follow an explicit CAA_LOGIN_FALLBACK marker returned by Instagram.")
    if args.migrate_app_profile:
        print("[MIGRATION] Updating the saved app version, version code and Bloks hash while retaining device identifiers.")
    try:
        actual_username = perform_login(
            username=username,
            password=password,
            session_path=session_path,
            verification_code=verification_code,
            migrate_app_profile=args.migrate_app_profile,
        )
    except KeyboardInterrupt:
        print("\n[STOP] Login was interrupted. No success is assumed.")
        return 130
    except Exception as error:
        summary = safe_error_summary(error)
        details = [
            f"HTTP {summary['status_code']}" if summary["status_code"] else None,
            summary["error_type"],
            summary["exception_class"],
        ]
        details = " · ".join(part for part in details if part) or "UnknownError"
        if summary["status_code"] == 429 or summary["exception_class"] in {
            "PleaseWaitFewMinutes",
            "RateLimitError",
            "ClientThrottledError",
        }:
            print(f"[RATE LIMIT] Instagram is throttling this attempt. Stop; do not retry now. Safe details: {details}")
        elif summary["exception_class"] in {
            "ChallengeRequired",
            "ChallengeError",
            "ChallengeRedirection",
            "TwoFactorRequired",
        }:
            print(f"[CHALLENGE] Instagram requires additional verification or manual review. Use the official app/site. Safe details: {details}")
        elif summary["error_type"] == "needs_upgrade":
            print(f"[SDK REJECTED] Instagram rejected the current client app profile. Update instagrapi and check --migrate-app-profile when upgrading an older saved profile. Safe details: {details}")
        else:
            print(f"[ERROR] Python CAA login failed. Safe details: {details}")
        print("[SECURITY] Raw exception text, response bodies, cookies, tokens, password and verification codes were not printed.")
        return 1

    print(f"[OK] Python CAA login verified for @{actual_username}.")
    print(f"[OK] Python session saved privately: {session_path}")
    print("[NOTICE] This Python session format is separate from the Node instagram-private-api session.")
    return 0



def _import_session(args: argparse.Namespace, session_path: Path) -> int:
    try:
        imported_path = import_saved_session(
            args.source,
            session_path,
            replace=args.replace,
        )
    except FileExistsError as error:
        print(f"[EXISTS] {error}")
        return 1
    except FileNotFoundError as error:
        print(f"[ERROR] {error}")
        return 1
    except (TypeError, ValueError) as error:
        print(f"[INVALID] {error}")
        return 1

    print("[OK] Existing instagrapi settings copied into Nexora's private Python session store.")
    print(f"[OK] Destination: {imported_path}")
    print("[INFO] Import was offline; Instagram was not contacted and the source file was not changed.")
    print("[NEXT] Run: node src/cli.js auth verify")
    return 0


def _verify(session_path: Path, expected_username: str = '') -> int:
    try:
        username = verify_saved_session(session_path, expected_username=expected_username)
    except FileNotFoundError:
        print(f"[SESSION] No Python session found: {session_path}")
        print("[NEXT] Run: node src/cli.js auth login")
        return 1
    except KeyboardInterrupt:
        print("\n[STOP] Session verification was interrupted.")
        return 130
    except Exception as error:
        summary = safe_error_summary(error)
        details = [
            f"HTTP {summary['status_code']}" if summary["status_code"] else None,
            summary["error_type"],
            summary["exception_class"],
        ]
        details = " · ".join(part for part in details if part) or "UnknownError"
        if summary["status_code"] == 429 or summary["exception_class"] in {
            "PleaseWaitFewMinutes",
            "RateLimitError",
            "ClientThrottledError",
        }:
            print(f"[RATE LIMIT] Session check was throttled. Stop and do not retry now. Safe details: {details}")
        else:
            print(f"[INVALID] Saved Python session could not be verified. Safe details: {details}")
        print("[SECURITY] This check did not call login() and did not send a password.")
        return 1

    print(f"[OK] Existing Python session is valid for @{username}.")
    print("[INFO] The check used account_info() only; no password login was attempted.")
    return 0



def _emit_result(payload: dict) -> None:
    import json
    print("NEXORA_RESULT:" + json.dumps(payload, ensure_ascii=False, separators=(",", ":")))


def _operation_error(error: BaseException, operation: str) -> int:
    summary = safe_error_summary(error)
    details = [
        f"HTTP {summary['status_code']}" if summary["status_code"] else None,
        summary["error_type"],
        summary["exception_class"],
    ]
    safe_details = " · ".join(value for value in details if value) or "UnknownError"
    if summary["status_code"] == 429 or summary["exception_class"] in {
        "PleaseWaitFewMinutes", "RateLimitError", "ClientThrottledError"
    }:
        print(f"[RATE LIMIT] Instagram is throttling {operation}. Stop and do not retry now. Safe details: {safe_details}")
    elif summary["exception_class"] in {"ChallengeRequired", "ChallengeError", "ChallengeRedirection", "TwoFactorRequired"}:
        print(f"[CHALLENGE] Instagram requires manual verification in the official app/site. Safe details: {safe_details}")
    else:
        print(f"[ERROR] {operation} failed. Safe details: {safe_details}")
    print("[SECURITY] Raw exception text, cookies, tokens and session contents were not printed.")
    return 1


def _download(args: argparse.Namespace, session_path: Path) -> int:
    try:
        result = download_media_with_session(
            session_path=session_path,
            url=args.url,
            output_dir=args.directory,
            max_files=args.max_files,
            max_file_size_mb=args.max_size_mb,
            allow_private=args.allow_private,
        )
        _emit_result(result)
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Download interrupted. Partial files, if any, remain in the task directory.")
        return 130
    except Exception as error:
        return _operation_error(error, "authenticated download")


def _search_users(args: argparse.Namespace, session_path: Path) -> int:
    try:
        result = search_users_with_session(session_path, args.query, args.limit)
        _emit_result(result)
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Search interrupted.")
        return 130
    except Exception as error:
        return _operation_error(error, "authenticated account search")



def _search_hashtag_reels(args: argparse.Namespace, session_path: Path) -> int:
    try:
        result = search_hashtag_reels_batch_with_session(
            session_path,
            args.hashtags,
            limit_per_hashtag=args.limit,
            delay_ms=args.delay_ms,
        )
        _emit_result(result)
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Instagram hashtag search interrupted. Do not immediately retry.")
        return 130
    except Exception as error:
        return _operation_error(error, "Instagram hashtag Reel search")



def _discover_recent_hashtag_reels(args: argparse.Namespace, session_path: Path) -> int:
    try:
        result = discover_recent_hashtag_reels_with_session(
            session_path,
            args.hashtags,
            limit_per_hashtag=args.limit,
            max_age_days=args.max_age_days,
            delay_ms=args.delay_ms,
            detail_delay_ms=args.detail_delay_ms,
        )
        _emit_result(result)
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Recent hashtag Reel discovery interrupted. Do not immediately retry.")
        return 130
    except Exception as error:
        return _operation_error(error, "recent hashtag Reel discovery")



def _list_saved_reels(args: argparse.Namespace, session_path: Path) -> int:
    try:
        result = list_saved_reels_with_session(session_path, limit=args.limit)
        _emit_result(result)
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Saved Reel listing interrupted. Do not immediately retry.")
        return 130
    except Exception as error:
        return _operation_error(error, "Instagram saved Reel listing")


def _profile(args: argparse.Namespace, session_path: Path) -> int:
    try:
        _emit_result(get_user_profile_with_session(session_path, args.username))
        return 0
    except KeyboardInterrupt:
        print("\\n[STOP] Profile lookup interrupted.")
        return 130
    except Exception as error:
        return _operation_error(error, "authenticated profile lookup")


def _upload(args: argparse.Namespace, session_path: Path) -> int:
    try:
        result = upload_video_with_session(
            session_path=session_path,
            video_path=args.file,
            caption=args.caption,
            thumbnail_path=args.thumbnail,
            media_type=args.media_type,
            max_file_size_mb=args.max_size_mb,
            on_publish_start=lambda: print("NEXORA_UPLOAD_REQUEST_STARTED", flush=True),
        )
        _emit_result(result)
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Upload interrupted. Check the Instagram profile before retrying because publication status may be ambiguous.")
        return 130
    except Exception as error:
        return _operation_error(error, "video upload")



def _caption(args: argparse.Namespace, session_path: Path) -> int:
    try:
        _emit_result(get_media_caption_with_session(session_path, args.url))
        return 0
    except KeyboardInterrupt:
        print("\n[STOP] Caption lookup interrupted.")
        return 130
    except Exception as error:
        return _operation_error(error, "caption lookup")

def _logout(args: argparse.Namespace, session_path: Path) -> int:
    try:
        removed = logout_session(session_path, local_only=args.local)
        print("[OK] Python session removed." if removed else "[SESSION] No Python session file found.")
        return 0
    except Exception as error:
        return _operation_error(error, "logout")

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Nexora Instagram Python CAA authentication fallback")
    subparsers = parser.add_subparsers(dest="command", required=True)

    login = subparsers.add_parser("login", help="Perform one CAA login attempt")
    login.add_argument("username", nargs="?", help="Instagram username (not a password)")
    login.add_argument("--two-factor", action="store_true", help="Prompt for a current 2FA/backup code before login")
    login.add_argument(
        "--migrate-app-profile",
        action="store_true",
        help="Update an older saved app profile to the supported version and Bloks hash",
    )
    login.add_argument("--session-file", help="Override the private settings file path")

    import_session = subparsers.add_parser(
        "import-session", help="Import an existing instagrapi settings file offline"
    )
    import_session.add_argument("source", help="Path to a local instagrapi settings JSON file")
    import_session.add_argument("--replace", action="store_true", help="Replace an existing Python session")

    verify = subparsers.add_parser("verify", help="Validate a saved session without password login")
    verify.add_argument("--session-file", help="Override the private settings file path")
    verify.add_argument("--username", default="", help="Require a matching saved account identity")

    status = subparsers.add_parser("status", help="Inspect Python session metadata only")
    status.add_argument("--session-file", help="Override the private settings file path")

    diagnose = subparsers.add_parser("diagnose", help="Run offline Python dependency diagnostics")
    diagnose.add_argument("--session-file", help="Override the private settings file path")

    download = subparsers.add_parser("download", help="Download a publication through the saved authenticated session")
    download.add_argument("--url", required=True)
    download.add_argument("--directory", required=True)
    download.add_argument("--max-files", type=int, default=20)
    download.add_argument("--max-size-mb", type=float, default=250)
    download.add_argument("--allow-private", action="store_true")
    download.add_argument("--session-file")

    search_users = subparsers.add_parser("search-users", help="Search Instagram accounts through the saved session")
    search_users.add_argument("--query", required=True)
    search_users.add_argument("--limit", type=int, default=10)
    search_users.add_argument("--session-file")

    search_hashtags = subparsers.add_parser(
        "search-hashtag-reels", help="Search recent Instagram Reels for hashtags through the saved session"
    )
    search_hashtags.add_argument("--hashtags", nargs="+", required=True)
    search_hashtags.add_argument("--limit", type=int, default=8)
    search_hashtags.add_argument("--delay-ms", type=int, default=5000)
    search_hashtags.add_argument("--session-file")

    discover_recent = subparsers.add_parser(
        "discover-recent-hashtag-reels",
        help="Discover recent hashtag Reels and enrich available media metadata (read-only)",
    )
    discover_recent.add_argument("--hashtags", nargs="+", required=True)
    discover_recent.add_argument("--limit", type=int, default=8)
    discover_recent.add_argument("--max-age-days", type=int, default=30)
    discover_recent.add_argument("--delay-ms", type=int, default=5000)
    discover_recent.add_argument("--detail-delay-ms", type=int, default=1000)
    discover_recent.add_argument("--session-file")

    saved_reels = subparsers.add_parser(
        "list-saved-reels",
        help="List Reels saved by the authenticated Instagram account (metadata only)",
    )
    saved_reels.add_argument("--limit", type=int, default=20)
    saved_reels.add_argument("--session-file")

    profile = subparsers.add_parser("profile", help="Read an Instagram profile through the saved session")
    profile.add_argument("username")
    profile.add_argument("--session-file")

    upload = subparsers.add_parser("upload", help="Publish a local video through the saved authenticated session")
    upload.add_argument("--file", required=True)
    upload.add_argument("--caption", default="")
    upload.add_argument("--thumbnail", required=True)
    upload.add_argument("--media-type", choices=("feed", "reel"), default="feed")
    upload.add_argument("--max-size-mb", type=float, default=250)
    upload.add_argument("--session-file")

    caption = subparsers.add_parser("caption", help="Read a media caption using the saved session")
    caption.add_argument("--url", required=True)
    caption.add_argument("--session-file")

    logout = subparsers.add_parser("logout", help="Revoke and remove the saved Python session")
    logout.add_argument("--local", action="store_true", help="Remove local settings without calling Instagram")
    logout.add_argument("--session-file")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    session_path = _session_path(getattr(args, "session_file", None))
    if args.command == "diagnose":
        return _diagnose(session_path)
    if args.command == "status":
        return _status(session_path)
    if args.command == "import-session":
        return _import_session(args, session_path)
    if args.command == "verify":
        return _verify(session_path, args.username)
    if args.command == "login":
        return _login(args, session_path)
    if args.command == "download":
        return _download(args, session_path)
    if args.command == "search-users":
        return _search_users(args, session_path)
    if args.command == "search-hashtag-reels":
        return _search_hashtag_reels(args, session_path)
    if args.command == "discover-recent-hashtag-reels":
        return _discover_recent_hashtag_reels(args, session_path)
    if args.command == "list-saved-reels":
        return _list_saved_reels(args, session_path)
    if args.command == "profile":
        return _profile(args, session_path)
    if args.command == "upload":
        return _upload(args, session_path)
    if args.command == "caption":
        return _caption(args, session_path)
    if args.command == "logout":
        return _logout(args, session_path)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
