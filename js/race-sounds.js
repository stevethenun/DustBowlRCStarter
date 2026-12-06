"use strict";

(() => {
    // Original synth cues, not samples or melodies from any game.
    // A note is [frequency Hz, start offset seconds, length seconds, optional glide target].
    const packs = {
        stock: {
            wave: "sine", level: .21,
            tick: [[540,0,.16]], go: [[960,0,.36]],
            warning: [[540,0,.12],[540,.18,.12]],
            finish: [[960,0,.16],[480,.19,.28]]
        },
        dirtkart: {
            wave: "square", level: .095,
            tick: [[370,0,.09]], go: [[493,0,.075],[659,.09,.075],[880,.18,.22]],
            warning: [[622,0,.075],[415,.10,.13]],
            finish: [[698,0,.085],[523,.105,.09],[587,.215,.24]]
        },
        galaxy: {
            wave: "triangle", level: .17,
            tick: [[300,0,.14,460]], go: [[310,0,.12,650],[740,.13,.27,1150]],
            warning: [[710,0,.14,390],[510,.18,.16,320]],
            finish: [[800,0,.16,560],[560,.18,.29,210]]
        },
        curb: {
            wave: "sawtooth", level: .073,
            tick: [[224,0,.13,175]], go: [[262,0,.12],[392,.15,.11],[520,.29,.23]],
            warning: [[345,0,.11,240],[345,.16,.11,200]],
            finish: [[392,0,.12],[349,.15,.14],[196,.32,.30,100]]
        }
    };
    const preview = [[0,"tick"],[.65,"tick"],[1.30,"tick"],[1.95,"go"],[3.05,"warning"],[4.05,"finish"]];
    const key = "dustbowl.race-sound-pack.v1";
    const normalize = id => Object.prototype.hasOwnProperty.call(packs,id) ? id : "stock";
    let context = null;

    function unlock() {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return Promise.resolve(false);
        try {
            context ||= new Audio();
            if (context.state === "running") return Promise.resolve(true);
            return context.resume().then(() => context.state === "running", () => false);
        } catch {
            return Promise.resolve(false);
        }
    }

    function schedule(packId, timeline) {
        if (context?.state !== "running") return null;
        const pack = packs[normalize(packId)], now = context.currentTime;
        const bus = context.createGain();
        const voices = [];
        let remaining = 0;
        function cancel() {
            bus.disconnect();
            for (const voice of voices) {
                try { voice.stop(context.currentTime); } catch { /* Already ended. */ }
            }
        }
        try {
            bus.connect(context.destination);
            for (const [when,cue] of timeline) {
                for (const [hz,offset,length,glide] of pack[cue]) {
                    const start = now + when + offset;
                    const voice = context.createOscillator(), envelope = context.createGain();
                    voice.type = pack.wave;
                    voice.frequency.setValueAtTime(hz,start);
                    if (glide) voice.frequency.exponentialRampToValueAtTime(glide,start + length);
                    envelope.gain.setValueAtTime(.0001,start);
                    envelope.gain.exponentialRampToValueAtTime(pack.level,start + .012);
                    envelope.gain.exponentialRampToValueAtTime(.0001,start + length);
                    voice.connect(envelope);envelope.connect(bus);
                    voices.push(voice);remaining++;
                    voice.onended = () => {
                        voice.disconnect();envelope.disconnect();
                        if (--remaining === 0) bus.disconnect();
                    };
                    voice.start(start);voice.stop(start + length + .015);
                }
            }
            return cancel;
        } catch {
            cancel();
            return null;
        }
    }
    window.DustBowlSounds = {
        normalize, unlock,
        load() { try { return normalize(localStorage.getItem(key)); } catch { return "stock"; } },
        save(id) { try { localStorage.setItem(key,normalize(id)); } catch { /* Storage optional. */ } },
        play(id,cue) {
            try { return !!schedule(id,[[0,cue]]); } catch { return false; }
        },
        preview(id) {
            try { return schedule(id,preview); } catch { return null; }
        },
        previewMs: 4800
    };
})();
