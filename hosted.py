import base64
import datetime
import hashlib
import hmac
import json
import math
import os
import re
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("DATA_DIR", "/var/data"))
DATA.mkdir(parents=True, exist_ok=True)
DB = DATA / "races.sqlite3"
MAX_UPLOAD = 8 * 1024 * 1024
PASSWORD = os.environ.get("CLUB_PASSWORD", "")
USERNAME = os.environ.get("CLUB_USERNAME", "dustbowl")
FILE_RE = re.compile(r"^[A-Za-z0-9_-]+\.json$")
MIME = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".svg":"image/svg+xml",".webp":"image/webp",".ico":"image/x-icon"}

def connect():
    con = sqlite3.connect(DB, timeout=15)
    con.execute("CREATE TABLE IF NOT EXISTS races (file TEXT PRIMARY KEY, date TEXT NOT NULL, title TEXT NOT NULL, payload TEXT NOT NULL, digest TEXT NOT NULL UNIQUE)")
    return con

def load_index():
    original = json.loads((ROOT / "data/races.json").read_text(encoding="utf-8-sig"))
    with connect() as con:
        rows = con.execute("SELECT file,date,title FROM races").fetchall()
    return sorted(original + [dict(file=f,date=d,title=t) for f,d,t in rows], key=lambda r:r["date"], reverse=True)

def parse_upload(body):
    obj = json.loads(body.decode("utf-8-sig"))
    if not isinstance(obj, dict):
        raise ValueError("Expected a LapMonitor JSON object.")
    races = obj.get("races")
    if not isinstance(races, list) or not races or len(races) > 500:
        raise ValueError("Expected a non-empty races array (maximum 500 races).")
    for race in races:
        if not isinstance(race, dict) or not isinstance(race.get("drivers"), list):
            raise ValueError("Each race needs a drivers array.")
        if not isinstance(race.get("name"), str) or not isinstance(race.get("date"), str):
            raise ValueError("Each race needs a name and date.")
        datetime.datetime.fromisoformat(race["date"].replace("Z", "+00:00"))
        for driver in race["drivers"]:
            if not isinstance(driver, dict) or not isinstance(driver.get("laps"), list):
                raise ValueError("Each driver needs a laps array.")
            if len(driver["laps"]) > 10000:
                raise ValueError("Too many laps for one driver.")
            for lap in driver["laps"]:
                if not isinstance(lap, dict):
                    raise ValueError("Invalid lap record.")
                stamp = lap.get("endTimestamp")
                if type(stamp) not in (int, float) or not math.isfinite(stamp) or stamp < 0:
                    raise ValueError("Invalid lap timestamp.")
                if "kind" in lap and not isinstance(lap["kind"], str):
                    raise ValueError("Invalid lap type.")
    payload = json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False)
    digest = hashlib.sha256(payload.encode()).hexdigest()
    day = races[0]["date"][:10]
    title = races[0]["name"][:120] or "Race day"
    return day + "-" + digest[:16] + ".json", day, title, payload, digest

class Handler(BaseHTTPRequestHandler):
    def send_data(self, status, body, mime="application/json; charset=utf-8", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        if extra:
            for k,v in extra.items():
                self.send_header(k,v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def reply(self,status,obj):
        self.send_data(status,json.dumps(obj).encode())

    def auth(self):
        if not PASSWORD:
            self.reply(503, {"error":"Club password is not configured."})
            return False
        expected = "Basic " + base64.b64encode((USERNAME + ":" + PASSWORD).encode()).decode()
        if hmac.compare_digest(self.headers.get("Authorization", "").encode(), expected.encode()):
            return True
        self.send_data(401,b"Sign in with the club credentials.","text/plain; charset=utf-8",{"WWW-Authenticate":'Basic realm="Dust Bowl RC", charset="UTF-8"'})
        return False

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/health":
            try:
                with connect() as con:
                    con.execute("SELECT 1")
                self.reply(200,{"status":"ok"})
            except sqlite3.Error:
                self.reply(503,{"status":"database unavailable"})
            return
        if not self.auth():
            return
        if path == "/data/races.json":
            self.reply(200,load_index())
            return
        if path.startswith("/data/results/"):
            name = path.rsplit("/",1)[-1]
            if not FILE_RE.fullmatch(name):
                self.reply(404,{"error":"Not found"})
                return
            with connect() as con:
                row=con.execute("SELECT payload FROM races WHERE file=?",(name,)).fetchone()
            if row:
                self.send_data(200,row[0].encode())
                return
        if path == "/":
            path = "/index.html"
        allowed = path in ("/index.html","/raceday.html","/upload.html") or path.startswith(("/styles/","/js/","/images/","/data/results/"))
        target = (ROOT / path.lstrip("/")).resolve()
        if not allowed or ROOT not in target.parents or target.suffix.lower() not in MIME or not target.is_file():
            self.reply(404,{"error":"Not found"})
            return
        self.send_data(200,target.read_bytes(),MIME[target.suffix.lower()])

    def do_POST(self):
        if not self.auth():
            return
        if urlsplit(self.path).path != "/api/upload":
            self.reply(404,{"error":"Not found"})
            return
        # JSON content type + custom header prevent cross-site browser form submissions.
        if self.headers.get("Content-Type","").split(";")[0].strip() != "application/json" or self.headers.get("X-DustBowl-Upload") != "1":
            self.reply(415,{"error":"Expected a JSON upload from the club page."})
            return
        try:
            length = int(self.headers.get("Content-Length","0"))
            if not 0 < length <= MAX_UPLOAD:
                self.reply(413,{"error":"File must be between 1 byte and 8 MB."})
                return
            record = parse_upload(self.rfile.read(length))
            with connect() as con:
                cur=con.execute("INSERT OR IGNORE INTO races(file,date,title,payload,digest) VALUES (?,?,?,?,?)",record)
                added=cur.rowcount == 1
            self.reply(201 if added else 200,{"file":record[0],"date":record[1],"title":record[2],"duplicate":not added})
        except (ValueError,TypeError,OverflowError,UnicodeError,RecursionError) as exc:
            self.reply(400,{"error":str(exc)})
        except sqlite3.Error:
            self.reply(500,{"error":"Could not save race. Try again."})

if __name__ == "__main__":
    if not PASSWORD:
        raise RuntimeError("CLUB_PASSWORD is required.")
    with connect():
        pass
    ThreadingHTTPServer(("0.0.0.0",int(os.environ.get("PORT","10000"))),Handler).serve_forever()
