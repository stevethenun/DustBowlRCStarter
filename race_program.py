"""Signed-in race day program for spectators: classes, heats, mains and recorded results.

The Race Console device builds the program and shares a copy after every change. Like the
live board, the copy lives in memory only and never writes to the race archive; if the
server restarts, the console shares it again.
"""
import copy
import hmac
import re
import secrets
import threading
import time
import unicodedata

MAX_BODY = 262_144
MAX_CLASSES, MAX_RACERS, MAX_DRIVERS, MAX_RESULTS = 8, 40, 16, 400
MAX_MS = 18 * 60 * 60 * 1000
HOLD_MS = 12 * 60 * 60 * 1000       # another console can't replace a program shared this recently without asking
RETENTION_MS = 20 * 60 * 60 * 1000  # long enough for a race day, gone by the next one
LIMITS = {"size": (2, 10), "rounds": (1, 3), "qualifyMinutes": (1, 15), "mainMinutes": (1, 30), "bumps": (0, 3)}
CLASS_ID = re.compile(r"c\d{1,4}")
PROGRAM_ID = re.compile(r"[A-Za-z0-9-]{8,64}")
RESULT_KEY = re.compile(r"(c\d{1,4}):(?:q[1-3]\.\d{1,2}|m[A-Z])")
REF = re.compile(r"[A-Za-z0-9-]{1,64}")
SOURCES = {"console", "demo", "manual", "lapmonitor"}
STATE = None
TOKEN = None
LOCK = threading.Lock()


class ProgramConflict(Exception):
    pass


def now_ms():
    return time.time_ns() // 1_000_000


def text(value, maximum, field):
    if not isinstance(value, str) or any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} for c in value):
        raise ValueError(f"{field} must be plain text.")
    label = " ".join(value.split())
    if not label or len(label) > maximum:
        raise ValueError(f"{field} must have 1–{maximum} characters.")
    return label


def whole(value, low, high, field):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"Invalid {field}.")
    return value


def clean_class(item, ids, names):
    if not isinstance(item, dict):
        raise ValueError("Invalid class.")
    class_id = item.get("id")
    if not isinstance(class_id, str) or not CLASS_ID.fullmatch(class_id) or class_id in ids:
        raise ValueError("Invalid class id.")
    name = text(item.get("name"), 48, "Class name")
    racers = item.get("racers")
    if not isinstance(racers, list) or not 1 <= len(racers) <= MAX_RACERS:
        raise ValueError(f"Each class needs 1–{MAX_RACERS} racers.")
    racers = [text(racer, 80, "Racer name") for racer in racers]
    if name.casefold() in names or len({racer.casefold() for racer in racers}) != len(racers):
        raise ValueError("Class names and racer names must be unique.")
    raw = item.get("format")
    if not isinstance(raw, dict):
        raise ValueError("Invalid class format.")
    fmt = {key: whole(raw.get(key), low, high, "class format") for key, (low, high) in LIMITS.items()}
    if fmt["bumps"] >= fmt["size"]:
        raise ValueError("Invalid class format.")
    ids.add(class_id)
    names.add(name.casefold())
    return {"id": class_id, "name": name, "racers": racers, "format": fmt}


def clean_result(value):
    if not isinstance(value, dict) or value.get("source") not in SOURCES:
        raise ValueError("Invalid result.")
    drivers = value.get("drivers")
    if not isinstance(drivers, list) or len(drivers) > MAX_DRIVERS:
        raise ValueError("Invalid result drivers.")
    rows = []
    for driver in drivers:
        if not isinstance(driver, dict):
            raise ValueError("Invalid result driver.")
        best = driver.get("bestMs")
        rows.append({"name": text(driver.get("name"), 80, "Driver name"), "laps": whole(driver.get("laps"), 0, 1000, "laps"),
                     "totalMs": whole(driver.get("totalMs"), 0, MAX_MS, "total time"),
                     "bestMs": None if best is None else whole(best, 1, MAX_MS, "best lap")})
    at = value.get("at")
    result = {"source": value["source"], "at": at if isinstance(at, str) and len(at) <= 40 else "", "drivers": rows}
    ref = value.get("ref")
    if ref is not None:
        if not isinstance(ref, str) or not REF.fullmatch(ref):
            raise ValueError("Invalid result reference.")
        result["ref"] = ref
    return result


def clean_program(raw):
    if not isinstance(raw, dict) or raw.get("version") != 1:
        raise ValueError("Send a race day program.")
    program_id, created = raw.get("id"), raw.get("created")
    if not isinstance(program_id, str) or not PROGRAM_ID.fullmatch(program_id):
        raise ValueError("Invalid program id.")
    if not isinstance(created, str) or len(created) > 40:
        raise ValueError("Invalid program date.")
    raw_classes, raw_results = raw.get("classes"), raw.get("results", {})
    if not isinstance(raw_classes, list) or len(raw_classes) > MAX_CLASSES:
        raise ValueError(f"A program can hold up to {MAX_CLASSES} classes.")
    if not isinstance(raw_results, dict) or len(raw_results) > MAX_RESULTS:
        raise ValueError("Invalid results.")
    ids, names = set(), set()
    classes = [clean_class(item, ids, names) for item in raw_classes]
    results = {}
    for key, value in raw_results.items():
        match = RESULT_KEY.fullmatch(key) if isinstance(key, str) else None
        if not match or match.group(1) not in ids:
            raise ValueError("Invalid result.")
        results[key] = clean_result(value)
    return {"version": 1, "id": program_id, "created": created, "classes": classes, "results": results}


def expire_locked(stamp):
    global STATE, TOKEN
    if STATE and stamp - STATE["updatedAt"] >= RETENTION_MS:
        STATE, TOKEN = None, None


def public():
    stamp = now_ms()
    with LOCK:
        expire_locked(stamp)
        if not STATE:
            return {"program": None, "updatedAt": None, "serverNow": stamp}
        program = copy.deepcopy(STATE["program"])
        program.pop("id", None)
        return {"program": program, "updatedAt": STATE["updatedAt"], "serverNow": stamp}


def handle(body):
    global STATE, TOKEN
    if not isinstance(body, dict):
        raise ValueError("Invalid program request.")
    token = body.get("token")
    if token is not None and (not isinstance(token, str) or not token.isascii() or len(token) > 80):
        raise ValueError("Invalid sharing token.")
    action = body.get("action")
    if action == "publish":
        program = clean_program(body.get("program"))
        with LOCK:
            stamp = now_ms()
            expire_locked(stamp)
            ours = bool(STATE and token and TOKEN and hmac.compare_digest(token, TOKEN))
            if STATE and not ours and body.get("replace") is not True and stamp - STATE["updatedAt"] < HOLD_MS:
                raise ProgramConflict("Another Race Console is sharing a different race day program.")
            if not ours:
                TOKEN = secrets.token_urlsafe(32)
            STATE = {"program": program, "updatedAt": stamp}
            return {"token": TOKEN, "updatedAt": stamp, "serverNow": stamp}
    if action == "clear":
        with LOCK:
            stamp = now_ms()
            expire_locked(stamp)
            if STATE and not (token and TOKEN and hmac.compare_digest(token, TOKEN)):
                raise ProgramConflict("Only the Race Console sharing this program can stop sharing it.")
            STATE, TOKEN = None, None
            return {"cleared": True, "serverNow": stamp}
    raise ValueError("Unknown program action.")
