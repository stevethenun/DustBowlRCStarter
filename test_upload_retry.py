"""Server facts the upload page relies on when an interrupted import is retried (in-memory store)."""
import unittest

import test_race_details as base

UPLOAD = {"Content-Type": "application/json", "X-DustBowl-Upload": "1"}
CHOSEN = {"title": "", "track": "Kevin Track Winter", "heats": {
    "0": {"name": "", "category": "2WD Brushed"}, "1": {"name": "", "category": "2WD Brushed"}}}


class UploadRetryContract(unittest.TestCase):
    setUp = base.TestRaceLabels.setUp
    request = base.TestRaceLabels.request
    upload = base.TestRaceLabels.upload
    admin = base.TestRaceLabels.admin

    def test_retried_import_of_unlabeled_export_can_be_labeled_once(self):
        export = {"races": [base.sample_race("Tim TT", 9), base.sample_race("Tim TT", 10)]}
        status, first = self.request("/api/upload", export, headers=UPLOAD)
        self.assertEqual(status, 201)
        stored = dict(self.remote.files)
        status, again = self.request("/api/upload", export, headers=UPLOAD)
        self.assertEqual((status, again["duplicate"], again["file"]), (200, True, first["file"]))
        _, state = self.admin("race-details", first["file"])
        self.assertEqual(state["details"], {})
        self.assertEqual(len(state["raceData"]["races"]), 2)
        status, saved = self.admin("race-details", first["file"], {**CHOSEN, "revision": state["revision"]})
        self.assertEqual(status, 200)
        self.assertEqual(saved["details"]["track"], "Kevin Track Winter")
        # A second save with the old revision is refused rather than overwriting.
        self.assertEqual(self.admin("race-details", first["file"], {**CHOSEN, "revision": state["revision"]})[0], 409)
        self.assertEqual(self.remote.files, stored)

    def test_reimport_after_a_heat_was_removed_reports_fewer_heats(self):
        races = [base.sample_race("Heat A", 18), base.sample_race("Heat B", 19)]
        name = self.upload(*races)
        _, before = self.admin("race-details", name)
        removal = {"scope": "race", "index": 0, "revision": before["revision"]}
        self.assertEqual(self.admin("race-delete", name, removal)[0], 200)
        status, again = self.request("/api/upload", {"races": races}, headers=UPLOAD)
        self.assertEqual((status, again["duplicate"]), (200, True))
        _, state = self.admin("race-details", name)
        self.assertEqual(state["details"], {})
        self.assertEqual(len(state["raceData"]["races"]), 1)


if __name__ == "__main__":
    unittest.main()
