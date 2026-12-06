"""Create original Pit Radio calls with Kokoro-82M via kokoro-onnx.

Use Python 3 with kokoro-onnx, NumPy and FFmpeg/libmp3lame. Download
kokoro-v1.0.int8.onnx and voices-v1.0.bin from kokoro-onnx's
model-files-v1.0 release, then run:
    python tools/build-race-voices.py /path/to/model.onnx /path/to/voices.bin
Add --voice squeaky or --voice action to regenerate only that character.

Only the rendered clips are deployed. Older sprites are kept for open tabs.
"""
from array import array
import argparse
from pathlib import Path
import math
import numpy as np
from kokoro_onnx import Kokoro
import onnxruntime as ort
import subprocess

RATE = 24000
SLOT = RATE * 5 // 2
CUES = (
    "Three!", "Two!", "One!", "Go!", "Ten seconds left", "Thirty seconds left", "Race over",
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
    "track": ("af_heart", "en-us", 1.07),
    "rig": ("am_onyx", "en-us", 1.04),
    "droid": ("bf_emma", "en-gb", 1.05),  # The old Pit Droid ID now maps to Pit Chief.
    "action": ("am_fenrir", "en-us", 1.03),
    "squeaky": ("af_heart", "en-us", 1.10),
}

# Original character treatments: keep the words clear while shifting pitch and
# formants, not just playback speed. No reference recordings are used.
CHARACTERS = {
    "action": "asetrate=19000,aresample=24000,atempo=1.32,highpass=f=58,equalizer=f=160:t=q:w=1.2:g=2.5,acompressor=threshold=0.13:ratio=2.6:attack=6:release=70,lowpass=f=8800",
    "squeaky": "asetrate=35150,aresample=24000,atempo=0.79,highpass=f=150,lowpass=f=9200",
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


def phrase(engine, key, voice, lang, speed, text):
    wave, sample_rate = engine.create(text, voice=voice, speed=speed, lang=lang)
    if sample_rate != RATE:
        raise ValueError(f"Unexpected Kokoro sample rate: {sample_rate}")
    pcm = (np.clip(wave,-1,1)*32767).astype("<i2").tobytes()
    samples = trim(array("h", raw(["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                                    "-af", CHARACTERS.get(key,"highpass=f=65,lowpass=f=10000"),
                                    "-f", "s16le", "-"], pcm)))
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("voices")
    parser.add_argument("--voice", action="append", choices=tuple(VOICES))
    args = parser.parse_args()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(args.model, sess_options=options, providers=["CPUExecutionProvider"])
    engine = Kokoro.from_session(session,args.voices)
    out = Path(__file__).resolve().parents[1] / "audio"
    out.mkdir(exist_ok=True)
    for key, (voice, lang, speed) in VOICES.items():
        if args.voice and key not in args.voice:
            continue
        clips = [phrase(engine,key,voice,lang,speed,text) for text in CUES]
        version = "v4" if key in CHARACTERS else "v3"
        target = out / f"race-voice-{key}-{version}.mp3"
        raw(["-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
             "-map_metadata", "-1", "-c:a", "libmp3lame", "-q:a", "6", str(target)],
            b"".join(clip for clip, _ in clips))
        times = [seconds for _, seconds in clips]
        print(f"{target.name}: {len(clips)} clips, {target.stat().st_size} bytes, "
              f"spoken clips {min(times):.2f}–{max(times):.2f}s",flush=True)


if __name__ == "__main__":
    main()
