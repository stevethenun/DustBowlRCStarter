"""Regression tests for the in-memory live practice scoreboard."""
import http.client
import json
import threading
import unittest
from unittest.mock import patch
import hosted
import live_race


class LiveRaceTests(unittest.TestCase):
    def setUp(self):
        for p in (patch.object(hosted, "PASSWORD", "isolated-live-test"),
                  patch.object(live_race, "STATE", None),
                  patch.object(live_race, "CONTROL", None),
                  patch.object(live_race, "CONTROL_TIME", 0)):
            p.start()
            self.addCleanup(p.stop)
        server = hosted.ThreadingHTTPServer(("127.0.0.1", 0), hosted.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def request(self, payload=None, *, status=200, auth=True, unsafe=False):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            headers = {"X-DustBowl-Live":"1","Content-Type":"application/json"}
            if auth:
                headers["Cookie"] = hosted.SESSION_COOKIE + "=" + hosted.make_session()
            if unsafe:
                headers["Sec-Fetch-Site"] = "cross-site"
            c.request("GET" if payload is None else "POST", "/api/live-race",
                      json.dumps(payload).encode() if payload is not None else None, headers)
            r = c.getresponse()
            value = json.loads(r.read())
            self.assertEqual(r.status, status, value)
            return value
        finally:
            c.close()

    def claim(self):
        return self.request({"action":"claim","title":"Club Practice","category":"Open",
                             "mode":"manual","durationMs":60_000})

    @staticmethod
    def snapshot(claim, state="running"):
        return {"action":"publish","id":claim["race"]["id"],"token":claim["token"],"snapshot":
                {"state":state,"elapsedMs":32_000,"remainingMs":28_000,"standings":[
                    {"name":"Moe","laps":1,"bestMs":30_000,"lastMs":30_000,"totalMs":30_000},
                    {"name":"Sam","laps":2,"bestMs":15_000,"lastMs":15_000,"totalMs":31_000}]}}

    def test_publish_and_watch(self):
        self.assertIsNone(self.request()["race"])
        self.request(auth=False,status=401)
        self.request({"action":"claim"}, unsafe=True, status=403)
        claim = self.claim()
        self.assertNotIn("token",self.request())
        self.request({"action":"claim","title":"New","mode":"demo","durationMs":60_000},status=409)
        update = self.snapshot(claim)
        self.request({**update,"token":"wrong"},status=409)
        bad = {**update["snapshot"], "remainingMs":9999}
        self.request({**update,"snapshot":bad},status=400)
        public = self.request(update)
        self.assertEqual([x["name"] for x in public["race"]["standings"]], ["Sam","Moe"])
        self.assertEqual(self.request()["race"], public["race"])
        result = self.request(self.snapshot(claim,"finished"))
        self.assertEqual(result["race"]["state"], "finished")
        self.request(self.snapshot(claim),status=409)
        self.assertNotEqual(self.claim()["race"]["id"],claim["race"]["id"])

    def test_lost_connection_is_not_a_running_heat(self):
        claim = self.claim()
        with patch.object(live_race, "CONTROL_TIME", live_race.CONTROL_TIME - 46):
            race = self.request()["race"]
            self.assertEqual(race["state"], "aborted")
            self.assertEqual(race["endReason"], "connection_lost")
        self.request(self.snapshot(claim), status=409)


if __name__ == "__main__":
    unittest.main()
