"""Input validation for the member-edited Dust Bowl pit board."""

import unicodedata


def validate_board(body):
    """Return editable fields only; the server owns the update timestamp."""
    if not isinstance(body, dict) or set(body) - {"now", "next", "note"}:
        raise ValueError("Choose valid pit board fields.")
    output = {}
    for field, label, limit in (("now", "Now Racing", 100), ("next", "Up Next", 100),
                                ("note", "Pit note", 280)):
        value = body.get(field, "")
        if not isinstance(value, str):
            raise ValueError(f"{label} must be plain text.")
        value = value.replace("\r\n", "\n").replace("\r", "\n")
        if any(unicodedata.category(character) in {"Cc", "Cf", "Cs"} and
               character not in "\t\n" for character in value):
            raise ValueError(f"{label} contains unsupported characters.")
        if field == "note":
            value = "\n".join(" ".join(line.split()) for line in value.splitlines()).strip()
        else:
            value = " ".join(value.split())
        if len(value) > limit:
            raise ValueError(f"{label} must be {limit} characters or fewer.")
        output[field] = value
    return output
