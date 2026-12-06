import base64
import datetime
import hashlib
import hmac
import html
import secrets
import time
import threading
from http.cookies import SimpleCookie, CookieError
from collections import deque
import json
import math
import os
import re
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote, parse_qs

ROOT = Path(__file__).resolve().parent
GITHUB_REPO = os.environ.get("RACE_DATA_REPO", "").strip()
GITHUB_TOKEN = os.environ.get("RACE_DATA_TOKEN", "").strip()
GITHUB_BRANCH = os.environ.get("RACE_DATA_BRANCH", "main")
GITHUB_DIRECTORY = "race-results"
MAX_UPLOAD = 8 * 1024 * 1024
PASSWORD = os.environ.get("CLUB_PASSWORD", "")
USERNAME = os.environ.get("CLUB_USERNAME", "dustbowl")
SESSION_COOKIE = "__Host-dustbowl_session"
SESSION_SECONDS = 7 * 24 * 60 * 60
LOGIN_FAILURES = deque()
LOGIN_LOCK = threading.Lock()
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

def session_signature(value):
    return hmac.new(PASSWORD.encode(), ("dustbowl-session-v1:" + USERNAME + ":" + value).encode(), hashlib.sha256).hexdigest()

def make_session():
    value = str(int(time.time()) + SESSION_SECONDS) + "." + secrets.token_hex(24)
    return value + "." + session_signature(value)

def valid_session(token):
    if not PASSWORD or not token or len(token) > 200:
        return False
    try:
        expires, nonce, signature = token.split(".")
        return (time.time() < int(expires) <= time.time() + SESSION_SECONDS
                and re.fullmatch(r"[a-f0-9]{48}", nonce) is not None
                and hmac.compare_digest(signature, session_signature(expires + "." + nonce)))
    except (ValueError, TypeError):
        return False

