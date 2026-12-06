"""Render original race calls with FFmpeg's Flite synthesizer (no game assets).

Run from this repository with Python 3 and FFmpeg built with flite/libmp3lame.
Phrases start on 2.5-second boundaries in the order shared by race-sounds.js.
The v1 files are intentionally left untouched for previously cached pages.
"""
from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import math
import subprocess

RATE = 24000
SLOT = RATE * 5 // 2
CUES = (
    "Three", "Two", "One", "Go!", "Ten seconds left", "Thirty seconds left", "Race over",
    "One minute left", "New race leader", "Leader likely on the final lap",
    "Second place", "Third place", "Fourth place", "Fifth place", "Sixth place",
    "Seventh place", "Eighth place", "Ninth place", "Tenth place", "Eleventh place",
    "Twelfth place", "Thirteenth place", "Fourteenth place", "Fifteenth place", "Sixteenth place",
    "The throttle is on the right.", "That curb is not your teammate.",
    "The track is not a sightseeing tour.", "You can stop inspecting the dirt.",
    "That racing line needs a map.", "Somebody wake up the motor.",
    "The finish line is the other way.", "The cones are not checkpoints.",
)
VOICES = {
    "track": ("slt", "atempo=1.10", 125),
    "rig": ("rms", "asetrate=14700,aresample=16000,atempo=1.19", 125),
    "droid": ("kal16", "atempo=1.17,tremolo=f=27:d=0.55", 125),
    # A generic deep, gravelly delivery, not an imitation of a particular actor.
    "action": ("awb", "asetrate=12600,aresample=16000,atempo=1.39,"
                        "tremolo=f=36:d=0.28,acompressor=threshold=0.15:ratio=2.7:attack=5:release=62", 82),
}


def raw(args, data=None):
    return subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def trim(samples):
    peak = max(map(abs, samples))
    audible = [i for i, x in enumerate(samples) if abs(x) >= max(120, int(peak * .017))]
    if not audible:
        raise ValueError("Synthesizer produced no audible speech.")
    return samples[max(0, audible[0] - 240): audible[-1] + 600]


def phrase(job):
    voice, fx, highpass, text = job
    samples = trim(array("h", raw(["-f", "lavfi", "-i", f"flite=text='{text}':voice={voice}",
                                   "-af", fx + f",highpass=f={highpass},lowpass=f=7500",
                                   "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"])))
    # Leave a clean boundary between slots, including on decoders with MP3 priming.
    # Keep the four start cues short enough to finish ahead of the next count.
    limit = int(RATE * (.94 if text in CUES[:4] else 2.33))
    if len(samples) > limit:
        factor = len(samples) / (limit * .96)
        samples = trim(array("h", raw(["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                                       "-af", f"atempo={factor:.7f}", "-f", "s16le", "-"], samples.tobytes())))
    if not samples or len(samples) >= SLOT - RATE // 24:
        raise ValueError(f"Phrase must fit one slot: {voice}, {text!r}, {len(samples)/RATE:.3f}s")
    peak = max(map(abs, samples))
    rms = math.sqrt(sum(x*x for x in samples) / len(samples))
    gain = min(18500 / peak, 4950 / rms)
    output = array("h", (int(x * gain * min(1, i/120, (len(samples)-1-i)/240))
                         for i, x in enumerate(samples)))
    output.extend([0] * (SLOT - len(output)))
    return output.tobytes(), len(samples) / RATE


def main():
    out = Path(__file__).resolve().parents[1] / "audio"
    out.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        for key, (voice, fx, highpass) in VOICES.items():
            clips = list(pool.map(phrase, [(voice, fx, highpass, text) for text in CUES]))
            target = out / f"race-voice-{key}-v2.mp3"
            raw(["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                 "-map_metadata", "-1", "-c:a", "libmp3lame", "-q:a", "7", str(target)],
                b"".join(clip for clip, _ in clips))
            times = [seconds for _, seconds in clips]
            print(f"{target.name}: {len(clips)} clips, {target.stat().st_size} bytes, "
                  f"spoken clips {min(times):.2f}–{max(times):.2f}s")


if __name__ == "__main__":
    main()
