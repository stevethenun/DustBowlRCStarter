import base64
import datetime
import hashlib
import hmac
import json
import math
import os
import re
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parent
GITHUB_REPO = os.environ.get("RACE_DATA_REPO", "").strip()
GITHUB_TOKEN = os.environ.get("RACE_DATA_TOKEN", "").strip()
GITHUB_BRANCH = os.environ.get("RACE_DATA_BRANCH", "main")
GITHUB_DIRECTORY = "race-results"
MAX_UPLOAD = 8 * 1024 * 1024
PASSWORD = os.environ.get("CLUB_PASSWORD", "")
USERNAME = os.environ.get("CLUB_USERNAME", "dustbowl")
FILE_RE = re.compile(r"^[A-Za-z0-9_-]+\.json$")
MIME = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".svg":"image/svg+xml",".webp":"image/webp",".ico":"image/x-icon"}

class StorageError(Exception):
    pass

def configured():
    return bool(GITHUB_TOKEN and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", GITHUB_REPO))

def github(path="", method="GET", payload=None, raw=False, missing=False):
    if not configured():
        raise StorageError("Race uploads need a private GitHub repository and token configured in Render.")
    request = Request("https://api.github.com/repos/" + GITHUB_REPO + path,
        data=json.dumps(payload).encode() if payload is not None else None,
        method=method, headers={
            "Authorization": "Bearer " + GITHUB_TOKEN,
            "Accept": "application/vnd.github.raw+json" if raw else "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "DustBowlRC"})
    try:
        with urlopen(request, timeout=20) as response:
            body = response.read()
            return body if raw else json.loads(body)
    except HTTPError as exc:
        if exc.code == 404 and missing:
            return None
        raise StorageError("GitHub storage returned HTTP " + str(exc.code) + ". Check repository, branch and token permissions.") from None
    except (URLError, TimeoutError, OSError):
        raise StorageError("GitHub storage is temporarily unavailable. Try again.") from None

def require_private():
    if github().get("private") is not True:
        raise StorageError("Race data must use a private GitHub repository.")

def file_path(name):
    return "/contents/" + GITHUB_DIRECTORY + "/" + quote(name, safe="")

def load_index():
    original = json.loads((ROOT / "data/races.json").read_text(encoding="utf-8-sig"))
    if not configured():
        return sorted(original, key=lambda r:r["date"], reverse=True)
    require_private()
    # The contents API returns at most 1,000 files per directory.
    rows = github("/contents/" + GITHUB_DIRECTORY + "?ref=" + quote(GITHUB_BRANCH, safe=""), missing=True) or []
    if len(rows) >= 1000:
        raise StorageError("Race archive reached its 1,000-file directory limit.")
    for row in rows:
        name = row.get("name", "")
        match = re.fullmatch(r"(\d{4}-\d{2}-\d{2})--([A-Za-z0-9_-]+)--[a-f0-9]{32}\.json", name)
        if row.get("type") == "file" and match:
            original.append(dict(file=name, date=match[1], title=match[2].replace("_", " ")))
    return sorted(original, key=lambda r:r["date"], reverse=True)

def get_uploaded(name):
    if not configured():
        return None
    require_private()
    return github(file_path(name) + "?ref=" + quote(GITHUB_BRANCH, safe=""), raw=True, missing=True)

def store_upload(record):
    name, day, title, payload, digest = record
    require_private()
    if get_uploaded(name) is not None:
        return False
    rows = github("/contents/" + GITHUB_DIRECTORY + "?ref=" + quote(GITHUB_BRANCH, safe=""), missing=True) or []
    if len(rows) >= 999:
        raise StorageError("Race archive reached its 999-file upload limit.")
    try:
        github(file_path(name), method="PUT", payload={
            "message": "Import Dust Bowl RC race " + day,
            "content": base64.b64encode(payload.encode()).decode(),
            "branch": GITHUB_BRANCH})
    except StorageError:
        # A simultaneous identical upload may have won the race.
        if get_uploaded(name) is not None:
            return False
        raise
    return True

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
    slug = re.sub(r"[^A-Za-z0-9-]+", "_", title).strip("_-")[:60] or "Race_day"
    return day + "--" + slug + "--" + digest[:32] + ".json", day, title, payload, digest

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
            self.reply(200, {"status":"ok"})
            return
        if not self.auth():
            return
        if path == "/data/races.json":
            try:
                self.reply(200,load_index())
            except StorageError as exc:
                self.reply(503,{"error":str(exc)})
            return
        if path.startswith("/data/results/"):
            name = path.rsplit("/",1)[-1]
            if not FILE_RE.fullmatch(name):
                self.reply(404,{"error":"Not found"})
                return
            if "--" in name:
                try:
                    row = get_uploaded(name)
                    if row is not None:
                        self.send_data(200,row)
                    else:
                        self.reply(404,{"error":"Race file not found."})
                except StorageError as exc:
                    self.reply(503,{"error":str(exc)})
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
            added = store_upload(record)
            self.reply(201 if added else 200,{"file":record[0],"date":record[1],"title":record[2],"duplicate":not added})
        except (ValueError,TypeError,OverflowError,UnicodeError,RecursionError) as exc:
            self.reply(400,{"error":str(exc)})
        except StorageError as exc:
            self.reply(503,{"error":str(exc)})

if __name__ == "__main__":
    if not PASSWORD:
        raise RuntimeError("CLUB_PASSWORD is required.")
    ThreadingHTTPServer(("0.0.0.0",int(os.environ.get("PORT","10000"))),Handler).serve_forever()
