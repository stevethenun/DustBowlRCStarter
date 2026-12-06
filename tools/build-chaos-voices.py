"""Render Pit Radio banter from js/chaos-lines.js with Kokoro-ONNX and FFmpeg.

Use the same two model paths as build-race-voices.py. The fixed layouts below
match chaosGroups and CHAOS_SLOT in js/race-sounds.js.
"""
import argparse
from array import array
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("voices", ROOT / "tools/build-race-voices.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
SLOT = 3.5
RATE = base.RATE
ORDINAL = ("First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth",
           "Ninth", "Tenth", "Eleventh", "Twelfth", "Thirteenth", "Fourteenth", "Fifteenth", "Sixteenth")


def render(engine, text):
    audio, rate = engine.create(text, voice="am_echo", speed=1.11, lang="en-us")
    if rate != RATE:
        raise ValueError(f"Unexpected rate {rate}")
    pcm = (base.np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    ff = ["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-"]
    samples = base.trim(array("h", base.raw(
        ff + ["-af", "highpass=f=70,lowpass=f=9500", "-f", "s16le", "-"], pcm)))
    max_samples = int(RATE * 3.26)
    if len(samples) > max_samples:
        factor = len(samples) / (max_samples * .96)
        samples = base.trim(array("h", base.raw(
            ff + ["-af", f"atempo={factor:.6f}", "-f", "s16le", "-"], samples.tobytes())))
    if not samples or len(samples) > max_samples:
        raise ValueError(f"Phrase does not fit audio slot: {text}")
    peak = max(map(abs, samples))
    rms = (sum(x*x for x in samples) / len(samples))**.5
    gain = min(18500 / peak, 4950 / rms)
    out = array("h", (int(x * gain * min(1, i/120, (len(samples)-1-i)/240))
                      for i, x in enumerate(samples)))
    return out.tobytes() + bytes(2 * (round(SLOT * RATE) - len(out)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("voices")
    args = parser.parse_args()
    text = (ROOT / "js/chaos-lines.js").read_text()
    bank = json.loads(text.split("/* BEGIN BANter JSON */")[1].split("/* END BANter JSON */")[0])
    if list(bank) != ["fastest","personal","up","down","slow","steady"] or any(len(g)!=6 for g in bank.values()):
        raise ValueError("Voice banks must have six lines in each of the standard categories in order.")
    options = base.ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    session = base.ort.InferenceSession(args.model, sess_options=options, providers=["CPUExecutionProvider"])
    engine = base.Kokoro.from_session(session,args.voices)
    groups = ([word + " place." for word in ORDINAL] + sum([bank[k] for k in ["fastest","personal","up"]], []),
              sum([bank[k] for k in ["down","slow","steady"]], []))
    for i, group in enumerate(groups,1):
        audio = b"".join(render(engine,line) for line in group)
        path = ROOT / "audio" / f"race-chaos-booth-{i}.mp3"
        base.raw(["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                  "-map_metadata", "-1", "-c:a", "libmp3lame", "-q:a", "7", str(path)],audio)
        print(f"{path.name}: {len(group)} cues, {path.stat().st_size} bytes",flush=True)


if __name__ == "__main__":
    main()
