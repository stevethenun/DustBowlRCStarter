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
    const ghostTone = {wave:"sine",level:.13,ghost:[[460,0,.29,180]]};
    const preview = [[0,"three"],[1,"two"],[2,"one"],[3,"go"],[4.25,"ten"],[6,"finish"]];
    // The MP3s are original synthesized calls, packed in 2.5-second slots.
    const SLOT_SECONDS = 2.5;
    const slotNames = ["three","two","one","go","ten","thirty","finish","sixty","lead","lastlap",
        ...Array.from({length:15}, (_,index) => "p" + (index+2)),
        ...Array.from({length:8}, (_,index) => "j" + index)];
    const slots = Object.fromEntries(slotNames.map((cue,index) => [cue,index]));
    const voiceNames = new Set(["track","rig","droid","action","squeaky"]);
    const CHAOS_SLOT = 4.5;
    const ids = group => group.flatMap(event=>Array.from({length:6},(_,i)=>event+"-"+i));
    const chaosGroups = {
        "chaos-1":Array.from({length:16},(_,i)=>"p"+(i+1)),
        "chaos-2":ids(["fastest","personal"]),
        "chaos-3":ids(["up","down"]),
        "chaos-4":[...ids(["slow","steady"]), ...Array.from({length:6},(_,i)=>"r"+i)]
    };
    const chaosFiles = new Map(Object.entries(chaosGroups).flatMap(([id,keys])=>keys.map(key=>[key,id])));
    const guestId = "archive-start";
    const packKey = "dustbowl.race-sound-pack.v2";
    const voiceKey = "dustbowl.race-announcer.v1";
    const normalize = id => Object.hasOwn(packs,id) ? id : "voice";
    const normalizeVoice = (id,pack) => voiceNames.has(id) ? id : pack === "voice" ? "track" : "off";
    const buffers = new Map();
    const loading = new Map();
    let context = null, currentVoice = null, currentChatter = null, criticalCue = null;
    const get = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const put = (key,value) => { try { localStorage.setItem(key,value); } catch { /* Storage optional. */ } };
    function prepare(id) {
        if ((!voiceNames.has(id) && id !== guestId && !Object.hasOwn(chaosGroups,id)) || buffers.has(id)) return Promise.resolve();
        if (loading.has(id)) return loading.get(id);
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return Promise.resolve();
        const task = (async () => {
            context ||= new Audio();
            const edition = id === "action" || id === "squeaky" ? "v4" : "v3";
            const file = await fetch(id === guestId ? "/audio/archive-schwarzenegger-we-can-do-it.mp3" : Object.hasOwn(chaosGroups,id) ?
                "/audio/race-chaos-studio-" + id.slice(-1) + ".mp3" : "/audio/race-voice-" + id + "-" + edition + ".mp3");
            if (!file.ok) throw new Error("Announcer file unavailable.");
            const buffer = await context.decodeAudioData(await file.arrayBuffer());
            buffers.set(id,id === guestId
                ? {buffer,durations:new Map([["go",buffer.duration]]),standalone:true}
                : Object.hasOwn(chaosGroups,id) ? {buffer,durations:measureClips(buffer,chaosGroups[id],CHAOS_SLOT),
                    offsets:new Map(chaosGroups[id].map((key,index)=>[key,index*CHAOS_SLOT]))}
                : {buffer,durations:measureClips(buffer)});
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

    function measureClips(buffer,keys=slotNames,stride=SLOT_SECONDS) {
        // Measure each spoken tail once from decoded PCM. The silence that separates
        // assets in the MP3 is not played between live calls.
        const samples = buffer.getChannelData(0);
        const {sampleRate} = buffer;
        const duration = new Map();
        for (const [index,cue] of keys.entries()) {
            const start = Math.round(index*stride*sampleRate);
            // Leave the encoder's guard band alone: faint MP3 pre-echo
            // from the next slot isn't part of this spoken line.
            let end = Math.min(samples.length,start+Math.round((stride-.14)*sampleRate))-1;
            while (end > start && Math.abs(samples[end]) < .003) end--;
            if (end > start) duration.set(cue,Math.min(stride,(end-start+1)/sampleRate+.065));
        }
        return duration;
    }

    function playVoice(clip,cue,start,destination) {
        const duration = clip.durations.get(cue);
        if (!duration) return null;
        const voice = context.createBufferSource();
        voice.buffer = clip.buffer;
        voice.connect(destination);
        voice.start(start,clip.standalone ? 0 : clip.offsets?.get(cue) ?? slots[cue]*SLOT_SECONDS,duration);
        return voice;
    }

    function stopChatter() {
        const cancel = currentChatter;
        currentChatter = null;
        if (cancel) cancel();
    }
    function stopVoice() {
        stopChatter();
        const voice = currentVoice;
        currentVoice = null;
        try { voice?.stop(); } catch { /* Already stopped. */ }
    }

    function schedule(packId, timeline, voiceId, {live = false, voiceOnly = false, guest = false, chaos = false, onComplete} = {}) {
        if (context?.state !== "running") return null;
        const announcer = buffers.get(voiceId);
        const pack = packId==="ghost" ? ghostTone : voiceOnly ? null : packs[packId] || (!announcer ? packs.stock : null);
        const now = context.currentTime;
        const bus = context.createGain();
        const sources = [];
        let remaining = 0, canceled = false;
        function cancel() {
            if (canceled) return;
            canceled = true;
            bus.disconnect();
            for (const source of sources) {
                try { source.stop(context.currentTime); } catch { /* Already ended. */ }
            }
        }
        function sourceEnded() {
            if (--remaining === 0 && !canceled) {
                bus.disconnect();
                onComplete?.();
            }
        }
        try {
            bus.connect(context.destination);
            for (const [when,cue] of timeline) {
                const clip = chaos ? buffers.get(chaosFiles.get(cue)) : guest && cue === "go" ? buffers.get(guestId) || announcer : announcer;
                const voice = clip && playVoice(clip,cue,now+when+(pack?.wave ? .035 : 0),bus);
                if (voice) {
                    if (live) currentVoice = voice;
                    sources.push(voice);remaining++;
                    voice.onended = () => {
                        voice.disconnect();
                        if (currentVoice === voice) currentVoice = null;
                        sourceEnded();
                    };
                }
                const tone = cue === "ten" || cue === "thirty" || cue === "sixty" || cue === "lastlap" ? "warning" :
                    cue === "three" || cue === "two" || cue === "one" ? "tick" : cue;
                for (const [hz,offset,length,glide] of pack?.[tone] || []) {
                    const start = now + when + offset;
                    const oscillator = context.createOscillator(), envelope = context.createGain();
                    oscillator.type = pack.wave;
                    oscillator.frequency.setValueAtTime(hz,start);
                    if (glide) oscillator.frequency.exponentialRampToValueAtTime(glide,start + length);
                    envelope.gain.setValueAtTime(.0001,start);
                    envelope.gain.exponentialRampToValueAtTime(pack.level * (clip ? .6 : 1),start + .012);
                    envelope.gain.exponentialRampToValueAtTime(.0001,start + length);
                    oscillator.connect(envelope);envelope.connect(bus);
                    sources.push(oscillator);remaining++;
                    oscillator.onended = () => {
                        oscillator.disconnect();envelope.disconnect();sourceEnded();
                    };
                    oscillator.start(start);oscillator.stop(start + length + .015);
                }
            }
            if (remaining) return cancel;
            bus.disconnect();
            return null;
        } catch {
            cancel();
            return null;
        }
    }
    function chaosTimeline(cues) {
        let time = 0;
        return cues.map(cue=>{
            const length = buffers.get(chaosFiles.get(cue))?.durations.get(cue);
            if (!length) return null;
            if (/^r\d+$/.test(cue)) time += .18; // A beat before the afterthought.
            const item = [time,cue];
            time += length + .095;
            return item;
        });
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
        stopVoice,
        prepareGuest: () => prepare(guestId),
        prepareChaos: () => Promise.all(Object.keys(chaosGroups).map(prepare)),
        ghostPass() {
            if (context?.state !== "running" || criticalCue || currentVoice || currentChatter) return false;
            let cancel;
            cancel = schedule("ghost",[[0,"ghost"]],null,{onComplete:()=>{
                if (currentChatter===cancel) currentChatter=null;
            }});
            currentChatter=cancel;
            return !!cancel;
        },
        callChaos(cues) {
            if (context?.state !== "running" || criticalCue || currentVoice || currentChatter) return false;
            const timeline = chaosTimeline(cues);
            if (!timeline.length || timeline.includes(null)) return false;
            let cancel;
            cancel = schedule(null,timeline,null,{voiceOnly:true,chaos:true,onComplete:()=>{
                if (currentChatter === cancel) currentChatter = null;
            }});
            currentChatter = cancel;
            return !!cancel;
        },
        previewChaos(cues) {
            const timeline = chaosTimeline(cues);
            return !timeline.length || timeline.includes(null) ? null :
                schedule(null,timeline,null,{voiceOnly:true,chaos:true});
        },
        hasGuest: () => buffers.has(guestId),
        play(id,cue,voice,guest = false) {
            // Critical cues preempt both active and queued commentary, even with
            // no voice selected and when a tone is the only available fallback.
            stopVoice();
            const marker = {};
            criticalCue = marker;
            const scheduled = schedule(id,[[0,cue]],voice,{live:true,guest,onComplete:() => {
                if (criticalCue === marker) criticalCue = null;
            }});
            if (!scheduled) criticalCue = null;
            return !!scheduled;
        },
        call(voice,cues) {
            const clip = buffers.get(voice);
            if (context?.state !== "running" || !clip || criticalCue || currentVoice || currentChatter ||
                !Array.isArray(cues) || !cues.length || cues.length > 6 ||
                !cues.every(cue => clip.durations.has(cue))) return false;
            let offset = 0;
            const sequence = cues.map(cue => {
                const entry = [offset,cue];
                offset += clip.durations.get(cue) + .055;
                return entry;
            });
            let cancel;
            cancel = schedule(null,sequence,voice,{voiceOnly:true,onComplete:() => {
                if (currentChatter === cancel) currentChatter = null;
            }});
            currentChatter = cancel;
            return !!cancel;
        },
        preview(id,voice,guest = false) {
            try { return schedule(id,preview,voice,{guest}); } catch { return null; }
        },
        previewMs: 8050
    };
})();