def login_page(message=""):
    error = '<p class="error" role="alert">' + html.escape(message) + '</p>' if message else ""
    return """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#18130e"><title>Dust Bowl RC | Clubhouse</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;background:linear-gradient(145deg,rgba(13,12,10,.76),rgba(24,14,8,.94)),url('/images/dustBowlRCBackground.png') center/cover fixed,#17120e;color:#f6f1e9;font:16px system-ui,sans-serif;display:grid;place-items:center;padding:24px}
.shell{width:min(100%,440px);background:#191612eF;border:1px solid #65503c;border-radius:16px;overflow:hidden;box-shadow:0 20px 70px #0008}.flag{height:12px;background:conic-gradient(#e5e3dc 25%,#292622 0 50%,#e5e3dc 0 75%,#292622 0) 0 0/24px 24px}.content{padding:30px}.brand{font-size:12px;letter-spacing:3px;color:#ffb45b;font-weight:800}.mark{display:inline-block;font-weight:1000;font-style:italic;background:#f59b3b;color:#1a1107;padding:8px 12px;border-radius:5px;margin-bottom:20px;font-size:26px;transform:skew(-7deg)}h1{font-size:clamp(34px,9vw,48px);font-style:italic;line-height:.95;letter-spacing:-2px;margin:10px 0;text-transform:uppercase}h1 span{color:#f5a34a}p{color:#c6b9a9;line-height:1.5}label{display:block;font-size:13px;font-weight:700;margin:18px 0 8px}input{width:100%;padding:14px 12px;background:#100e0c;border:1px solid #6c5845;border-radius:7px;color:#fff;font:inherit}input:focus{outline:2px solid #f5a34a;outline-offset:2px}button{width:100%;margin-top:22px;border:0;border-radius:7px;background:#f5a34a;color:#1a1107;font:800 16px system-ui;padding:15px;cursor:pointer;min-height:50px}button:hover{background:#ffbd77}.error{background:#43241e;border:1px solid #b86950;padding:12px;border-radius:7px;color:#ffe3d9;font-size:14px}.foot{border-top:1px solid #45382b;padding:16px 30px;color:#b7a38c;font-size:11px;letter-spacing:1.2px;text-align:center}
</style></head><body><main class="shell"><div class="flag"></div><div class="content"><div class="mark">DB / RC</div><div class="brand">DUST BOWL RC CLUB</div><h1>LET'S<br><span>RACE.</span></h1><p>Race results. Lap times. Bragging rights. Sign in to the clubhouse.</p>""" + error + """<form method="post" action="/login"><label for="username">Club username</label><input id="username" name="username" autocomplete="username" value="""" + html.escape(USERNAME, quote=True) + """" required autocapitalize="none" spellcheck="false"><label for="password">Club password</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">ENTER THE CLUBHOUSE &rarr;</button></form></div><div class="foot">OFF THE PAVEMENT &bull; ON THE THROTTLE</div><div class="flag"></div></main></body></html>"""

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

    def signed_in(self):
        try:
            cookies = SimpleCookie()
            cookies.load(self.headers.get("Cookie", ""))
            token = cookies.get(SESSION_COOKIE)
            return valid_session(token.value if token else "")
        except CookieError:
            return False

    def redirect(self, path, cookie=None):
        extra = {"Location":path}
        if cookie:
            extra["Set-Cookie"] = cookie
        self.send_data(303,b"","text/plain; charset=utf-8",extra)

    def auth(self):
        if self.signed_in():
            return True
        if self.command in ("GET","HEAD") and not self.path.startswith(("/data/","/api/")):
            self.redirect("/login")
        else:
            self.reply(401,{"error":"Sign in to the clubhouse first."})
        return False

    def show_login(self, message="", status=200):
        self.send_data(status,login_page(message).encode(),"text/html; charset=utf-8")

    def login(self):
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            self.reply(403,{"error":"Cross-site login rejected."})
            return
        try:
            length = int(self.headers.get("Content-Length","0"))
            if not 0 < length <= 8192:
                raise ValueError()
            form = parse_qs(self.rfile.read(length).decode("utf-8"),max_num_fields=8)
        except (ValueError,UnicodeError):
            self.show_login("Invalid sign-in request.",400)
            return
        username = form.get("username",[""])[0]
        password = form.get("password",[""])[0]
        with LOGIN_LOCK:
            now = time.monotonic()
            while LOGIN_FAILURES and LOGIN_FAILURES[0] < now - 60:
                LOGIN_FAILURES.popleft()
            if len(LOGIN_FAILURES) >= 30:
                self.show_login("Too many attempts. Try again in a minute.",429)
                return
            ok = bool(PASSWORD) and hmac.compare_digest(username.encode(),USERNAME.encode()) and hmac.compare_digest(password.encode(),PASSWORD.encode())
            if not ok:
                LOGIN_FAILURES.append(now)
        if not ok:
            self.show_login("Incorrect club username or password. Use the club credentials, not your GitHub or Render login.",401)
            return
        self.redirect("/", SESSION_COOKIE + "=" + make_session() + "; Path=/; Max-Age=" + str(SESSION_SECONDS) + "; HttpOnly; Secure; SameSite=Lax")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/health":
            self.reply(200, {"status":"ok"})
            return
        if path == "/login":
            if self.signed_in():
                self.redirect("/")
            else:
                self.show_login()
            return
        if path == "/images/dustBowlRCBackground.png":
            image = ROOT / "images/dustBowlRCBackground.png"
            if image.is_file():
                self.send_data(200,image.read_bytes(),"image/png")
            else:
                self.reply(404,{"error":"Not found"})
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
        path = urlsplit(self.path).path
        if path == "/login":
            self.login()
            return
        if path == "/logout":
            if self.headers.get("Sec-Fetch-Site") == "cross-site":
                self.reply(403,{"error":"Cross-site logout rejected."})
                return
            self.redirect("/login", SESSION_COOKIE + "=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax")
            return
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
