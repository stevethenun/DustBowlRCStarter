"""Regression tests with an in-memory GitHub store (no network or production writes)."""
import base64
import copy
import hashlib
import http.client
import json
import threading
import unittest
from unittest.mock import patch

import hosted


def sample_race(name, hour):
    return {"name": name, "date": f"2026-12-05T{hour:02}:00:00-06:00",
            "duration": 2, "durationType": "laps", "drivers": [
                {"name": "Test Driver", "transponderId": 321, "laps": [
                    {"kind": "normal", "endTimestamp": t} for t in (2000, 32000, 63000)]}]}


class FakeGithub:
    def __init__(self):
        self.catalog = None
        self.files = {}

    def request(self, path="", method="GET", payload=None, raw=False, missing=False):
        name = path.split("?")[0]
        if not name:
            return {"private": True}
        if name == hosted.DETAILS_PATH:
            if method == "PUT":
                assert payload.get("sha") == (self.catalog or {}).get("sha")
                content = base64.b64decode(payload["content"])
                self.catalog = {"content":payload["content"], "sha":hashlib.sha256(content).hexdigest()}
            return copy.deepcopy(self.catalog)
        if name == "/contents/race-results":
            return [{"type":"file", "name": f} for f in self.files]
        if name.startswith("/contents/race-results/"):
            file = name.rsplit("/", 1)[-1]
            if method == "PUT":
                self.files[file] = base64.b64decode(payload["content"])
                return {}
            return self.files.get(file)
        raise AssertionError(path)


class TestRaceLabels(unittest.TestCase):
    def setUp(self):
        self.remote = FakeGithub()
        for p in (patch.object(hosted, "github", self.remote.request),
                  patch.object(hosted, "PASSWORD", "local-test-key"),
                  patch.object(hosted, "GITHUB_REPO", "test/archive"),
                  patch.object(hosted, "GITHUB_TOKEN", "mock")):
            p.start()
            self.addCleanup(p.stop)
        self.server = hosted.ThreadingHTTPServer(("127.0.0.1", 0), hosted.Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.cookie = hosted.SESSION_COOKIE + "=" + hosted.make_session()

    def request(self, path, body=None, auth=True, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        opts = {"Cookie":self.cookie} if auth else {}
        opts.update(headers or {})
        c.request("POST" if body is not None else "GET", path,
                  json.dumps(body).encode() if body is not None else None, opts)
        r = c.getresponse()
        result = r.status, json.loads(r.read())
        c.close()
        return result

    def test_full_flow(self):
        export = {"races":[sample_race("Export Heat 1", 19), sample_race("Export Heat 2", 20)]}
        upload = {"Content-Type":"application/json","X-DustBowl-Upload":"1"}
        status, result = self.request("/api/upload", export, headers=upload)
        self.assertEqual(status, 201)
        n = result["file"]
        original = self.remote.files[n]
        endpoint = "/api/race-details?file=" + n
        self.assertEqual(self.request(endpoint, auth=False)[0], 401)
        self.assertEqual(self.request(endpoint, {})[0], 403)
        _, state = self.request(endpoint)
        meta_headers = {"Content-Type":"application/json","X-DustBowl-Details":"1"}
        labels = {"title":" Saturday   Dirt Night ", "heats":{
            "0":{"name":"Brushed Main","category":"2WD Brushed"},
            "1":{"name":"Open Main","category":"Open"}}, "revision":state["revision"]}
        self.assertEqual(self.request(endpoint, {**labels,"heats":{"2":{"category":"Open"}}}, headers=meta_headers)[0], 400)
        status, saved = self.request(endpoint, labels, headers=meta_headers)
        self.assertEqual(status, 200)
        self.assertEqual(saved["details"]["title"], "Saturday Dirt Night")
        self.assertEqual(self.request(endpoint, labels, headers=meta_headers)[0], 409)
        _, index = self.request("/data/races.json")
        row = next(r for r in index if r["file"] == n)
        self.assertEqual(row["title"], "Saturday Dirt Night")
        self.assertEqual(row["classes"], ["2WD Brushed","Open"])
        self.assertEqual(self.request("/api/upload", export, headers=upload)[0], 200)
        self.assertEqual(self.remote.files[n], original)
        self.assertEqual(self.request("/data/results/"+n)[1], export)
        cleared = self.request(endpoint, {"title":"","heats":{},"revision":saved["revision"]}, headers=meta_headers)
        self.assertEqual(cleared[1]["details"], {})
        self.assertEqual(self.remote.files[n], original)

if __name__ == "__main__":
    unittest.main()
