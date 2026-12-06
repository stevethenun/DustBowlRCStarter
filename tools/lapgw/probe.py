#!/usr/bin/env python3
"""Read-only candidate passing monitor for LapMonitor's trackside LapGw."""
import argparse
from collections import Counter
from dataclasses import dataclass
import json
import socket
import time


HOST = "127.0.0.1"
PORT = 5403
MAX_FRAME = 8192


@dataclass(frozen=True)
class Candidate:
    transponder: int
    rtc_us: int
    sequence: int | None


class Framer:
    """Bounded stream splitter; one TCP read need not contain a record."""
    def __init__(self):
        self.active = False
        self.escaped = False
        self.frame = bytearray()
        self.dropped = 0

    def push(self, block):
        for value in block:
            if self.escaped:
                self.escaped = False
                # Only the framing/escape bytes have defined escape pairs.
                if value not in (0xAD, 0xAE, 0xAF):
                    self.dropped += 1
                    self.active = False
                    if value != 0x8E:
                        continue
                else:
                    self.frame.append(value - 32)
                    if len(self.frame) > MAX_FRAME:
                        self.active = False
                        self.frame.clear()
                        self.dropped += 1
                    continue
            if value == 0x8E:
                if self.active:
                    self.dropped += 1
                self.active = True
                self.frame = bytearray()
            elif self.active:
                if value == 0x8F:
                    self.active = False
                    yield bytes(self.frame)
                elif value == 0x8D:
                    self.escaped = True
                else:
                    self.frame.append(value)
            if len(self.frame) > MAX_FRAME:
                self.active = self.escaped = False
                self.frame.clear()
                self.dropped += 1


def read_passing(frame):
    """Returns a provisional passing, or None for a non-passing record."""
    if len(frame) < 9 or int.from_bytes(frame[1:3], "little") != len(frame) + 2:
        raise ValueError("Invalid frame length")
    record_type = int.from_bytes(frame[7:9], "little")
    if record_type != 1:
        return None
    if frame[0] != 2:
        raise ValueError("Unsupported passing format version")
    offset, values = 9, {}
    expected_sizes = {1: 4, 3: 4, 4: 8}
    while offset < len(frame):
        if offset + 2 > len(frame):
            raise ValueError("Incomplete field header")
        field, size = frame[offset], frame[offset + 1]
        start = offset + 2
        end = start + size
        if end > len(frame):
            raise ValueError("Incomplete field value")
        if field in expected_sizes:
            if field in values or size != expected_sizes[field]:
                raise ValueError("Unexpected passing field")
            values[field] = int.from_bytes(frame[start:end], "little")
        offset = end
    if not values.get(3) or 4 not in values:
        raise ValueError("Missing passing data")
    return Candidate(values[3], values[4], values.get(1))


def run_probe(seconds, port=PORT, raw_preview=False, emit=print):
    """Connect to loopback TCP and only receive; never send application bytes."""
    framer, last_time = Framer(), {}
    totals = Counter()
    with socket.create_connection((HOST, port), timeout=5) as conn:
        emit(f"Connected receive-only to {HOST}:{port}; candidates are not official results.")
        deadline = time.monotonic() + seconds
        while (left := deadline - time.monotonic()) > 0:
            conn.settimeout(min(left, 1.0))
            try:
                block = conn.recv(4096)
            except socket.timeout:
                continue
            if not block:
                emit("Gateway closed the stream.")
                break
            totals["bytes"] += len(block)
            if raw_preview:
                emit("TCP preview: " + block[:24].hex(" "))
            for frame in framer.push(block):
                totals["frames"] += 1
                try:
                    record = read_passing(frame)
                except ValueError:
                    totals["invalid"] += 1
                    continue
                if record is None:
                    continue
                prior = last_time.get(record.transponder)
                last_time[record.transponder] = record.rtc_us
                totals["candidates"] += 1
                emit(json.dumps({
                    "kind": "candidate_passing",
                    "transponder": record.transponder,
                    "decoder_us": record.rtc_us,
                    "sequence": record.sequence,
                    "gap_ms": (record.rtc_us - prior) / 1000
                    if prior is not None and record.rtc_us > prior else None,
                }))
    emit(f"Summary: {totals['bytes']} bytes, {totals['frames']} frames, "
         f"{totals['candidates']} candidates, {totals['invalid'] + framer.dropped} rejected.")
    if totals["candidates"] == 0:
        emit("No candidate passings. A TCP connection alone is not a hardware validation.")
    return totals


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seconds", type=int, default=45, choices=range(5, 301),
                   metavar="5..300", help="capture window in seconds (default 45)")
    p.add_argument("--raw-preview", action="store_true",
                   help="also show up to 24 bytes per TCP read")
    args = p.parse_args()
    try:
        run_probe(args.seconds, raw_preview=args.raw_preview)
    except KeyboardInterrupt:
        print("Stopped. No scoring or upload was performed.")
    except OSError as exc:
        p.exit(1, f"Gateway connection failed: {exc}. Start LapGw's race application server.\n")


if __name__ == "__main__":
    main()
