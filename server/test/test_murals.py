import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import save_parser_bridge as bridge
import socialposts
import featurelib


class MuralTests(unittest.TestCase):
    def test_completion_requires_final_post(self):
        clues = [0x162FD921, 0xE44A767B, 0x60116E03, 0x3CFDA7DC, 0x87CFBD83]
        for state in ("started", "done"):
            progress = {}
            with patch.object(featurelib, "Save"), \
                 patch.object(socialposts, "read", return_value={"events": [{"key": "collab1010", "state": state}]}), \
                 patch.object(socialposts, "_posts", return_value=(None, clues)), \
                 patch.object(socialposts, "_post_id", side_effect=lambda text, pid: pid):
                bridge.add_mural_progress(progress, b"")
            self.assertEqual(progress["muralsFoundCount"], 5)
            self.assertEqual(progress["murals1010Completed"], state == "done")


if __name__ == "__main__":
    unittest.main()
