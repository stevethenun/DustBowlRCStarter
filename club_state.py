"""Private, revision-checked storage for the club schedule and pit board."""
import base64
import binascii
import datetime
import json
import re
import threading
import uuid
from urllib.parse import quote


class ClubConflict(Exception):
    pass


class ClubEventMissing(Exception):
    pass


class ClubDataError(Exception):
    pass


CONFIG = {
    "schedule": ("/contents/club-schedule.json", {"events": []}, "Update Dust Bowl club schedule"),
    "pit": ("/contents/club-pit-board.json",
            {"board": {"now": "", "next": "", "note": "", "updated": ""}}, "Update Dust Bowl pit board"),
}
LOCKS = {key: threading.Lock() for key in CONFIG}


def read_state(github, branch, key):
    path, empty, _ = CONFIG[key]
    row = github(path + "?ref=" + quote(branch, safe=""), missing=True)
    if row is None:
        return dict(empty), "empty"
    try:
        state = json.loads(base64.b64decode(row["content"]))
        if (not isinstance(state, dict) or
                any(not isinstance(state.get(k), type(v)) for k, v in empty.items()) or
                not re.fullmatch(r"[0-9a-f]{40}", row["sha"])):
            raise ValueError()
        return state, row["sha"]
    except (TypeError, ValueError, KeyError, binascii.Error):
        raise ClubDataError("Saved club data couldn’t be read.") from None


def mutate(github, branch, key, revision, change):
    path, _, message = CONFIG[key]
    with LOCKS[key]:
        prior, current = read_state(github, branch, key)
        if revision != current:
            raise ClubConflict()
        state = change(prior)
        if state == prior:
            return {**state, "revision": current}
        raw = json.dumps(state, ensure_ascii=True, separators=(",", ":")).encode()
        if len(raw) > 700_000:
            raise ClubDataError("Club storage is full.")
        payload = {"message": message, "branch": branch, "content": base64.b64encode(raw).decode("ascii")}
        if current != "empty":
            payload["sha"] = current
        try:
            result = github(path, method="PUT", payload=payload)
        except Exception as exc:
            if "HTTP 409" in str(exc) or "HTTP 422" in str(exc):
                raise ClubConflict() from None
            raise
        try:
            revision = result["content"]["sha"]
            if not re.fullmatch(r"[0-9a-f]{40}", revision):
                raise ValueError()
        except (ValueError, KeyError, TypeError):
            raise ClubDataError("Saved changes, but GitHub did not confirm the revision. Reload to verify.") from None
        return {**state, "revision": revision}


def read_label(value, limit, field, multiline=False):
    if not isinstance(value, str):
        raise ValueError(f"{field} must be plain text.")
    value = value.replace("\r\n", "\n").strip()
    if any((ord(c) < 32 and not (multiline and c in "\n\t")) or ord(c) == 127 for c in value):
        raise ValueError(f"{field} must be plain text.")
    if len(value) > limit:
        raise ValueError(f"{field} must be {limit} characters or fewer.")
    return value


def upsert_event(state, payload):
    if not isinstance(payload, dict):
        raise ValueError("Enter a valid event.")
    title = read_label(payload.get("title", ""), 100, "Title")
    if not title:
        raise ValueError("Enter an event title.")
    day = payload.get("date", "")
    if not isinstance(day, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        raise ValueError("Choose a date.")
    try:
        if not 2000 <= datetime.date.fromisoformat(day).year <= 2099:
            raise ValueError()
    except ValueError:
        raise ValueError("Choose a valid date from 2000 to 2099.") from None
    start = payload.get("time", "")
    if not isinstance(start, str) or (start and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start)):
        raise ValueError("Enter a valid Central start time, or leave it blank.")
    location = read_label(payload.get("location", ""), 100, "Location")
    note = read_label(payload.get("note", ""), 450, "Note", multiline=True)
    classes = payload.get("classes", [])
    if not isinstance(classes, list) or len(classes) > 12:
        raise ValueError("Choose up to 12 classes.")
    normalized_classes = {}
    for value in classes:
        label = read_label(value, 48, "Class name")
        if label:
            normalized_classes.setdefault(label.casefold(), label)
    status = payload.get("status", "scheduled")
    if status not in ("scheduled", "rainout", "cancelled"):
        raise ValueError("Choose a valid event status.")
    records = state["events"]
    identifier = payload.get("id")
    if identifier:
        if not isinstance(identifier, str) or not re.fullmatch(r"[0-9a-f]{32}", identifier):
            raise ValueError("Invalid event.")
        if not any(row.get("id") == identifier for row in records):
            raise ClubEventMissing()
    else:
        if len(records) >= 600:
            raise ClubDataError("The schedule has reached its 600-event limit.")
        identifier = uuid.uuid4().hex
    edited = {"id": identifier, "title": title, "date": day, "time": start, "location": location,
              "classes": list(normalized_classes.values()), "note": note, "status": status}
    rows = [row for row in records if row.get("id") != identifier]
    rows.append(edited)
    rows.sort(key=lambda row: (row["date"], row["time"], row["title"].casefold(), row["id"]))
    return {"events": rows}
