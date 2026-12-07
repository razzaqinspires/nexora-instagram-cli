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

    username = args.username or os.environ.get("IG_USERNAME") or input("Instagram username: ").strip()
    password = os.environ.get("IG_PASSWORD") or getpass.getpass("Instagram password (input hidden): ")
    if not password:
        print("[ERROR] Password is empty.")
        return 1

    verification_code = ""
    if args.two_factor:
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
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
