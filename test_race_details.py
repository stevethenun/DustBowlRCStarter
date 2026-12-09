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
        if name.startswith("/git/trees/"):
            return {"truncated": False, "tree": [{"type": "blob", "path": "race-results/" + f} for f in self.files]}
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

    def upload(self, *races):
        status, payload = self.request("/api/upload", {"races":list(races)}, headers={
            "Content-Type":"application/json", "X-DustBowl-Upload":"1"})
        self.assertEqual(status, 201)
        return payload["file"]

    def admin(self, action, name, body=None, auth=True, origin=None):
        headers = {"Content-Type":"application/json",
                   "X-DustBowl-Delete" if action == "race-delete" else "X-DustBowl-Details":"1"}
        if origin:
            headers["Sec-Fetch-Site"] = origin
        return self.request(f"/api/{action}?file={name}" + ("&results=1" if action == "race-details" else ""),
                            body, auth=auth, headers=headers)

    def test_removing_one_race_retains_raw_results_and_right_labels(self):
        export = [sample_race("First", 18), sample_race("Second", 19), sample_race("Third", 20)]
        name = self.upload(*export)
        original = self.remote.files[name]
        _, before = self.admin("race-details", name)
        details = {"title":"Practice", "heats":{"0":{"name":"Keep First","category":"Open"},
            "1":{"name":"Remove Second","category":"Removed Class"},"2":{"name":"Keep Third","category":"2WD"}}, "revision":before["revision"]}
        _, saved = self.admin("race-details", name, details)
        req = {"scope":"race","index":1,"revision":saved["revision"]}
        self.assertEqual(self.admin("race-delete", name, req, auth=False)[0], 401)
        self.assertEqual(self.admin("race-delete", name, req, origin="cross-site")[0], 403)
        self.assertEqual(self.admin("race-delete", name, req, origin="same-site")[0], 403)
        self.assertEqual(self.request("/api/race-delete?file="+name, req)[0], 403)
        self.assertEqual(self.admin("race-delete", name, {**req,"index":True})[0], 400)
        self.assertEqual(self.admin("race-delete", name, req), (200,{"remaining":2,"entryDeleted":False}))
        self.assertEqual(self.admin("race-delete", name, req)[0],409)
        status, after = self.admin("race-details", name)
        self.assertEqual(status, 200)
        self.assertEqual(after["raceData"]["races"], [export[0],export[2]])
        self.assertEqual(after["details"]["heats"]["1"]["name"], "Keep Third")
        self.assertEqual(self.request("/data/results/"+name)[1]["races"],[export[0],export[2]])
        self.assertEqual(self.remote.files[name], original)
        row = next(r for r in self.request("/data/races.json")[1] if r["file"] == name)
        self.assertNotIn("Removed Class",row["classes"])
        self.assertNotIn("Remove Second",row["heatNames"])
        status, edited = self.admin("race-details", name, {"title":"Practice","heats":{
             "1":{"name":"Third after edit","category":"Open"}}, "revision":after["revision"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.admin("race-details",name)[1]["details"]["heats"]["1"]["name"],"Third after edit")
        self.assertEqual(self.admin("race-delete",name,{"scope":"race","index":0,"revision":edited["revision"]})[0],200)
        _, final = self.admin("race-details",name)
        self.assertEqual(self.admin("race-delete",name,{"scope":"race","index":0,"revision":final["revision"]})[1]["entryDeleted"],True)
        self.assertEqual(self.request("/data/results/"+name)[0],404)
        self.assertNotIn(name,[r["file"] for r in self.request("/data/races.json")[1]])
        restored = self.upload(*export)
        self.assertEqual(restored, name)
        self.assertEqual(self.request("/data/results/"+name)[1]["races"], export)
        self.assertEqual(self.admin("race-details", name)[1]["details"], {})
        self.assertEqual(self.remote.files[name], original)

    def test_removing_whole_day_keeps_other_dates_and_waits_for_current_confirmation(self):
        a = self.upload(sample_race("Morning", 9))
        b = self.upload(sample_race("Evening", 19))
        c = self.upload({**sample_race("Other day", 20),"date":"2026-12-06T20:00:00-06:00"})
        _, before = self.admin("race-delete",a)
        self.assertEqual(before["entries"],2)
        d = self.upload(sample_race("Late",21))
        stale = {"scope":"day","date":before["date"],"revision":before["revision"]}
        self.assertEqual(self.admin("race-delete",a,stale)[0],409)
        _, plan = self.admin("race-delete",a)
        self.assertEqual(self.admin("race-delete",a,{"scope":"day","date":plan["date"],"revision":plan["revision"]})[1]["entries"],3)
        for name in (a,b,d):
            self.assertEqual(self.request("/data/results/"+name)[0],404)
            self.assertIn(name,self.remote.files)
        self.assertEqual(self.request("/data/results/"+c)[0],200)
        remaining = [r["file"] for r in self.request("/data/races.json")[1]]
        self.assertIn(c,remaining)
        self.assertIn("2026-07-04.json",remaining)

    def test_reimport_identical_single_races_after_deleting_day(self):
        first, second = sample_race("Tim laps", 18), sample_race("Open main", 19)
        a, b = self.upload(first), self.upload(second)
        originals = self.remote.files.copy()
        _, before = self.admin("race-details", a)
        _, plan = self.admin("race-delete", a)
        day = {"scope":"day","date":plan["date"],"revision":plan["revision"]}
        self.assertEqual(self.admin("race-delete", a, day)[0], 200)
        self.assertEqual(self.upload(first), a)
        self.assertEqual(self.request("/data/results/" + b)[0], 404)
        _, fresh = self.admin("race-details", a)
        self.assertNotEqual(fresh["revision"], before["revision"])
        self.assertEqual(self.admin("race-delete", a, {"scope":"race","index":0,"revision":before["revision"]})[0], 409)
        _, edited = self.admin("race-details", a, {"title":"", "heats":{
            "0":{"name":"Tim laps","category":"Open"}}, "revision":fresh["revision"]})
        self.assertEqual(edited["details"]["heats"]["0"], {"name":"Tim laps","category":"Open"})
        self.assertEqual(self.upload(second), b)
        self.assertEqual(self.admin("race-delete", a, day)[0], 409)
        self.assertEqual(self.request("/data/results/" + a)[1]["races"], [first])
        self.assertEqual(self.request("/data/results/" + b)[1]["races"], [second])
        self.assertEqual(self.remote.files, originals)
        duplicate = self.request("/api/upload", {"races":[first]}, headers={
            "Content-Type":"application/json","X-DustBowl-Upload":"1"})
        self.assertEqual(duplicate[0], 200)
        self.assertTrue(duplicate[1]["duplicate"])
        self.assertEqual(self.admin("race-details", a)[1]["details"], edited["details"])

    def test_duplicate_of_partially_removed_export_does_not_restore_heats(self):
        first, second = sample_race("Heat A", 18), sample_race("Heat B", 19)
        name = self.upload(first, second)
        _, before = self.admin("race-details", name)
        self.assertEqual(self.admin("race-delete", name, {"scope":"race","index":0,"revision":before["revision"]})[0], 200)
        duplicate = self.request("/api/upload", {"races":[first, second]}, headers={
            "Content-Type":"application/json","X-DustBowl-Upload":"1"})
        self.assertEqual(duplicate[0], 200)
        self.assertTrue(duplicate[1]["duplicate"])
        self.assertEqual(self.request("/data/results/" + name)[1]["races"], [second])
        solo = self.upload(first)
        self.assertEqual(self.request("/data/results/" + solo)[1]["races"], [first])

    def test_bundled_races_can_be_removed_without_editing_source(self):
        name = "2026-07-04.json"
        _, plan = self.admin("race-delete", name)
        self.assertEqual(self.admin("race-delete",name,{"scope":"day","date":plan["date"],"revision":plan["revision"]})[0],200)
        self.assertEqual(self.request("/data/results/"+name)[0],404)
        self.assertEqual(self.request("/data/results/2026-07-05.json")[0],200)
        self.assertTrue((hosted.ROOT/"data"/"results"/name).is_file())

    def test_more_than_one_thousand_uploads_can_be_listed(self):
        for i in range(1105):
            self.remote.files[f"2026-12-05--Club--{i:032x}.json"] = b"{}"
        status, rows = self.request("/data/races.json")
        self.assertEqual(status,200)
        self.assertEqual(len(rows),1107)

    def test_track_records_across_days_and_edits(self):
        def race(name, date, *drivers):
            return {**sample_race(name, 19), "date":date+"T19:00:00-06:00",
                    "drivers":[{"name":driver, "laps":[{"endTimestamp":stamp} for stamp in stamps]}
                               for driver, stamps in drivers]}

        tim = race("Tim's laps", "2026-10-11",
                   ("mechtim", [1200, 29580, 29580, 59580]), ("launch only", [25,25]))
        kelly = race("Kelly's laps", "2026-10-11", ("gearhead", [2000,32110]))
        later = race("Open practice", "2026-10-12", ("MechTim", [7000,36000]), ("Sparky", [9000,39110]))
        faster = race("Different layout", "2026-10-13", ("gearhead", [1000,23000]))
        untagged = race("Unknown track", "2026-10-14", ("gearhead", [1000,21000]))
        first = self.upload(tim, kelly)
        night = self.upload(later)
        alternate = self.upload(faster)
        self.upload(untagged)
        originals = self.remote.files.copy()

        def tag(file, track, classes):
            before = self.admin("race-details",file)[1]
            status, saved = self.admin("race-details",file,{"track":track,"revision":before["revision"],
                "heats":{str(i):{"category":label} for i,label in enumerate(classes)}})
            self.assertEqual(status, 200)
            return saved

        self.assertEqual(self.request("/api/track-records", auth=False)[0], 401)
        self.assertEqual(self.request("/api/track-records")[0], 400)
        first_state = tag(first, "  Kevin   Track ", ["Open", "Open"])
        self.assertEqual(first_state["details"]["track"], "Kevin Track")
        tag(night, "kevin track", ["OPEN"])
        tag(alternate, "Kevin Track Fall", ["Open"])
        board = "/api/track-records?track=Kevin+Track"
        classes = self.request(board)[1]["classes"]
        self.assertEqual([(r["name"],r["milliseconds"],r["rank"]) for r in classes[0]["standings"]],
                         [("mechtim",28380,1),("gearhead",30110,2),("Sparky",30110,2)])
        self.assertEqual(self.request(board+"+Fall")[1]["classes"][0]["standings"][0]["milliseconds"], 22000)
        index = self.request("/data/races.json")[1]
        self.assertEqual(next(row["track"] for row in index if row["file"] == first), "Kevin Track")
        self.assertNotIn("track", next(row for row in index if row["title"] == "Unknown track"))

        self.assertEqual(self.admin("race-delete",first,{"scope":"race","index":0,"revision":first_state["revision"]})[0], 200)
        rows = self.request(board)[1]["classes"][0]["standings"]
        self.assertEqual(rows[0]["milliseconds"], 29000)
        self.assertEqual(next(row["heat"] for row in rows if row["name"] == "gearhead"), 0)
        status, legacy = self.admin("race-details",first,{"revision":self.admin("race-details",first)[1]["revision"],
            "title":"Kelly's renamed run","heats":{"0":{"category":"2WD Brushed"}}})
        self.assertEqual(status, 200)
        self.assertEqual(legacy["details"]["track"], "Kevin Track")
        self.assertEqual({c["category"].lower() for c in self.request(board)[1]["classes"]}, {"2wd brushed","open"})
        tag(first, "", ["2WD Brushed"])
        self.assertEqual(len(self.request(board)[1]["classes"]), 1)
        self.assertEqual(self.remote.files, originals)

if __name__ == "__main__":
    unittest.main()
