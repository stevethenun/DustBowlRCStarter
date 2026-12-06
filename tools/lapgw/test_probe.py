"""Synthetic P3 fixtures and a loopback-only receive test."""
import json
import socket
import threading
import unittest

from probe import Candidate, Framer, MAX_FRAME, read_passing, run_probe


def record(kind, fields):
    body = b"".join(bytes((key, len(data))) + data for key, data in fields)
    header = bytes((2,)) + (11 + len(body)).to_bytes(2, "little")
    # Synthetic CRC placeholder; probe does not authenticate/check a CRC.
    middle = header + bytes((0, 0, 0, 0)) + kind.to_bytes(2, "little") + body
    escaped = bytearray()
    for b in middle:
        escaped.extend((0x8D, b + 32) if b in (0x8D, 0x8E, 0x8F) else (b,))
    return b"\x8e" + bytes(escaped) + b"\x8f"


def passing(transponder, stamp, sequence):
    return record(1, [(1, sequence.to_bytes(4, "little")),
                      (3, transponder.to_bytes(4, "little")),
                      (4, stamp.to_bytes(8, "little"))])


class ProbeTests(unittest.TestCase):
    def test_multirecord_stream_and_escapes_split_at_each_byte(self):
        data = b"stray" + record(2, []) + passing(0x8F8E8D, 24_987_232, 121)
        frames = Framer()
        decoded = [read_passing(frame) for b in data for frame in frames.push(bytes((b,)))]
        self.assertEqual(decoded, [None, Candidate(0x8F8E8D, 24_987_232, 121)])

    def test_malformed_length_fields_and_stream_recovery(self):
        good = passing(42, 20000, 1)
        frame = list(Framer().push(good))[0]
        with self.assertRaises(ValueError):
            read_passing(frame[:-1])
        invalid = record(1, [(3, b"\x04"), (4, b"\x00"*8)])
        with self.assertRaises(ValueError):
            read_passing(list(Framer().push(invalid))[0])
        framer = Framer()
        self.assertEqual(list(framer.push(b"\x8e" + b"\x8d\xae"*(MAX_FRAME+5) + good)), [frame])
        self.assertEqual(framer.dropped, 1)

    def test_loopback_receives_and_never_sends_commands(self):
        expected = passing(42, 1_000_000, 1) + passing(42, 1_123_456, 2)
        socket_input = []
        done = threading.Event()
        with socket.socket() as server:
            server.bind(("127.0.0.1", 0))
            server.listen()
            server.settimeout(3)
            def feed():
                try:
                    conn, _ = server.accept()
                    with conn:
                        conn.settimeout(3)
                        conn.sendall(expected[:9])
                        conn.sendall(expected[9:])
                        conn.shutdown(socket.SHUT_WR)
                        socket_input.append(conn.recv(64))
                finally:
                    done.set()
            t = threading.Thread(target=feed, daemon=True)
            t.start()
            output = []
            stats = run_probe(2, server.getsockname()[1], emit=output.append)
            self.assertTrue(done.wait(3))
            t.join()
        rows = [json.loads(x) for x in output if x.startswith("{")]
        self.assertEqual(socket_input, [b""])
        self.assertEqual(stats["candidates"], 2)
        self.assertIsNone(rows[0]["gap_ms"])
        self.assertEqual(rows[1]["gap_ms"], 123.456)


if __name__ == "__main__":
    unittest.main()
