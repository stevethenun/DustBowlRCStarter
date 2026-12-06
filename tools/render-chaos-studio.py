"""Render original Chaos Booth dialogue with the local Chatterbox Nano model.

Usage: python tools/render-chaos-studio.py /path/to/model [--cache /path/to/wavs]
Requires Python, Chatterbox with Nano support, and ffmpeg (libmp3lame). The
MIT model ships with its own voice conditioning; no public figure reference.
Choose CPU-only PyTorch when installing on a computer without a GPU.
"""
import argparse
from array import array
import json
import math
from pathlib import Path
import subprocess

import numpy as np
import torch
from chatterbox.tts_turbo import ChatterboxTurboTTS

ROOT = Path(__file__).resolve().parents[1]
RATE = 24000
SLOT = 4.5
ORDINAL = ("First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth",
           "Ninth", "Tenth", "Eleventh", "Twelfth", "Thirteenth", "Fourteenth", "Fifteenth", "Sixteenth")

def extract(path, first, last):
    return json.loads(path.read_text().split(first,1)[1].split(last,1)[0])

def program():
    lines = extract(ROOT/"js/chaos-lines.js","/* BEGIN BANter JSON */","/* END BANter JSON */")
    reactions = extract(ROOT/"js/booth-reactions.js","/* BEGIN REACTIONS */","/* END REACTIONS */")
    ranks = [(f"p{i}", f"{word} place.") for i,word in enumerate(ORDINAL,1)]
    def cues(*names):
        return [(f"{name}-{i}",line) for name in names for i,line in enumerate(lines[name])]
    # Fixed order shared with race-sounds.js. Spacer is not played on the site.
    return (ranks, cues("fastest","personal"), cues("up","down"),
            cues("slow","steady")+[(f"r{i}",line) for i,line in enumerate(reactions)])

def ffmpeg(args,data=None):
    return subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y",*args],
                          input=data,stdout=subprocess.PIPE,check=True).stdout

def direction(key,text):
    # Deliver the setup and punchline differently. The words stay the same;
    # occasional breaths and chuckles are expressive cues, not spoken text.
    if key in ("fastest-0","fastest-5","personal-4","up-2","down-3","slow-4","steady-2"):
        return text.replace(". ","... ",1) + " [chuckle]"
    if key == "r0": return "[gasp] " + text
    if key in ("r1","r4"): return "[chuckle] " + text
    if key in ("slow-1","down-0","steady-5"): return text.replace(". ","! ",1)
    return text

def pcm_read(path):
    return array("h",ffmpeg(["-i",str(path),"-ac","1","-ar",str(RATE),"-f","s16le","-"]))

def clip(wav):
    threshold=max(85,int(max(map(abs,wav))*.016))
    audible=[i for i,value in enumerate(wav) if abs(value)>=threshold]
    if not audible:
        raise ValueError("Empty render.")
    return wav[max(0,audible[0]-360):audible[-1]+650]

def shape(samples,key):
    fs=["-f","s16le","-ar",str(RATE),"-ac","1","-i","-"]
    # Keep the voice clear, with no bit crusher or narrow radio EQ.
    samples=clip(array("h",ffmpeg(fs+["-af","highpass=f=65","-f","s16le","-"],samples.tobytes())))
    limit=(1.35 if key.startswith(("p1","p2","p3","p4","p5","p6","p7","p8","p9")) and "-" not in key
           else 1.9 if key.startswith("r") else 3.65)
    if len(samples)>RATE*limit:
        # Trim a very long take with pitch-preserving tempo; never slice off words.
        factor=min(1.8,len(samples)/(RATE*limit*.94))
        samples=clip(array("h",ffmpeg(fs+["-af",f"atempo={factor:.6f}","-f","s16le","-"],samples.tobytes())))
    if len(samples)>RATE*(SLOT-.25):
        raise ValueError(f"Take too long for slot: {key}, {len(samples)/RATE:.2f}s")
    rms=math.sqrt(sum(s*s for s in samples)/len(samples))
    level=min(21200/max(map(abs,samples)),4700/rms)
    fade=array("h",(int(s*level*min(1,i/150,(len(samples)-1-i)/300)) for i,s in enumerate(samples)))
    return fade.tobytes()+bytes(2*(round(SLOT*RATE)-len(fade))),len(samples)/RATE

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("--cache",type=Path,default=Path("/tmp/chaos-studio-wavs"))
    parser.add_argument("--group",type=int,action="append",choices=(1,2,3,4))
    args=parser.parse_args()
    args.cache.mkdir(exist_ok=True,parents=True)
    torch.set_num_threads(5)
    torch.set_num_interop_threads(1)
    model=ChatterboxTurboTTS.from_local(args.model,"cpu",nano=True)
    for i,group in enumerate(program(),1):
        if args.group and i not in args.group: continue
        clips=[]
        for ix,(key,text) in enumerate(group):
            path=args.cache/(key+".wav")
            if not path.exists():
                torch.manual_seed(730+i*110+ix)
                wav=model.generate(direction(key,text),temperature=.70,top_p=.91,top_k=250)
                a=(np.clip(wav.detach().cpu().numpy().reshape(-1),-1,1)*32767).astype("<i2").tobytes()
                ffmpeg(["-f","s16le","-ar",str(model.sr),"-ac","1","-i","-",str(path)],a)
            shaped,duration=shape(pcm_read(path),key)
            clips.append(shaped)
            print(key,round(duration,2),text,flush=True)
        dest=ROOT/"audio"/f"race-chaos-studio-{i}.mp3"
        ffmpeg(["-f","s16le","-ar",str(RATE),"-ac","1","-i","-","-map_metadata","-1",
                "-c:a","libmp3lame","-q:a","3",str(dest)],b"".join(clips))
        print("Output:",dest.name,dest.stat().st_size,flush=True)

if __name__=="__main__":
    main()
