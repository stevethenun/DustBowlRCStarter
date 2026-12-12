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
import club_state
import clubhouse_nav
import live_race
import race_program
import track_records
import race_media

ROOT = Path(__file__).resolve().parent
GITHUB_REPO = os.environ.get("RACE_DATA_REPO", "").strip()
GITHUB_TOKEN = os.environ.get("RACE_DATA_TOKEN", "").strip()
GITHUB_BRANCH = os.environ.get("RACE_DATA_BRANCH", "main")
GITHUB_DIRECTORY = "race-results"
DETAILS_PATH = "/contents/race-details.json"
DETAILS_LOCK = threading.Lock()
DETAILS_LIMIT = 800_000
MAX_UPLOAD = 8 * 1024 * 1024
IMPORT_TOKEN = os.environ.get("RACE_IMPORT_TOKEN", "").strip()
SHARE_ID_RE = re.compile(r"^[a-f0-9-]{36}$")
PASSWORD = os.environ.get("CLUB_PASSWORD", "")
USERNAME = os.environ.get("CLUB_USERNAME", "dustbowl")
SESSION_COOKIE = "__Host-dustbowl_session"
SESSION_SECONDS = 7 * 24 * 60 * 60
LOGIN_FAILURES = deque()
LOGIN_LOCK = threading.Lock()
FILE_RE = re.compile(r"^[A-Za-z0-9_-]+\.json$")
MIME = {".mp3":"audio/mpeg",".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".svg":"image/svg+xml",".webp":"image/webp",".ico":"image/x-icon"}

PUBLIC_CLUB_ART = frozenset({
    "/images/dust-bowl-club-logo.webp", "/images/dust-bowl-club-mark.webp",
    "/images/dust-bowl-icon-192.png", "/images/dust-bowl-icon-512.png",
    "/images/dust-bowl-icon-maskable.png", "/images/dust-bowl-icon-apple-touch.png",
    "/images/dust-bowl-icon-favicon.png",
})

class StorageError(Exception):
    pass

def configured():
    return bool(GITHUB_TOKEN and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", GITHUB_REPO))

def github(path="", method="GET", payload=None, raw=False, missing=False, metadata=False):
    if not configured():
        raise StorageError("Race uploads need a private GitHub repository and token configured in Render.")
    return github_request(GITHUB_REPO, GITHUB_TOKEN, path, method, payload, raw, missing, metadata)

def github_request(repo, token, path="", method="GET", payload=None, raw=False, missing=False, metadata=False):
    request = Request("https://api.github.com/repos/" + repo + path,
        data=json.dumps(payload).encode() if payload is not None else None,
        method=method, headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github.raw+json" if raw else ("application/vnd.github.object+json" if metadata else "application/vnd.github+json"),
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

def result_rows():
    original = json.loads((ROOT / "data/races.json").read_text(encoding="utf-8-sig"))
    if not configured():
        return original
    require_private()
    github_tree = github("/git/trees/" + quote(GITHUB_BRANCH, safe="") + "?recursive=1")
    if github_tree.get("truncated") or not isinstance(github_tree.get("tree"), list):
        raise StorageError("Race archive listing is too large or incomplete.")
    pattern = re.compile(r"race-results/((\d{4}-\d{2}-\d{2})--([A-Za-z0-9_-]+)--[a-f0-9]{32}\.json)")
    for node in github_tree["tree"]:
        match = pattern.fullmatch(node.get("path", ""))
        if node.get("type") == "blob" and match:
            original.append(dict(file=match[1], date=match[2], title=match[3].replace("_", " ")))
    return original

def load_index(include_details=False, catalog=None):
    rows = result_rows()
    if catalog is None:
        catalog = read_catalog()[0] if configured() else {}
    result = []
    for row in rows:
        labels = catalog.get(row["file"], {})
        if labels.get("deleted"):
            continue
        if include_details:
            if labels.get("title"):
                row["title"] = labels["title"]
            removed = set(labels.get("removed", []))
            heats = [heat for key, heat in labels.get("heats", {}).items() if int(key) not in removed]
            row["classes"] = sorted({heat["category"] for heat in heats if heat.get("category")}, key=str.casefold)
            row["heatNames"] = sorted({heat["name"] for heat in heats if heat.get("name")}, key=str.casefold)
            row["removedCount"] = len(removed)
            if labels.get("track"):
                row["track"] = labels["track"]
        result.append(row)
    return sorted(result, key=lambda r:(r["date"], r["file"]), reverse=True)

def detail_ref():
    return "?ref=" + quote(GITHUB_BRANCH, safe="")

def read_catalog():
    row = github(DETAILS_PATH + detail_ref(), missing=True)
    if row is None:
        return {}, None
    try:
        data = json.loads(base64.b64decode(row["content"]))
        if not isinstance(data, dict):
            raise ValueError()
        for entry in data.values():
            if not isinstance(entry, dict) or not isinstance(entry.get("title", ""), str):
                raise ValueError()
            track = entry.get("track", "")
            if clean_label(track, track_records.MAX_TRACK_NAME) != track:
                raise ValueError()
            bests = entry.get(track_records.HEAT_BESTS, {})
            if not isinstance(bests, dict) or any(
                not re.fullmatch(r"(0|[1-9][0-9]{0,2})", key) or int(key) >= 500
                or not isinstance(pairs, list) or any(
                    not isinstance(pair, list) or len(pair) != 2 or not isinstance(pair[0], str)
                    or not pair[0] or len(pair[0]) > 120 or type(pair[1]) is not int
                    or not 0 < pair[1] <= track_records.MAX_SAFE_STAMP for pair in pairs
                ) for key, pairs in bests.items()
            ):
                raise ValueError()
            removed = entry.get("removed", [])
            if (type(entry.get("deleted", False)) is not bool or not isinstance(removed, list)
                    or any(type(i) is not int or not 0 <= i < 500 for i in removed)):
                raise ValueError()
            heats = entry.get("heats", {})
            if not isinstance(heats, dict) or any(
                not re.fullmatch(r"(0|[1-9][0-9]{0,2})", key) or not isinstance(h, dict) or not isinstance(h.get("category", ""), str)
                or not isinstance(h.get("name", ""), str) for key, h in heats.items()
            ):
                raise ValueError()
        return data, row["sha"]
    except (ValueError, TypeError, KeyError):
        raise StorageError("Race details could not be read.") from None

def detail_revision(details):
    return hashlib.sha256(json.dumps(details, sort_keys=True).encode()).hexdigest()

def clean_label(value, maximum):
    if not isinstance(value, str) or any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError("Names and classes must be plain text.")
    value = " ".join(value.split())
    if len(value) > maximum:
        raise ValueError(f"Names and classes must be {maximum} characters or fewer.")
    return value

def validate_labels(entry, heat_count):
    if not isinstance(entry, dict) or not isinstance(entry.get("heats", {}), dict):
        raise ValueError("Invalid race details.")
    details = {"title": clean_label(entry.get("title", ""), 100), "heats": {}}
    track = clean_label(entry.get("track", ""), track_records.MAX_TRACK_NAME)
    if track:
        details["track"] = track
    for key, heat in entry.get("heats", {}).items():
        if not re.fullmatch(r"(0|[1-9][0-9]{0,2})", key) or int(key) >= heat_count or not isinstance(heat, dict):
            raise ValueError("One of the heats doesn’t exist in this export.")
        labels = {"name": clean_label(heat.get("name", ""), 100),
                  "category": clean_label(heat.get("category", ""), 48)}
        if any(labels.values()):
            details["heats"][key] = labels
    return details if details["title"] or details["heats"] or track else {}

def race_raw(name):
    if "--" in name:
        return get_uploaded(name)
    path = ROOT / "data" / "results" / name
    return path.read_bytes() if path.is_file() else None

def race_view(name, stored):
    if stored.get("deleted"):
        return None
    raw = race_raw(name)
    if raw is None:
        return None
    try:
        data = json.loads(raw.decode("utf-8-sig"))
        races = data["races"]
        if not isinstance(races, list):
            raise ValueError()
    except (KeyError, ValueError, TypeError):
        raise StorageError("The original race export couldn’t be read.") from None
    removed = set(stored.get("removed", []))
    ids = [i for i in range(len(races)) if i not in removed]
    if not ids:
        return None
    details = {}
    heats = {str(i): stored["heats"][str(original)] for i, original in enumerate(ids)
             if str(original) in stored.get("heats", {})}
    if stored.get("title") or heats or stored.get("track"):
        details = {"title":stored.get("title", ""), "heats":heats}
        if stored.get("track"):
            details["track"] = stored["track"]
    data = {**data, "races":[races[i] for i in ids]} if removed else data
    return details, ids, data, raw

class DetailsConflict(Exception):
    pass

def write_catalog(catalog, sha, message):
    body = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).encode()
    if len(body) > DETAILS_LIMIT:
        raise StorageError("Race details storage is full.")
    payload = {"branch":GITHUB_BRANCH, "message":message, "content":base64.b64encode(body).decode()}
    if sha:
        payload["sha"] = sha
    try:
        github(DETAILS_PATH, method="PUT", payload=payload)
    except StorageError as exc:
        if "HTTP 409" in str(exc) or "HTTP 422" in str(exc):
            raise DetailsConflict() from None
        raise

def save_race_details(name, entry):
    with DETAILS_LOCK:
        catalog, sha = read_catalog()
        prior = catalog.get(name, {})
        if entry.get("revision") != detail_revision(prior):
            raise DetailsConflict()
        view = race_view(name, prior)
        if view is None:
            return None
        _, ids, data, _ = view
        # Older open browser tabs do not send the new track field.
        details = validate_labels({"track": prior.get("track", ""), **entry}, len(ids))
        removed = prior.get("removed", [])
        updated = {**details}
        if "importGeneration" in prior:
            updated["importGeneration"] = prior["importGeneration"]
        if details.get("track"):
            bests = {}
            for index, heat in enumerate(data["races"]):
                # Unclassified uploads remain filterable, but do not set class records.
                if not details["heats"].get(str(index), {}).get("category"):
                    continue
                if pairs := track_records.heat_bests(heat):
                    bests[str(ids[index])] = pairs
            updated[track_records.HEAT_BESTS] = bests
        if removed:
            updated["removed"] = removed
            kept = {k:v for k,v in prior.get("heats", {}).items() if int(k) in removed}
            kept.update({str(ids[int(i)]):row for i,row in details.get("heats", {}).items()})
            if kept or details:
                updated["heats"] = kept
        if updated != prior:
            if updated:
                catalog[name] = updated
            else:
                catalog.pop(name, None)
            write_catalog(catalog, sha, "Update Dust Bowl RC race labels")
    return {"details":details, "revision":detail_revision(updated)}

def day_delete_plan(name, catalog):
    rows = load_index(catalog=catalog)
    day = next((row["date"] for row in rows if row["file"] == name), None)
    if day is None:
        return None
    names = sorted(row["file"] for row in rows if row["date"] == day)
    stamp = detail_revision({file:catalog.get(file, {}) for file in names})
    return {"date":day, "entries":len(names), "revision":stamp}, names

def get_uploaded(name):
    if not configured():
        return None
    require_private()
    return github(file_path(name) + "?ref=" + quote(GITHUB_BRANCH, safe=""), raw=True, missing=True)

def store_upload(record):
    name, day, title, payload, digest = record
    require_private()
    if get_uploaded(name) is not None:
        return reimport_existing(name)
    try:
        github(file_path(name), method="PUT", payload={
            "message": "Import Dust Bowl RC race " + day,
            "content": base64.b64encode(payload.encode()).decode(),
            "branch": GITHUB_BRANCH})
    except StorageError:
        # A simultaneous identical upload may have won the race.
        if get_uploaded(name) is not None:
            return reimport_existing(name)
        raise
    return True

def reimport_existing(name):
    catalog, sha = read_catalog()
    prior = catalog.get(name, {})
    if not prior.get("deleted"):
        # Do not re-add removed heats when the rest of an export is still active.
        return False
    # Explicitly importing a deleted export starts a fresh entry. Keep the
    # original timing file untouched and invalidate any old edit/delete forms.
    catalog[name] = {"importGeneration": secrets.token_hex(16)}
    write_catalog(catalog, sha, "Re-import Dust Bowl RC race results")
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

def shared_race_id(path):
    value = parse_qs(urlsplit(path).query).get("shared",[""])[0]
    return value if SHARE_ID_RE.fullmatch(value) else ""

LOGIN_RETURN = frozenset({"/live.html", "/race-control.html", "/lapmonitor-check.html",
                          "/calendar.html", "/pit-board.html"})

def login_return(path):
    value = parse_qs(urlsplit(path).query).get("next", [""])[0]
    return value if value in LOGIN_RETURN else ""

def login_args(shared="", target=""):
    if shared:
        return "?shared=" + shared
    return "?next=" + quote(target, safe="") if target in LOGIN_RETURN else ""

def login_page(message="", shared="", target=""):
    login_action = "/login" + login_args(shared, target)
    error = '<p class="error" role="alert">' + html.escape(message) + '</p>' if message else ""
    return """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#121315"><title>Clubhouse sign-in | Dust Bowl RC</title><link rel="icon" type="image/png" sizes="64x64" href="/images/dust-bowl-icon-favicon.png"><link rel="apple-touch-icon" sizes="180x180" href="/images/dust-bowl-icon-apple-touch.png"><link rel="stylesheet" href="/styles/trackside.css"><link rel="manifest" href="/race-app.json"><script src="/js/race-app.js" defer></script></head><body class="login-page"><main class="login-layout"><section class="login-banner"><div><p class="eyebrow"><span></span> DUST BOWL RC CLUB</p><h1>DIRT.<br>DUST. <em>GO.</em></h1><p>Race results. Lap times. Bragging rights.</p></div></section><section class="login-panel"><div class="checker" aria-hidden="true"></div><div class="login-form"><img class="club-brand-mark" src="/images/dust-bowl-club-mark.webp" width="180" height="153" alt=""><p class="eyebrow">PADDOCK ACCESS</p><h2>Enter the clubhouse</h2><p>Use the club sign-in to get to the race archive.</p>""" + error + """<form method="post" action='""" + login_action + """'><label for="username">Club username</label><input id="username" name="username" autocomplete="username" value='""" + html.escape(USERNAME, quote=True) + """' required autocapitalize="none" spellcheck="false"><label for="password">Club password</label><input id="password" name="password" type="password" autocomplete="current-password" required><button class="button" type="submit">Sign in <span aria-hidden="true">→</span></button></form></div></section></main></body></html>
"""

# Race JSON and public gallery photos deliberately use different repositories or branches
# and different credentials. The photo client never falls back to the race-data token.
PHOTO_REPO = os.environ.get("RACE_PHOTO_REPO", "stevethenun/DustBowlRCStarter").strip()
PHOTO_BRANCH = os.environ.get("RACE_PHOTO_BRANCH", "race-photos").strip()
PHOTO_TOKEN = os.environ.get("RACE_PHOTO_TOKEN", "").strip()
PHOTO_CAP = 12
PHOTO_BYTES = 400 * 1024
PHOTO_ID = re.compile(r"^[a-f0-9]{64}$")
PHOTO_LOCK = threading.Lock()

def photos_configured():
    return bool(PHOTO_TOKEN and PHOTO_BRANCH
        and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", PHOTO_REPO))

def photo_github(path="", method="GET", payload=None, raw=False, missing=False):
    if not photos_configured():
        raise StorageError("Public photo storage is not connected.")
    return github_request(PHOTO_REPO, PHOTO_TOKEN, path, method, payload, raw, missing)

def require_public_photos():
    if photo_github().get("private") is not False:
        raise StorageError("Gallery photos require a public GitHub repository.")

def photo_folder(race):
    if not FILE_RE.fullmatch(race) or len(race) > 200:
        raise ValueError("Choose a valid race day.")
    return "/contents/race-photos/" + hashlib.sha256(race.encode()).hexdigest()

def photo_ref():
    return "?ref=" + quote(PHOTO_BRANCH, safe="")

def photo_list(race):
    folder = photo_folder(race)
    require_public_photos()
    rows = photo_github(folder + photo_ref(), missing=True) or []
    return sorted((row["name"][:-4] for row in rows
        if row.get("type") == "file" and row.get("name","").endswith(".jpg")
        and PHOTO_ID.fullmatch(row["name"][:-4])), reverse=True)

def photo_path(race, photo):
    if not PHOTO_ID.fullmatch(photo):
        raise ValueError("Invalid photo identifier.")
    return photo_folder(race) + "/" + photo + ".jpg"

class Handler(BaseHTTPRequestHandler):
    def media_store(self, query):
        name = query.get("race", [""])[0]
        heat = query.get("heat", [""])[0]
        if not FILE_RE.fullmatch(name) or len(name) > 200 or not re.fullmatch(r"0|[1-9][0-9]{0,2}", heat):
            raise ValueError("Choose a valid race.")
        revision = query.get("revision", [""])[0]
        if not re.fullmatch(r"[a-f0-9]{64}", revision):
            raise ValueError("Reload the race page before opening videos.")
        require_private()
        stored = read_catalog()[0].get(name, {})
        if detail_revision(stored) != revision:
            raise race_media.MediaError(409, "Race details changed. Reload the race page before using videos.")
        view = race_view(name, stored)
        index = int(heat)
        if view is None or index >= len(view[1]):
            raise race_media.MediaError(404, "This race is no longer in the archive.")
        return race_media.MediaStore(github, GITHUB_BRANCH, detail_ref(), name, view[1][index])

    def read_media_body(self, limit):
        length = self.headers.get("Content-Length", "")
        if self.headers.get("Transfer-Encoding") or not re.fullmatch(r"[0-9]{1,10}", length):
            raise race_media.MediaError(400, "The upload must specify its size.")
        length = int(length)
        if not 0 < length <= limit:
            raise race_media.MediaError(413, "File too large or empty. Trim the clip or use YouTube.")
        self.connection.settimeout(25)
        body = self.rfile.read(length)
        if len(body) != length:
            raise race_media.MediaError(400, "The upload ended early. Try again.")
        return body

    def race_media_request(self, query, write=False, video=False):
        if write and (self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site")
                      or self.headers.get("X-DustBowl-Video") != "1"):
            self.reply(403, {"error":"Make changes from the signed-in race page."})
            return
        try:
            action = query.get("action", [""])[0]
            ident = query.get("id", [""])[0]
            if video:
                store = self.media_store(query)
                blob = github(store.clip(ident) + detail_ref(), raw=True, missing=True)
                if not blob or len(blob) > race_media.MAX_OUTPUT_BYTES or blob[4:8] != b"ftyp":
                    raise race_media.MediaError(404, "Clip not found.")
                extra = {"Accept-Ranges": "bytes"}
                request_range = self.headers.get("Range")
                if request_range:
                    window = race_media.byte_window(request_range, len(blob))
                    if window is None:
                        self.send_data(416, b"", "video/mp4", {**extra, "Content-Range": f"bytes */{len(blob)}"})
                    else:
                        start, end = window
                        self.send_data(206, blob[start:end+1], "video/mp4",
                                       {**extra, "Content-Range": f"bytes {start}-{end}/{len(blob)}"})
                else:
                    self.send_data(200, blob, "video/mp4", extra)
                return
            if not write:
                self.reply(200, self.media_store(query).list())
                return
            ctype = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            if action == "upload":
                if ctype not in ("video/mp4", "video/quicktime", "application/octet-stream"):
                    raise race_media.MediaError(415, "Choose an MP4 or MOV video.")
                if not race_media.ENCODING.acquire(blocking=False):
                    raise race_media.MediaError(429, "A clip is already uploading. Try again shortly.")
                try:
                    # Reject stale or full heats prior to any expensive media work.
                    store = self.media_store(query)
                    if len(store.clips()) >= race_media.CLIP_LIMIT:
                        raise race_media.MediaError(409, "This race already has three clips. Remove one before adding another.")
                    blob = race_media.normalize_clip(self.read_media_body(race_media.MAX_INPUT_BYTES))
                    with DETAILS_LOCK, race_media.WRITE_LOCK:
                        result = self.media_store(query).add_clip(blob)
                    self.reply(200 if result.get("duplicate") else 201, result)
                finally:
                    race_media.ENCODING.release()
                return
            if action == "youtube":
                if ctype != "application/json":
                    raise race_media.MediaError(415, "Save the YouTube link from the race page.")
                ident = race_media.json_link(self.read_media_body(1500))
            with DETAILS_LOCK, race_media.WRITE_LOCK:
                store = self.media_store(query)
                if action == "remove":
                    result = store.remove_clip(ident)
                elif action == "youtube":
                    result = store.add_replay(ident)
                elif action == "remove-youtube":
                    result = store.remove_replay(ident)
                else:
                    raise ValueError("Choose a video action.")
            self.reply(201 if action == "youtube" else 200, result)
        except race_media.MediaError as exc:
            self.reply(exc.status, {"error":str(exc)})
        except (ValueError, UnicodeError, RecursionError) as exc:
            self.reply(400, {"error":str(exc)})
        except TimeoutError:
            self.reply(408, {"error":"The upload timed out. Try a shorter clip."})
        except StorageError as exc:
            if "HTTP 409" in str(exc) or "HTTP 422" in str(exc):
                self.reply(409, {"error":"Race video storage changed. Refresh and try again."})
            else:
                self.reply(503, {"error":str(exc)})
        except RuntimeError:
            self.reply(503, {"error":"Clip processing is temporarily unavailable. You can still add a YouTube link."})

    def photo_get(self, query, image=False):
        race = query.get("race",[""])[0]
        photo = query.get("id",[""])[0]
        try:
            photo_folder(race)
            if not photos_configured():
                self.reply(503, {"error":"Public photo storage is not connected.", "code":"photo_storage_unconfigured"})
                return
            if not image:
                self.reply(200, {"photos":photo_list(race), "limit":PHOTO_CAP})
                return
            path = photo_path(race, photo)
            require_public_photos()
            blob = photo_github(path + photo_ref(), raw=True, missing=True)
            if blob is None:
                self.reply(404, {"error":"Photo not found."})
            elif len(blob) > PHOTO_BYTES or not blob.startswith(b"\xff\xd8\xff"):
                self.reply(404, {"error":"Invalid archived photo."})
            else:
                self.send_data(200, blob, "image/jpeg")
        except ValueError as exc:
            self.reply(400, {"error":str(exc)})
        except StorageError as exc:
            self.reply(503, {"error":str(exc)})

    def photo_write(self, query):
        if self.headers.get("Sec-Fetch-Site") == "cross-site" or self.headers.get("X-DustBowl-Photo") != "1":
            self.reply(403, {"error":"Open the race-day gallery to make changes."})
            return
        race = query.get("race",[""])[0]
        try:
            photo_folder(race)
            if not photos_configured():
                self.reply(503, {"error":"Public photo storage is not connected."})
                return
            if not any(row.get("file") == race for row in load_index()):
                self.reply(404, {"error":"Race day not found."})
                return
            if query.get("action",[""])[0] == "remove":
                photo = query.get("id",[""])[0]
                path = photo_path(race, photo)
                require_public_photos()
                row = photo_github(path + photo_ref(), missing=True)
                if not row:
                    self.reply(404, {"error":"Photo not found."})
                    return
                photo_github(path, method="DELETE", payload={"branch":PHOTO_BRANCH, "sha":row["sha"], "message":"Remove race-day photo"})
                self.reply(200, {"removed":photo})
                return
            if self.headers.get("Content-Type","").split(";")[0] != "image/jpeg":
                self.reply(415, {"error":"Expected a JPEG from the gallery uploader."})
                return
            length = int(self.headers.get("Content-Length","0"))
            if not 0 < length <= PHOTO_BYTES:
                self.reply(413, {"error":"Compressed photo is too large."})
                return
            blob = self.rfile.read(length)
            if len(blob) != length or not blob.startswith(b"\xff\xd8\xff") or not blob.endswith(b"\xff\xd9"):
                self.reply(400, {"error":"The photo is not a supported JPEG."})
                return
            photo = hashlib.sha256(blob).hexdigest()
            with PHOTO_LOCK:
                existing = photo_list(race)
                if photo in existing:
                    self.reply(200, {"id":photo, "duplicate":True})
                    return
                if len(existing) >= PHOTO_CAP:
                    self.reply(409, {"error":"This gallery already has 12 photos. Remove one before adding another."})
                    return
                photo_github(photo_path(race,photo), method="PUT", payload={"branch":PHOTO_BRANCH,
                    "content":base64.b64encode(blob).decode("ascii"), "message":"Add race-day photo"})
            self.reply(201, {"id":photo})
        except ValueError as exc:
            self.reply(400, {"error":str(exc)})
        except StorageError as exc:
            self.reply(503, {"error":str(exc)})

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
            page = urlsplit(self.path).path
            shared = shared_race_id(self.path) if page == "/upload.html" else ""
            self.redirect("/login" + login_args(shared, page))
        else:
            self.reply(401,{"error":"Sign in to the clubhouse first."})
        return False

    def show_login(self, message="", status=200):
        self.send_data(status,login_page(message, shared_race_id(self.path), login_return(self.path)).encode(),"text/html; charset=utf-8")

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
        shared = shared_race_id(self.path)
        self.redirect("/upload.html?shared=" + shared if shared else (login_return(self.path) or "/"), SESSION_COOKIE + "=" + make_session() + "; Path=/; Max-Age=" + str(SESSION_SECONDS) + "; HttpOnly; Secure; SameSite=Lax")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/health":
            self.reply(200, {"status":"ok", "raceVideoUploads": race_media.clip_processing_available()})
            return
        if path == "/login":
            if self.signed_in():
                shared = shared_race_id(self.path)
                self.redirect("/upload.html?shared=" + shared if shared else (login_return(self.path) or "/"))
            else:
                self.show_login()
            return
        if path in PUBLIC_CLUB_ART or path in ("/images/dustBowlRCBackground.png", "/images/trackside.webp", "/images/club-flag.svg", "/styles/trackside.css", "/race-app.json", "/race-sw.js", "/js/race-inbox.js", "/js/race-app.js", "/images/race-icon-192.png", "/images/race-icon-512.png"):
            asset = ROOT / path[1:]
            if asset.is_file():
                self.send_data(200, asset.read_bytes(), MIME[asset.suffix])
            else:
                self.reply(404, {"error": "Not found"})
            return
        if not self.auth():
            return
        if path in ("/api/race-videos", "/api/race-video"):
            self.race_media_request(parse_qs(urlsplit(self.path).query), video=path == "/api/race-video")
            return
        if path in ("/api/race-photos", "/api/race-photo"):
            self.photo_get(parse_qs(urlsplit(self.path).query), image=path.endswith("race-photo"))
            return
        if path == "/api/live-race":
            self.reply(200, live_race.public())
            return
        if path == "/api/race-program":
            self.reply(200, race_program.public())
            return
        if path == "/api/race-details":
            self.race_details(parse_qs(urlsplit(self.path).query))
            return
        if path == "/api/track-records":
            query = parse_qs(urlsplit(self.path).query)
            try:
                track = clean_label(query.get("track", [""])[0], track_records.MAX_TRACK_NAME)
                if not track:
                    raise ValueError("Choose a track to see its lap records.")
                rows = result_rows()
                catalog = read_catalog()[0] if configured() else {}
                rows.sort(key=lambda row: (row["date"], row["file"]), reverse=True)
                self.reply(200, {"classes": track_records.board(rows, catalog, track)})
            except ValueError as exc:
                self.reply(400, {"error": str(exc)})
            except StorageError as exc:
                self.reply(503, {"error": str(exc)})
            return
        if path in ("/api/club-schedule", "/api/pit-board"):
            self.club_document("schedule" if path.endswith("club-schedule") else "pit")
            return
        if path == "/data/races.json":
            try:
                self.reply(200,load_index(include_details=True))
            except StorageError as exc:
                self.reply(503,{"error":str(exc)})
            return
        if path == "/api/race-delete":
            self.race_delete(parse_qs(urlsplit(self.path).query))
            return
        if path.startswith("/data/results/"):
            name = path.removeprefix("/data/results/")
            if not FILE_RE.fullmatch(name) or len(name) > 200:
                self.reply(404, {"error":"Race file not found."})
                return
            try:
                stored = read_catalog()[0].get(name, {}) if configured() else {}
                view = race_view(name, stored)
                if view is None:
                    self.reply(404, {"error":"Race file not found."})
                else:
                    self.send_data(200, json.dumps(view[2]).encode() if stored.get("removed") else view[3])
            except StorageError as exc:
                self.reply(503, {"error":str(exc)})
            return
        if path == "/":
            path = "/index.html"
        allowed = path in clubhouse_nav.PAGES or path.startswith(("/styles/","/js/","/images/","/audio/","/data/results/"))
        target = (ROOT / path.lstrip("/")).resolve()
        if not allowed or ROOT not in target.parents or target.suffix.lower() not in MIME or not target.is_file():
            self.reply(404,{"error":"Not found"})
            return
        body = target.read_bytes()
        if path in clubhouse_nav.PAGES:
            body = body.replace(b"<!-- CLUBHOUSE_HEADER -->", clubhouse_nav.header(path).encode(), 1)
        self.send_data(200,body,MIME[target.suffix.lower()])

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
        if path == "/share-race":
            self.redirect("/upload.html?share-failed=1")
            return
        if path == "/api/share-import":
            if self.headers.get("Sec-Fetch-Site") == "cross-site":
                self.reply(403, {"error":"Cross-site import rejected."})
                return
            if len(IMPORT_TOKEN) < 32:
                self.reply(503, {"error":"iPhone Shortcut publishing is not configured yet."})
                return
            key = self.headers.get("Authorization", "")
            if not hmac.compare_digest(key.encode("utf-8"), ("Bearer " + IMPORT_TOKEN).encode()):
                self.reply(401, {"error":"The Shortcut import key is incorrect."})
                return
            if self.headers.get("Content-Type","").split(";")[0].lower() not in ("application/json", "application/octet-stream", "text/plain"):
                self.reply(415, {"error":"Send the LapMonitor export as the request body."})
                return
            self.import_race()
            return
        if not self.auth():
            return
        if path == "/api/live-race":
            self.update_live_race()
            return
        if path == "/api/race-program":
            self.update_race_program()
            return
        if path == "/api/race-delete":
            self.race_delete(parse_qs(urlsplit(self.path).query), write=True)
            return
        if path == "/api/race-details":
            self.race_details(parse_qs(urlsplit(self.path).query), write=True)
            return
        if path in ("/api/club-schedule", "/api/pit-board"):
            self.club_document("schedule" if path.endswith("club-schedule") else "pit", write=True)
            return
        if path == "/api/race-videos":
            self.race_media_request(parse_qs(urlsplit(self.path).query), write=True)
            return
        if path == "/api/race-photos":
            self.photo_write(parse_qs(urlsplit(self.path).query))
            return
        if urlsplit(self.path).path != "/api/upload":
            self.reply(404,{"error":"Not found"})
            return
        # JSON content type + custom header prevent cross-site browser form submissions.
        if self.headers.get("Content-Type","").split(";")[0].strip() != "application/json" or self.headers.get("X-DustBowl-Upload") != "1":
            self.reply(415,{"error":"Expected a JSON upload from the club page."})
            return
        self.import_race()

    def race_details(self, query, write=False):
        name = query.get("file", [""])[0]
        if not FILE_RE.fullmatch(name) or len(name) > 200:
            self.reply(400, {"error":"Choose a valid race day."})
            return
        if write and (self.headers.get("Sec-Fetch-Site") == "cross-site"
                      or self.headers.get("X-DustBowl-Details") != "1"
                      or self.headers.get("Content-Type", "").split(";", 1)[0].strip() != "application/json"):
            self.reply(403, {"error":"Edit race details from the signed-in club site."})
            return
        try:
            if configured():
                require_private()
            elif write:
                raise StorageError("Private race details storage is unavailable.")
            if write:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 410_000:
                    self.reply(413, {"error":"Race details are too large."})
                    return
                entry = json.loads(self.rfile.read(length).decode("utf-8"))
                if not isinstance(entry, dict):
                    raise ValueError("Invalid race details.")
                result = save_race_details(name, entry)
                if result is None:
                    self.reply(404, {"error":"Race day not found."})
                    return
            else:
                catalog = read_catalog()[0] if configured() else {}
                stored = catalog.get(name, {})
                view = race_view(name, stored)
                if view is None:
                    self.reply(404, {"error":"This race day has no saved results."})
                    return
                result = {"details":view[0], "revision":detail_revision(stored)}
                if query.get("results") == ["1"]:
                    result["raceData"] = view[2]
                    result["canManage"] = configured()
            self.reply(200, result)
        except DetailsConflict:
            self.reply(409, {"error":"Someone else saved changes. Reload race details before editing again."})
        except (ValueError, UnicodeError, RecursionError) as exc:
            self.reply(400, {"error":str(exc)})
        except StorageError as exc:
            self.reply(503, {"error":str(exc)})

    def update_live_race(self):
        if (self.headers.get("Sec-Fetch-Site") == "cross-site" or self.headers.get("X-DustBowl-Live") != "1"
                or self.headers.get("Content-Type", "").split(";", 1)[0].strip() != "application/json"):
            self.reply(403, {"error": "Run timing from the signed-in club page."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 14_000:
                self.reply(413, {"error": "That live timing update is too large."})
                return
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            self.reply(200, live_race.handle(body))
        except live_race.LiveConflict as exc:
            self.reply(409, {"error": str(exc)})
        except (ValueError, UnicodeError, RecursionError) as exc:
            self.reply(400, {"error": str(exc)})

    def update_race_program(self):
        if (self.headers.get("Sec-Fetch-Site") == "cross-site" or self.headers.get("X-DustBowl-Program") != "1"
                or self.headers.get("Content-Type", "").split(";", 1)[0].strip() != "application/json"):
            self.reply(403, {"error": "Share the race day program from the signed-in Race Console."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= race_program.MAX_BODY:
                self.reply(413, {"error": "That race day program is too large to share."})
                return
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            self.reply(200, race_program.handle(body))
        except race_program.ProgramConflict as exc:
            self.reply(409, {"error": str(exc)})
        except (ValueError, UnicodeError, RecursionError) as exc:
            self.reply(400, {"error": str(exc)})

    def race_delete(self, query, write=False):
        name = query.get("file", [""])[0]
        if not FILE_RE.fullmatch(name) or len(name) > 200:
            self.reply(400, {"error":"Choose a valid race day."})
            return
        if write and (self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site")
                      or self.headers.get("X-DustBowl-Delete") != "1"
                      or self.headers.get("Content-Type", "").split(";", 1)[0].strip() != "application/json"):
            self.reply(403, {"error":"Remove races from the signed-in club site."})
            return
        try:
            require_private()
            if not write:
                plan = day_delete_plan(name, read_catalog()[0])
                if plan is None:
                    self.reply(404, {"error":"No saved results for this date."})
                else:
                    self.reply(200, plan[0])
                return
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                self.reply(413, {"error":"Invalid removal request size."})
                return
            entry = json.loads(self.rfile.read(length))
            if not isinstance(entry, dict) or entry.get("scope") not in ("race", "day"):
                raise ValueError("Choose a race or a whole day to remove.")
            with DETAILS_LOCK:
                catalog, sha = read_catalog()
                if entry["scope"] == "day":
                    plan = day_delete_plan(name, catalog)
                    if plan is None or entry.get("date") != plan[0]["date"] or entry.get("revision") != plan[0]["revision"]:
                        raise DetailsConflict()
                    for file in plan[1]:
                        catalog[file] = {**catalog.get(file, {}), "deleted":True}
                    result = {"date":plan[0]["date"], "entries":len(plan[1]), "entryDeleted":True}
                else:
                    prior = catalog.get(name, {})
                    if entry.get("revision") != detail_revision(prior):
                        raise DetailsConflict()
                    view = race_view(name, prior)
                    i = entry.get("index")
                    if view is None or type(i) is not int or not 0 <= i < len(view[1]):
                        raise ValueError("That race is no longer available.")
                    ids = view[1]
                    removed = sorted(set(prior.get("removed", [])) | {ids[i]})
                    empty = len(ids) == 1
                    catalog[name] = {**prior, "removed":removed, "deleted":empty}
                    result = {"remaining":len(ids)-1, "entryDeleted":empty}
                write_catalog(catalog, sha, "Remove Dust Bowl RC archive results")
            self.reply(200, result)
        except DetailsConflict:
            self.reply(409, {"error":"The race archive changed. Reload the page before removing results."})
        except (ValueError, UnicodeError, RecursionError):
            self.reply(400, {"error":"Invalid race removal request."})
        except StorageError as exc:
            self.reply(503, {"error":str(exc)})

    def club_document(self, key, write=False):
        header = "X-DustBowl-Schedule" if key == "schedule" else "X-DustBowl-Pit"
        if write and (self.headers.get("Sec-Fetch-Site") == "cross-site" or self.headers.get(header) != "1"
                      or self.headers.get("Content-Type", "").split(";", 1)[0].strip() != "application/json"):
            self.reply(403, {"error": "Make changes from the signed-in club page."})
            return
        try:
            require_private()
            if not write:
                state, revision = club_state.read_state(github, GITHUB_BRANCH, key)
                self.reply(200, {**state, "revision": revision})
                return
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 12_000:
                self.reply(413, {"error": "That club update is too large."})
                return
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict) or not isinstance(payload.get("revision"), str):
                raise ValueError("Reload the page before saving.")
            if key == "schedule":
                def change(prior):
                    return club_state.upsert_event(prior, payload.get("event"))
            else:
                from pit_board import validate_board
                labels = validate_board(payload.get("board"))
                def change(prior):
                    previous = prior["board"]
                    if all(previous.get(k) == v for k, v in labels.items()):
                        return prior
                    return {"board": {**labels, "updated": datetime.datetime.now(datetime.timezone.utc).isoformat()}}
            result = club_state.mutate(github, GITHUB_BRANCH, key, payload["revision"], change)
            self.reply(200, result)
        except club_state.ClubConflict:
            self.reply(409, {"error": "Someone else made a change. Reload the latest version before saving."})
        except club_state.ClubEventMissing:
            self.reply(404, {"error": "That event no longer exists."})
        except (ValueError, UnicodeError, RecursionError) as exc:
            self.reply(400, {"error": str(exc)})
        except (StorageError, club_state.ClubDataError) as exc:
            self.reply(503, {"error": str(exc)})

    def import_race(self):
        if not configured():
            self.reply(503, {"error":"Uploads need the club’s private race-results storage connected."})
            return
        try:
            length = int(self.headers.get("Content-Length","0"))
            if not 0 < length <= MAX_UPLOAD:
                self.reply(413,{"error":"File must be between 1 byte and 8 MB."})
                return
            record = parse_upload(self.rfile.read(length))
            with DETAILS_LOCK:
                added = store_upload(record)
            self.reply(201 if added else 200,{"file":record[0],"date":record[1],"title":record[2],"duplicate":not added,"url":"/raceday.html?file=" + quote(record[0],safe="")})
        except DetailsConflict:
            self.reply(409, {"error":"The race archive changed. Try importing this file again."})
        except (ValueError,TypeError,OverflowError,UnicodeError,RecursionError) as exc:
            self.reply(400,{"error":str(exc)})
        except StorageError as exc:
            self.reply(503,{"error":str(exc)})

if __name__ == "__main__":
    if not PASSWORD:
        raise RuntimeError("CLUB_PASSWORD is required.")
    ThreadingHTTPServer(("0.0.0.0",int(os.environ.get("PORT","10000"))),Handler).serve_forever()
