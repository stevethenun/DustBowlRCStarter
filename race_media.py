"""Private, heat-scoped video storage for the Dust Bowl clubhouse."""
import base64
import hashlib
import json
import re
import threading
from urllib.parse import parse_qs, urlsplit

from rc_race_clip import MAX_INPUT_BYTES, MAX_OUTPUT_BYTES, _ffmpeg_path, normalize_clip

CLIP_LIMIT = 3
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
CLIP_ID = re.compile(r"[a-f0-9]{64}")
WRITE_LOCK = threading.Lock()
ENCODING = threading.BoundedSemaphore(1)


class MediaError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def clip_processing_available():
    try:
        return bool(_ffmpeg_path())
    except RuntimeError:
        return False


def youtube_id(url):
    error = "Paste a YouTube video, Shorts, or share link."
    if not isinstance(url, str) or len(url) > 1000:
        raise ValueError(error)
    url = url.strip()
    if any(character.isspace() or ord(character) < 32 for character in url):
        raise ValueError(error)
    u = urlsplit(url)
    if u.scheme != "https" or u.username or u.password or u.port is not None:
        raise ValueError(error)
    path = u.path.strip("/").split("/")
    if u.netloc == "youtu.be" and len(path) == 1:
        candidate = path[0]
    elif u.netloc in ("youtube.com", "www.youtube.com", "m.youtube.com"):
        if path == ["watch"]:
            values = parse_qs(u.query, max_num_fields=30).get("v", [])
            candidate = values[0] if len(values) == 1 else ""
        elif len(path) == 2 and path[0] in ("shorts", "live", "embed"):
            candidate = path[1]
        else:
            candidate = ""
    else:
        candidate = ""
    if not VIDEO_ID.fullmatch(candidate):
        raise ValueError(error)
    return candidate


def byte_window(value, length):
    """HTTP single byte range; enough for iOS and HTML video seeking."""
    match = re.fullmatch(r"bytes=([0-9]{0,16})-([0-9]{0,16})", value)
    if not match or not any(match.groups()) or not length:
        return None
    first, last = match.groups()
    if not first:
        suffix = int(last)
        return (max(0, length - suffix), length - 1) if suffix else None
    start, end = int(first), min(int(last), length - 1) if last else length - 1
    return (start, end) if start <= end else None


class MediaStore:
    def __init__(self, github, branch, ref, race, original_heat):
        self.github, self.branch, self.ref = github, branch, ref
        self.folder = "/contents/race-videos/" + hashlib.sha256(race.encode()).hexdigest() + "/" + str(original_heat)
        self.replay = self.folder + "/youtube.txt"

    def clips(self):
        rows = self.github(self.folder + self.ref, missing=True) or []
        return sorted((row["name"][:-4] for row in rows
                       if row.get("type") == "file" and row.get("name", "").endswith(".mp4")
                       and CLIP_ID.fullmatch(row["name"][:-4])))

    def clip(self, ident):
        if not CLIP_ID.fullmatch(ident):
            raise ValueError("Invalid clip ID.")
        return self.folder + "/" + ident + ".mp4"

    def current_replay(self, row):
        if not row:
            return None
        try:
            value = base64.b64decode(row["content"], validate=False).decode("ascii")
            if VIDEO_ID.fullmatch(value):
                return value
        except (ValueError, KeyError, TypeError):
            pass
        raise MediaError(503, "The saved replay could not be read.")

    def list(self):
        return {"clips": self.clips(),
                "youtube": self.current_replay(self.github(self.replay + self.ref, missing=True)),
                "limit": CLIP_LIMIT, "maxBytes": MAX_INPUT_BYTES}

    def put(self, path, blob, message):
        # Deliberately never pass a SHA: use create-only semantics, even across instances.
        self.github(path, method="PUT", payload={"branch": self.branch, "message": message,
                                                 "content": base64.b64encode(blob).decode("ascii")})

    def remove(self, path, row, message):
        self.github(path, method="DELETE", payload={"branch": self.branch, "message": message, "sha": row["sha"]})

    def add_clip(self, blob):
        ident = hashlib.sha256(blob).hexdigest()
        existing = self.clips()
        if ident in existing:
            return {"id": ident, "duplicate": True}
        if len(existing) >= CLIP_LIMIT:
            raise MediaError(409, "This race already has three clips. Remove one before adding another.")
        self.put(self.clip(ident), blob, "Add clubhouse race clip")
        return {"id": ident}

    def remove_clip(self, ident):
        path = self.clip(ident)
        # Raw is required for files over 1 MiB on playback; object metadata gives SHA on removal.
        row = self.github(path + self.ref, missing=True, metadata=True)
        if not row:
            raise MediaError(404, "Clip not found.")
        self.remove(path, row, "Remove clubhouse race clip")
        return {"removed": ident}

    def add_replay(self, ident):
        if self.github(self.replay + self.ref, missing=True):
            raise MediaError(409, "This race already has a YouTube replay. Remove it before adding another.")
        self.put(self.replay, ident.encode("ascii"), "Set race YouTube replay")
        return {"youtube": ident}

    def remove_replay(self, ident):
        if not VIDEO_ID.fullmatch(ident):
            raise ValueError("Invalid YouTube video ID.")
        row = self.github(self.replay + self.ref, missing=True)
        if not row or ident != self.current_replay(row):
            raise MediaError(409, "The replay changed. Reload the race before removing it.")
        self.remove(self.replay, row, "Remove race YouTube replay")
        return {"youtube": None}


def json_link(blob):
    obj = json.loads(blob)
    if not isinstance(obj, dict):
        raise ValueError("Paste one YouTube video link.")
    return youtube_id(obj.get("url"))
