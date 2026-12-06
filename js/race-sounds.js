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
            tick: [[430,0,.14,416]], go: [[728,0,.70,713]],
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
    const preview = [[0,"three"],[1,"two"],[2,"one"],[3,"go"],[4.25,"ten"],[6,"finish"]];
    // The MP3s are original synthesized calls, with one phrase every 2.5 seconds.
    const slots = {three:0,two:1,one:2,go:3,ten:4,thirty:5,finish:6};
    const voiceNames = new Set(["track","rig","droid"]);
    const packKey = "dustbowl.race-sound-pack.v2";
    const voiceKey = "dustbowl.race-announcer.v1";
    const normalize = id => Object.hasOwn(packs,id) ? id : "voice";
    const normalizeVoice = (id,pack) => voiceNames.has(id) ? id : pack === "voice" ? "track" : "off";
    const buffers = new Map();
    const loading = new Map();
    let context = null, currentVoice = null;
    const get = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const put = (key,value) => { try { localStorage.setItem(key,value); } catch { /* Storage optional. */ } };
    function prepare(id) {
        if (!voiceNames.has(id) || buffers.has(id)) return Promise.resolve();
        if (loading.has(id)) return loading.get(id);
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return Promise.resolve();
        const task = (async () => {
            context ||= new Audio();
            const file = await fetch("/audio/race-voice-" + id + ".mp3");
            if (!file.ok) throw new Error("Announcer file unavailable.");
            buffers.set(id,await context.decodeAudioData(await file.arrayBuffer()));
        })().catch(()=>{}).finally(()=>loading.delete(id));
        loading.set(id,task);
        return task;
    }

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

    function playVoice(buffer,cue,start,destination) {
        const voice = context.createBufferSource();
        voice.buffer = buffer;
        voice.connect(destination);
        voice.onended = () => voice.disconnect();
        const duration = ["three","two","one","go"].includes(cue) ? .98 : cue === "finish" ? 1.9 : 1.70;
        voice.start(start,slots[cue] * 2.5,duration);
        return voice;
    }

    function schedule(packId, timeline, voiceId, live = false) {
        if (context?.state !== "running") return null;
        const buffer = buffers.get(voiceId);
        const pack = packs[packId] || (!buffer ? packs.stock : null);
        const now = context.currentTime;
        const bus = context.createGain();
        const voices = [];
        let remaining = 0, canceled = false;
        function cancel() {
            if (canceled) return;
            canceled = true;
            bus.disconnect();
            for (const voice of voices) {
                try { voice.stop(context.currentTime); } catch { /* Already ended. */ }
            }
        }
        try {
            bus.connect(context.destination);
            for (const [when,cue] of timeline) {
                if (buffer) {
                    if (live) {
                        if (currentVoice) { try { currentVoice.stop(); } catch { /* Already ended. */ } }
                    }
                    const voice = playVoice(buffer,cue,now + when + (pack ? .035 : 0),bus);
                    if (live) currentVoice = voice;
                    voices.push(voice);remaining++;
                    voice.onended = () => {
                        voice.disconnect();
                        if (currentVoice === voice) currentVoice = null;
                        if (--remaining === 0) bus.disconnect();
                    };
                }
                const tone = cue === "ten" || cue === "thirty" ? "warning" :
                    cue === "three" || cue === "two" || cue === "one" ? "tick" : cue;
                for (const [hz,offset,length,glide] of pack?.[tone] || []) {
                    const start = now + when + offset;
                    const voice = context.createOscillator(), envelope = context.createGain();
                    voice.type = pack.wave;
                    voice.frequency.setValueAtTime(hz,start);
                    if (glide) voice.frequency.exponentialRampToValueAtTime(glide,start + length);
                    envelope.gain.setValueAtTime(.0001,start);
                    envelope.gain.exponentialRampToValueAtTime(pack.level * (buffer ? .6 : 1),start + .012);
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
        normalize, normalizeVoice, unlock, prepare,
        load() {
            const saved = get(packKey);
            if (saved) return normalize(saved);
            const old = get("dustbowl.race-sound-pack.v1");
            return old && old !== "stock" ? normalize(old) : "voice";
        },
        save(id) { put(packKey,normalize(id)); },
        loadVoice() { return get(voiceKey); },
        saveVoice(id) { put(voiceKey,id); },
        hasVoice(id) { return buffers.has(id); },
        stopVoice() { try { currentVoice?.stop(); } catch { /* Already stopped. */ } },
        play(id,cue,voice) {
            try { return !!schedule(id,[[0,cue]],voice,true); } catch { return false; }
        },
        preview(id,voice) {
            try { return schedule(id,preview,voice); } catch { return null; }
        },
        previewMs: 8050
    };
})();
