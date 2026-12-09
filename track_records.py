"""Fastest complete laps indexed alongside private archive labels."""

MAX_TRACK_NAME = 80
HEAT_BESTS = "lapBests"
MAX_SAFE_STAMP = 2**53 - 1


def key(value):
    return " ".join(value.split()).lower()


def heat_bests(race):
    bests = {}
    for driver in race.get("drivers") or []:
        if not isinstance(driver, dict) or not isinstance(driver.get("name"), str):
            continue
        name = " ".join(driver["name"].split())
        if not name or len(name) > 120 or any(ord(c) < 32 or ord(c) == 127 for c in name):
            continue
        marks = sorted({int(stamp) for lap in driver.get("laps") or []
                        if isinstance(lap, dict)
                        and type(stamp := lap.get("endTimestamp")) in (int, float)
                        and 0 <= stamp <= MAX_SAFE_STAMP and int(stamp) == stamp})
        fastest = min((b - a for a, b in zip(marks, marks[1:])), default=None)
        driver_key = key(name)
        if fastest is not None and (driver_key not in bests or fastest < bests[driver_key][1]):
            bests[driver_key] = [name, fastest]
    return list(bests.values())


def board(rows, catalog, track):
    groups = {}
    for row in rows:
        file = row["file"]
        details = catalog.get(file, {})
        if details.get("deleted") or key(details.get("track", "")) != key(track):
            continue
        removed = sorted(set(details.get("removed", [])))
        for original, pairs in details.get(HEAT_BESTS, {}).items():
            index = int(original)
            if index in removed:
                continue
            category = details.get("heats", {}).get(original, {}).get("category", "")
            if not category:
                continue
            group = groups.setdefault(key(category), {"category": category, "drivers": {}})
            for name, ms in pairs:
                driver_key = key(name)
                previous = group["drivers"].get(driver_key)
                if previous and previous["milliseconds"] <= ms:
                    continue
                group["drivers"][driver_key] = {
                    "name": name, "milliseconds": ms, "date": row["date"], "file": file,
                    "heat": index - sum(i < index for i in removed),
                }
    results = []
    for group in sorted(groups.values(), key=lambda g: key(g["category"])):
        times = sorted(group["drivers"].values(), key=lambda row: (row["milliseconds"], key(row["name"])))
        rank = 0
        for i, entry in enumerate(times):
            if i == 0 or times[i - 1]["milliseconds"] != entry["milliseconds"]:
                rank = i + 1
            entry["rank"] = rank
        if times:
            results.append({"category": group["category"], "standings": times})
    return results
