"""Actual HTTP routing, using an in-memory backing archive."""
import base64
import hashlib
import http.client
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode

import hosted
import race_media
from test_race_details import FakeGithub, sample_race, TestRaceLabels


class MediaGithub(FakeGithub):
    def __init__(self):
        super().__init__()
        self.media = {}

    def request(self, path="", method="GET", payload=None, raw=False, missing=False, metadata=False):
        path = path.split("?")[0]
        if not path.startswith("/contents/race-videos/"):
            return super().request(path, method, payload, raw, missing)
        entry = self.media.get(path)
        if method == "PUT":
            assert entry is None
            blob = base64.b64decode(payload["content"])
            self.media[path] = blob, hashlib.sha256(blob).hexdigest()
            return {}
        if method == "DELETE":
            assert entry is not None and payload["sha"] == entry[1]
            del self.media[path]
            return {}
        if entry:
            return entry[0] if raw else {"content": base64.b64encode(entry[0]), "sha": entry[1]}
        files = [{"name": key.rsplit("/", 1)[1], "type": "file"} for key in self.media
                 if key.rsplit("/", 1)[0] == path]
        return files or None


class RaceMediaTests(unittest.TestCase):
    setUp = TestRaceLabels.setUp
    upload = TestRaceLabels.upload
    request = TestRaceLabels.request
    admin = TestRaceLabels.admin

    def start_archive(self):
        remote = MediaGithub()
        p = patch.object(hosted, "github", remote.request)
        p.start()
        self.addCleanup(p.stop)
        race = self.upload(sample_race("First", 19), sample_race("Finale", 20))
        self.race = race
        self.revision = self.admin("race-details", race)[1]["revision"]

    def call_media(self, heat=1, action=None, body=None, content_type=None, auth=True,
                   site="same-origin", clip_id=None, want_bytes=False, window=None):
        query = {"race": self.race, "heat": heat, "revision": self.revision}
        if action:
            query["action"] = action
        if clip_id:
            query["id"] = clip_id
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=30)
        headers = {"Cookie": self.cookie} if auth else {}
        if content_type:
            headers["Content-Type"] = content_type
        if action:
            headers.update({"Sec-Fetch-Site":site, "X-DustBowl-Video":"1"})
        if window:
            headers["Range"] = window
        target = "/api/race-video" if want_bytes else "/api/race-videos"
        c.request("POST" if action else "GET", target + "?" + urlencode(query), body, headers)
        r = c.getresponse()
        body = r.read()
        result = r.status, body if want_bytes else json.loads(body), r.getheader("Content-Range")
        c.close()
        return result

    def test_replay_lifecycle_and_heat_remap(self):
        self.start_archive()
        clip = "dQw4w9WgXcQ"
        save = dict(action="youtube", body=json.dumps({"url":"https://youtu.be/" + clip}).encode(),
                    content_type="application/json")
        self.assertEqual(self.call_media(auth=False)[0], 401)
        self.assertEqual(self.call_media(site="same-site", **save)[0], 403)
        self.assertEqual(self.call_media(**save)[0], 201)
        self.assertEqual(self.call_media(heat=0)[1]["youtube"], None)
        self.assertEqual(self.call_media()[1]["youtube"], clip)
        self.assertEqual(self.call_media(**save)[0], 409)
        self.assertEqual(self.call_media(action="remove-youtube", clip_id="abcdefghijk")[0], 409)
        self.assertEqual(self.admin("race-delete", self.race,
            {"scope":"race","index":0,"revision":self.revision})[0], 200)
        self.assertEqual(self.call_media(heat=0, **save)[0], 409)
        self.revision = self.admin("race-details", self.race)[1]["revision"]
        self.assertEqual(self.call_media(heat=0)[1]["youtube"], clip)
        self.assertEqual(self.call_media(heat=0, action="remove-youtube", clip_id=clip)[0], 200)
        self.assertEqual(self.call_media(heat=0, **save)[0], 201)

    def test_upload_and_seek(self):
        self.start_archive()
        with tempfile.TemporaryDirectory() as d:
            source = Path(d) / "phone.mov"
            try:
                subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=120x160:r=10", "-t", "1", "-c:v", "libx264", "-threads", "1", str(source)], check=True)
            except FileNotFoundError:
                self.skipTest("System ffmpeg needed to generate the fixture.")
            good = source.read_bytes()
        self.assertEqual(self.call_media(action="upload", body=b"text file", content_type="video/mp4")[0], 400)
        status, reply, _ = self.call_media(action="upload", body=good, content_type="video/quicktime")
        self.assertEqual(status, 201, reply)
        ident = reply["id"]
        self.assertEqual(self.call_media()[1]["clips"], [ident])
        self.assertEqual(self.call_media(heat=0, clip_id=ident, want_bytes=True)[0], 404)
        self.assertEqual(self.call_media(auth=False, clip_id=ident, want_bytes=True)[0], 401)
        code, body, content = self.call_media(clip_id=ident, want_bytes=True, window="bytes=0-9")
        self.assertEqual(code, 206)
        self.assertEqual(body[4:8], b"ftyp")
        self.assertRegex(content, r"^bytes 0-9/[0-9]+$")
        self.assertEqual(self.call_media(clip_id=ident, want_bytes=True, window="bytes=99999999-")[0], 416)
        self.assertEqual(self.call_media(action="remove", clip_id=ident)[0], 200)
        self.assertEqual(self.call_media()[1]["clips"], [])

    def test_allowed_links(self):
        for link in ("https://youtu.be/dQw4w9WgXcQ?si=share", "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                     "https://m.youtube.com/shorts/dQw4w9WgXcQ"):
            self.assertEqual(race_media.youtube_id(link), "dQw4w9WgXcQ")
        for link in ("https://fake.example/watch?v=dQw4w9WgXcQ", "https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ",
                     "https://youtube.com/@channel", "javascript:alert(1)", "https://youtube.com@evil.test/watch?v=dQw4w9WgXcQ"):
            with self.assertRaises(ValueError):
                race_media.youtube_id(link)
