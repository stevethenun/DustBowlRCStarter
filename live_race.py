"""Temporary, signed-in practice scoreboard. Never writes to the race archive."""
import copy
import hmac
import secrets
import threading
import time
import unicodedata

MAX_DURATION = 18 * 60 * 60 * 1000
MIN_DURATION = 30 * 1000
LEASE_MS = 45_000
RETENTION_MS = 4 * 60 * 60 * 1000
TERMINAL = {"finished", "aborted"}
TRANSITIONS = {
    "countdown": {"countdown", "running", "finished", "aborted"},
    "running": {"running", "finished", "aborted"},
}
STATE = None
CONTROL = None
CONTROL_TIME = 0
LOCK = threading.Lock()


class LiveConflict(Exception):
    pass


def now_ms():
    return time.time_ns() // 1_000_000


def clean_text(value, maximum, field, required=False):
    if not isinstance(value, str) or any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} for c in value):
        raise ValueError(f"{field} must be plain text.")
    label = " ".join(value.split())
    if len(label) > maximum or (required and not label):
        raise ValueError(f"{field} must have {'1–' if required else 'at most '}{maximum} characters.")
    return label


def integer(value, low, high, field):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"Invalid {field}.")
    return value


def expire_locked(stamp):
    global STATE, CONTROL, CONTROL_TIME
    if STATE is None:
        return
    if STATE["state"] not in TERMINAL and time.monotonic() - CONTROL_TIME >= LEASE_MS / 1000:
        STATE = {**STATE, "state":"aborted", "updatedAt":stamp, "endReason":"connection_lost"}
        CONTROL = None
    elif STATE["state"] in TERMINAL and stamp - STATE["updatedAt"] >= RETENTION_MS:
        STATE, CONTROL = None, None


def public():
    stamp = now_ms()
    with LOCK:
        expire_locked(stamp)
        return {"race":copy.deepcopy(STATE), "serverNow":stamp}


def handle(body):
    global STATE, CONTROL, CONTROL_TIME
    if not isinstance(body, dict):
        raise ValueError("Invalid live timing request.")
    action = body.get("action")
    if action == "claim":
        title = clean_text(body.get("title"), 100, "Race name", required=True)
        category = clean_text(body.get("category", ""), 48, "Class")
        mode = body.get("mode")
        if mode not in ("manual", "demo"):
            raise ValueError("Choose manual timing or a demo.")
        duration = integer(body.get("durationMs"), MIN_DURATION, MAX_DURATION, "race duration")
        session = body.get("session", "race")
        if session not in ("race", "qualifying", "practice"):
            raise ValueError("Choose a race, practice, or qualifying session.")
        lap_target = integer(body.get("lapTarget", 0), 0, 1000, "lap target")
        grace = integer(body.get("graceMs", 0), 0, 300_000, "last-lap grace")
        with LOCK:
            stamp = now_ms()
            expire_locked(stamp)
            if STATE and STATE["state"] not in TERMINAL:
                raise LiveConflict("Another phone is already running a heat. Finish it there first.")
            CONTROL = secrets.token_urlsafe(32)
            CONTROL_TIME = time.monotonic()
            STATE = {"id":secrets.token_hex(12),"title":title,"category":category,"mode":mode,
                     "durationMs":duration,"session":session,"lapTarget":lap_target,"graceMs":grace,
                     "stage":"ready" if session == "practice" else "grid",
                     "state":"countdown","elapsedMs":0,"remainingMs":0 if lap_target else duration,
                     "updatedAt":stamp,"standings":[]}
            return {"race":copy.deepcopy(STATE), "token":CONTROL, "serverNow":stamp}
    if action != "publish":
        raise ValueError("Unknown live timing action.")
    token, race_id = body.get("token"), body.get("id")
    update = body.get("snapshot")
    if not isinstance(token, str) or not token.isascii() or len(token) > 80 or not isinstance(update, dict):
        raise ValueError("Invalid controller update.")
    with LOCK:
        stamp = now_ms()
        expire_locked(stamp)
        if not STATE or race_id != STATE["id"] or CONTROL is None or not hmac.compare_digest(token, CONTROL):
            raise LiveConflict("This phone is no longer controlling that heat. Open Live Standings to check it.")
        duration = STATE["durationMs"]
        state = update.get("state")
        if not isinstance(state, str) or state not in TRANSITIONS.get(STATE["state"], set()):
            raise LiveConflict("The scoreboard cannot move back to that race stage.")
        session, lap_target = STATE["session"], STATE["lapTarget"]
        cap = MAX_DURATION if lap_target else min(MAX_DURATION, duration * (2 if session == "practice" else 1) + STATE["graceMs"])
        elapsed = integer(update.get("elapsedMs"), STATE["elapsedMs"], cap, "elapsed time")
        remaining = integer(update.get("remainingMs"), 0, duration, "remaining time")
        if remaining != (0 if lap_target else max(0,duration - elapsed)) or (state == "countdown" and elapsed):
            raise ValueError("The race clocks do not agree.")
        stage = update.get("stage", STATE["stage"] if state == "countdown" else "track")
        if stage not in (("ready", "grid") if state == "countdown" else ("track", "grace")):
            raise ValueError("Invalid race stage.")
        standings = normalize_standings(update.get("standings"), cap, elapsed, session)
        if state == "countdown" and any(row["laps"] for row in standings):
            raise ValueError("Laps cannot be counted during the countdown.")
        previous = {row["name"].casefold():row for row in STATE["standings"]}
        if previous and (set(previous) != {row["name"].casefold() for row in standings}):
            raise ValueError("Keep the same driver list after timing starts.")
        STATE = {**STATE, "state":state,"elapsedMs":elapsed,"remainingMs":remaining,
                 "updatedAt":stamp,"standings":standings,"stage":stage}
        CONTROL_TIME = time.monotonic()
        if state in TERMINAL:
            CONTROL = None
        return {"race":copy.deepcopy(STATE), "serverNow":stamp}


def normalize_standings(rows, duration, elapsed, session="race"):
    if not isinstance(rows, list) or len(rows) > 16:
        raise ValueError("A heat can have up to 16 drivers.")
    results = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid driver entry.")
        name = clean_text(row.get("name"), 80, "Driver name", required=True)
        key = name.casefold()
        if key in seen:
            raise ValueError("Use a different name for each driver.")
        seen.add(key)
        laps = integer(row.get("laps"), 0, 1000, "lap count")
        last = row.get("lastMs")
        best = row.get("bestMs")
        total = integer(row.get("totalMs"), 0, min(duration, elapsed + 100), "driver time")
        if laps:
            last = integer(last, 1, duration, "last lap")
            best = integer(best, 1, last, "best lap")
            if last > total:
                raise ValueError("A lap cannot be longer than the driver’s total time.")
        elif last is not None or best is not None or total:
            raise ValueError("A driver with no laps should not have a lap time.")
        done = row.get("done", False)
        if type(done) is not bool or (done and not laps):
            raise ValueError("Invalid finish status.")
        results.append({"name":name,"laps":laps,"bestMs":best,"lastMs":last,"totalMs":total,"done":done})
    if session == "practice":
        return sorted(results, key=lambda row: (row["bestMs"] or float("inf"), -row["laps"], row["totalMs"]))
    return sorted(results, key=lambda row: (-row["laps"], row["totalMs"]))
