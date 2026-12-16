from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from nexora_instagram_auth.cli import main


class InstagramHashtagSearchCliTests(unittest.TestCase):
    def test_cli_emits_structured_results_for_one_multi_hashtag_request(self):
        payload = {
            "username": "nexora_owner",
            "hashtags": [
                {"hashtag": "#robotic", "results": []},
                {"hashtag": "#engine", "results": []},
            ],
        }
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as temp:
            session = Path(temp) / "session.json"
            with patch(
                "nexora_instagram_auth.cli.search_hashtag_reels_batch_with_session",
                return_value=payload,
            ) as search:
                with contextlib.redirect_stdout(output):
                    status = main([
                        "search-hashtag-reels",
                        "--hashtags", "#robotic", "#engine",
                        "--limit", "5",
                        "--delay-ms", "5000",
                        "--session-file", str(session),
                    ])

        self.assertEqual(status, 0)
        line = next(line for line in output.getvalue().splitlines() if line.startswith("NEXORA_RESULT:"))
        self.assertEqual(json.loads(line.removeprefix("NEXORA_RESULT:")), payload)
        search.assert_called_once()
        self.assertEqual(search.call_args.args[1], ["#robotic", "#engine"])
        self.assertEqual(search.call_args.kwargs["limit_per_hashtag"], 5)
        self.assertEqual(search.call_args.kwargs["delay_ms"], 5000)


if __name__ == "__main__":
    unittest.main()
