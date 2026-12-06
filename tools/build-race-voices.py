"""Render original race calls with FFmpeg's Flite synthesizer (no game assets).
Run from this repository with Python 3 and an FFmpeg build with flite/libmp3lame.
Each phrase starts on a 2.5-second boundary, in the order shared by race-sounds.js.
"""
from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import math
import subprocess

RATE = 24000
SLOT = RATE * 5 // 2
CUES = ("Three", "Two", "One", "Go!", "Ten seconds left", "Thirty seconds left", "Race over")
VOICES = {
    "track": ("slt", "atempo=1.10"),
    "rig": ("rms", "asetrate=14700,aresample=16000,atempo=1.19"),
    "droid": ("kal16", "atempo=1.17,tremolo=f=27:d=0.55"),
}


def raw(args, data=None):
    return subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def phrase(job):
    voice, fx, text = job
    samples = array("h", raw(["-f", "lavfi", "-i", f"flite=text='{text}':voice={voice}",
                             "-af", fx + ",highpass=f=125,lowpass=f=7500",
                             "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"]))
    peak = max(map(abs, samples))
    audible = [i for i, x in enumerate(samples) if abs(x) >= max(120, int(peak * .017))]
    # Keep a little breathing room around the words and taper the trim points.
    samples = samples[max(0, audible[0] - 240): audible[-1] + 600]
    assert len(samples) < (RATE if text in CUES[:4] else SLOT), (voice, text, len(samples) / RATE)
    rms = math.sqrt(sum(x*x for x in samples) / len(samples))
    gain = min(18500 / peak, 4950 / rms)
    output = array("h", (int(x * gain * min(1, i/120, (len(samples)-1-i)/240))
                         for i, x in enumerate(samples)))
    output.extend([0] * (SLOT - len(output)))
    return output.tobytes()


def main():
    out = Path(__file__).resolve().parents[1] / "audio"
    out.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        for key, (voice, fx) in VOICES.items():
            data = b"".join(pool.map(phrase, [(voice, fx, text) for text in CUES]))
            raw(["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                 "-map_metadata", "-1", "-c:a", "libmp3lame", "-q:a", "7",
                 str(out / f"race-voice-{key}.mp3")], data)


if __name__ == "__main__":
    main()
