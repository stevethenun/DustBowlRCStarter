"""Regression tests for the in-memory race day program shared with spectators."""
import copy
import http.client
import json
import threading
import unittest
from unittest.mock import patch
import hosted
import race_program

PROGRAM = {"version": 1, "id": "3f0c2b1e-5c3a-4bfa-9a57-1c2d3e4f5a6b", "created": "2026-12-12T15:00:00.000Z",
           "classes": [{"id": "c1", "name": "2WD Brushed", "racers": ["Tim", "Kelly", "Sam", "Jo", "Lee"],
                        "format": {"size": 4, "rounds": 3, "qualifyMinutes": 5, "mainMinutes": 6, "bumps": 0}}],
           "results": {"c1:q1.1": {"source": "lapmonitor", "ref": "7ee81120-ff54-4883-ad0e-6e769cf58d8b",
                                   "at": "2026-12-12T09:15:00.000-06:00", "drivers": [
                                       {"name": "Kelly", "laps": 19, "totalMs": 301400, "bestMs": 15100},
                                       {"name": "Tim", "laps": 18, "totalMs": 302000, "bestMs": None}]}}}


class RaceProgramTests(unittest.TestCase):
    def setUp(self):
        for p in (patch.object(hosted, "PASSWORD", "isolated-program-test"),
                  patch.object(race_program, "STATE", None), patch.object(race_program, "TOKEN", None)):
            p.start()
            self.addCleanup(p.stop)
        server = hosted.ThreadingHTTPServer(("127.0.0.1", 0), hosted.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def request(self, payload=None, *, status=200, auth=True, headers=None, raw=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            sent = {"X-DustBowl-Program": "1", "Content-Type": "application/json", **(headers or {})}
            if auth:
                sent["Cookie"] = hosted.SESSION_COOKIE + "=" + hosted.make_session()
            body = raw if raw is not None else (json.dumps(payload).encode() if payload is not None else None)
            c.request("GET" if body is None else "POST", "/api/race-program", body, sent)
            r = c.getresponse()
            value = json.loads(r.read())
            self.assertEqual(r.status, status, value)
            return value
        finally:
            c.close()

    def publish(self, program=PROGRAM, status=200, **extra):
        return self.request({"action": "publish", "program": program, **extra}, status=status)

    def test_share_watch_replace_and_stop(self):
        self.request(auth=False, status=401)
        self.assertIsNone(self.request()["program"])
        self.request({"action": "publish", "program": PROGRAM}, headers={"Sec-Fetch-Site": "cross-site"}, status=403)
        self.request({"action": "publish", "program": PROGRAM}, headers={"X-DustBowl-Program": "0"}, status=403)
        shared = self.publish()
        watched = self.request()
        self.assertNotIn("id", watched["program"], "spectators don't get the console's program id")
        self.assertNotIn("token", watched)
        self.assertEqual(watched["program"]["classes"], PROGRAM["classes"])
        self.assertEqual(watched["program"]["results"], PROGRAM["results"])

        later = copy.deepcopy(PROGRAM)
        later["results"]["c1:q1.2"] = {"source": "manual", "at": "", "drivers": [{"name": "Jo", "laps": 17, "totalMs": 300900, "bestMs": None}]}
        self.assertEqual(self.publish(later, token=shared["token"])["token"], shared["token"])
        self.assertIn("c1:q1.2", self.request()["program"]["results"])

        other = {**PROGRAM, "id": "a0000000-0000-4000-8000-000000000001", "results": {}}
        self.assertIn("different race day program", self.publish(other, status=409)["error"])
        self.publish(other, token="not-the-token", status=409)
        replaced = self.publish(other, replace=True)
        self.assertNotEqual(replaced["token"], shared["token"])
        self.assertEqual(self.request()["program"]["results"], {})
        self.publish(later, token=shared["token"], status=409)
        self.request({"action": "clear", "token": shared["token"]}, status=409)
        self.assertTrue(self.request({"action": "clear", "token": replaced["token"]})["cleared"])
        self.assertIsNone(self.request()["program"])
        self.assertNotEqual(self.publish(later, token=shared["token"])["token"], shared["token"],
                            "with nothing shared, the next console simply takes over")

    def test_rejects_programs_that_do_not_fit(self):
        def broken(change):
            program = copy.deepcopy(PROGRAM)
            change(program)
            return program
        cases = [
            (lambda p: p["classes"][0]["format"].update(size=11), "Invalid class format."),
            (lambda p: p["classes"][0]["format"].update(bumps=4), "Invalid class format."),
            (lambda p: p["classes"][0].update(racers=["Tim", "tim"]), "Class names and racer names must be unique."),
            (lambda p: p["classes"][0].update(racers=[]), "Each class needs 1–40 racers."),
            (lambda p: p["classes"][0].update(name="Bad\u0007"), "Class name must be plain text."),
            (lambda p: p["classes"].append({**p["classes"][0], "id": "c2"}), "Class names and racer names must be unique."),
            (lambda p: p["results"].update({"c9:mA": {"source": "manual", "drivers": []}}), "Invalid result."),
            (lambda p: p["results"]["c1:q1.1"]["drivers"][0].update(laps=-1), "Invalid laps."),
            (lambda p: p["results"]["c1:q1.1"].update(source="guess"), "Invalid result."),
            (lambda p: p["results"]["c1:q1.1"].update(ref="../etc"), "Invalid result reference."),
            (lambda p: p.update(id="x"), "Invalid program id."),
            (lambda p: p.update(version=2), "Send a race day program."),
        ]
        for change, message in cases:
            with self.subTest(message=message):
                self.assertEqual(self.publish(broken(change), status=400)["error"], message)
        self.request(raw=b"{" + b" " * race_program.MAX_BODY + b"}", status=413)
        self.request({"action": "rename"}, status=400)
        self.assertIsNone(self.request()["program"], "nothing is shared after a rejected update")

    def test_a_shared_program_expires_after_a_race_day(self):
        self.publish()
        with patch.object(race_program, "now_ms", return_value=race_program.now_ms() + race_program.RETENTION_MS + 1):
            self.assertIsNone(self.request()["program"])


if __name__ == "__main__":
    unittest.main()
