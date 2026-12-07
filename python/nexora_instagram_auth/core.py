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
