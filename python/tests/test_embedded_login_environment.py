from __future__ import annotations

import argparse
import io
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from nexora_instagram_auth.cli import _login


def login_args(*, username="", two_factor=False):
    return argparse.Namespace(
        username=username,
        two_factor=two_factor,
        migrate_app_profile=False,
    )


class EmbeddedLoginEnvironmentTests(unittest.TestCase):
    def test_non_interactive_login_requires_username_and_password_environment(self):
        with patch.dict(os.environ, {}, clear=True), patch("sys.stdin", io.StringIO("")):
            with patch("nexora_instagram_auth.cli.perform_login") as perform_login:
                code = _login(login_args(), Path("/tmp/nexora-embedded-session.json"))

        self.assertEqual(code, 1)
        perform_login.assert_not_called()

    def test_non_interactive_two_factor_login_requires_verification_code_environment(self):
        environment = {
            "IG_USERNAME": "nexora_fixture",
            "IG_PASSWORD": "not-a-real-password",
        }
        with patch.dict(os.environ, environment, clear=True), patch("sys.stdin", io.StringIO("")):
            with patch("nexora_instagram_auth.cli.perform_login") as perform_login:
                code = _login(login_args(two_factor=True), Path("/tmp/nexora-embedded-session.json"))

        self.assertEqual(code, 1)
        perform_login.assert_not_called()

    def test_non_interactive_two_factor_login_uses_host_verification_code(self):
        environment = {
            "IG_USERNAME": "nexora_fixture",
            "IG_PASSWORD": "not-a-real-password",
            "IG_VERIFICATION_CODE": "123456",
        }
        with patch.dict(os.environ, environment, clear=True), patch("sys.stdin", io.StringIO("")):
            with patch("nexora_instagram_auth.cli.perform_login", return_value="nexora_fixture") as perform_login:
                code = _login(login_args(two_factor=True), Path("/tmp/nexora-embedded-session.json"))

        self.assertEqual(code, 0)
        self.assertEqual(perform_login.call_args.kwargs["username"], "nexora_fixture")
        self.assertEqual(perform_login.call_args.kwargs["password"], "not-a-real-password")
        self.assertEqual(perform_login.call_args.kwargs["verification_code"], "123456")


if __name__ == "__main__":
    unittest.main()
