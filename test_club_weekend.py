"""Club schedule and pit board tests with fake GitHub; never touch live data."""
import base64
import hashlib
import http.client
import json
import threading
import unittest
from unittest.mock import patch

import hosted
from test_race_details import FakeGithub


class WeekendGithub(FakeGithub):
    def __init__(self):
        super().__init__()
        self.documents = {}

    def request(self, path="", method="GET", payload=None, raw=False, missing=False):
        file = path.split("?")[0]
        if file in ("/contents/club-schedule.json", "/contents/club-pit-board.json"):
            if method == "GET":
                return self.documents.get(file)
            assert payload.get("sha") == (self.documents.get(file) or {}).get("sha")
            raw = base64.b64decode(payload["content"])
            sha = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
            self.documents[file] = {"content": payload["content"], "sha": sha}
            return {"content": {"sha": sha}}
        return super().request(path, method, payload, raw, missing)


class TestWeekend(unittest.TestCase):
    def setUp(self):
        self.remote = WeekendGithub()
        for p in (patch.object(hosted, "github", self.remote.request),
                  patch.object(hosted, "PASSWORD", "isolated-weekend-test"),
                  patch.object(hosted, "GITHUB_REPO", "test/private"),
                  patch.object(hosted, "GITHUB_TOKEN", "mock")):
            p.start()
            self.addCleanup(p.stop)
        self.server = hosted.ThreadingHTTPServer(("127.0.0.1", 0), hosted.Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.cookie = hosted.SESSION_COOKIE + "=" + hosted.make_session()

    def call(self, path, payload=None, headers=None, sign_in=True, expected=200):
        c = http.client.HTTPConnection("localhost", self.server.server_port, timeout=5)
        options = {"Cookie": self.cookie} if sign_in else {}
        options.update(headers or {})
        c.request("GET" if payload is None else "POST", path,
                  json.dumps(payload).encode() if payload is not None else None, options)
        response = c.getresponse()
        raw = response.read()
        c.close()
        if response.status != expected:
            self.fail((response.status, expected, raw[:500]))
        return json.loads(raw) if response.getheader("Content-Type").startswith("application/json") else raw

    def test_schedule_create_edit_conflict_and_privacy(self):
        path = "/api/club-schedule"
        h = {"X-DustBowl-Schedule":"1", "Content-Type":"application/json"}
        self.call(path, sign_in=False, expected=401)
        self.assertEqual(self.call(path), {"events": [], "revision":"empty"})
        race = {"title":" Saturday Dirt Night ", "date":"2027-01-02", "time":"13:30",
                "location":"Test track", "classes":["2WD Brushed", "Open", "open"], "note":"sign in\nnear pits"}
        self.call(path, {"revision":"empty","event":race}, expected=403)
        self.call(path, {"revision":"empty","event":race}, {**h,"Sec-Fetch-Site":"cross-site"}, expected=403)
        self.call(path, {"revision":"empty","event":{**race,"date":"2027-02-29"}}, h, expected=400)
        saved = self.call(path, {"revision":"empty","event":race}, h)
        event, = saved["events"]
        self.assertEqual(event["title"], "Saturday Dirt Night")
        self.assertEqual(event["classes"], ["2WD Brushed", "Open"])
        self.assertEqual(event["status"], "scheduled")
        self.call(path, {"revision":"empty","event":event}, h, expected=409)
        result = self.call(path, {"revision":saved["revision"],"event":{**event,"status":"rainout"}}, h)
        self.assertEqual(result["events"][0]["id"], event["id"])
        self.assertEqual(result["events"][0]["status"], "rainout")
        self.assertEqual(self.call(path), result)
        self.assertEqual(self.remote.files, {})

    def test_pit_board_saved_independently(self):
        path = "/api/pit-board"
        h = {"X-DustBowl-Pit":"1", "Content-Type":"application/json"}
        self.assertEqual(self.call(path)["board"]["now"], "")
        board = {"now": "Brushed A Main", "next": "Open B Main", "note":"Bring cars to staging"}
        self.call(path, {"revision":"empty","board":{**board,"updated":"fake"}}, h, expected=400)
        result = self.call(path, {"revision":"empty","board":board}, h)
        self.assertEqual(result["board"]["now"], board["now"])
        self.assertIn("T", result["board"]["updated"])
        self.call(path, {"revision":"empty","board":board}, h, expected=409)
        self.assertEqual(self.call(path), result)
        self.assertEqual(self.call("/api/club-schedule")["events"], [])

if __name__ == "__main__":
    unittest.main()
