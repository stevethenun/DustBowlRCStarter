"use strict";

(() => {
    const el = id => document.getElementById(id);
    const form = el("control-form");
    const setup = el("race-setup");
    const setupStatus = el("control-setup-status");
    const panel = el("control-race");
    const phase = el("control-phase");
    const syncStatus = el("control-sync");
    const retry = el("control-retry");
    const end = el("control-end");
    const abort = el("control-abort");
    const reset = el("control-reset");
    const driverGrid = el("control-driver-cards");
    const soundPack = el("control-sound-pack");
    const previewButton = el("control-test-sound");
    const sampleButton = el("control-sample-banter");
    const soundStatus = el("control-sound-status");
    const audio = window.DustBowlSounds;
    const calls = window.DustBowlCalls;
    const radioStatus = el("control-radio-call");
    const banter = form.elements.namedItem("banter");
    const guestStart = form.elements.namedItem("guestStart");
    const guestKey = "dustbowl.archive-start.v1";
    try { guestStart.checked = localStorage.getItem(guestKey) === "on"; } catch {}
    if (guestStart.checked) void audio?.prepareGuest();
    guestStart.addEventListener("change",()=>{
        stopPreview();
        try { localStorage.setItem(guestKey,guestStart.checked ? "on" : "off"); } catch {}
        if (guestStart.checked) void audio?.prepareGuest();
    });
    const banterKey = "dustbowl.pit-banter.v1";
    try { banter.checked = localStorage.getItem(banterKey) !== "off"; } catch {}
    banter.addEventListener("change",()=>{
        try { localStorage.setItem(banterKey,banter.checked ? "on" : "off"); } catch {}
    });
    const announcer = el("control-announcer");
    soundPack.value = audio?.load() ?? "voice";
    let voicePreference = audio?.loadVoice();
    function updateAnnouncer() {
        announcer.querySelector('option[value="off"]').disabled = soundPack.value === "voice";
        announcer.value = audio?.normalizeVoice(voicePreference,soundPack.value) ?? "track";
        void audio?.prepare(announcer.value);
    }
    updateAnnouncer();
    const COUNTDOWN = 3000;
    const HEARTBEAT = 2000;
    const MIN_LAP = 1000;
    const LAP_LIMIT = 1000;
    let heat = null, tickTimer = null, starting = false, wakeLock = null;
    let publishing = false, pending = false;
    let preview = null;

    const active = value => value && (value.state === "countdown" || value.state === "running");
    const clock = (ms, roundup = false) => {
        const secs = (roundup ? Math.ceil : Math.floor)(Math.max(0,ms) / 1000);
        return String(Math.floor(secs / 60)).padStart(2,"0") + ":" + String(secs % 60).padStart(2,"0");
    };
    const lapTime = ms => ms === null ? "—" : (ms / 1000).toFixed(2) + " s";
    const updateText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    function stopPreview(message = "") {
        if (preview) {
            clearTimeout(preview.timer);
            preview.cancel?.();
            preview = null;
        }
        updateText(previewButton,"Preview pack");
        updateText(sampleButton,"Sample banter");
        updateText(soundStatus,message);
    }
    async function takeWakeLock(value) {
        if (!active(value) || document.hidden || !navigator.wakeLock || wakeLock) return;
        try {
            const lock = await navigator.wakeLock.request("screen");
            if (heat !== value || !active(value) || document.hidden) {
                await lock.release();
                return;
            }
            wakeLock = lock;
            lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = null; }, {once:true});
        } catch { /* The UI already tells the operator to keep screen and app active. */ }
    }
    function releaseWakeLock() {
        const lock = wakeLock;
        wakeLock = null;
        lock?.release().catch(() => {});
    }
    async function request(data) {
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(),5500);
        try {
            const response = await fetch("/api/live-race",{
                method:"POST",cache:"no-store",
                headers:{"Content-Type":"application/json","X-DustBowl-Live":"1"},
                body:JSON.stringify(data),signal:timeout.signal
            });
            let output;
            try { output = await response.json(); } catch { output = {}; }
            if (!response.ok) {
                const error = new Error(output.error || (response.status === 401 ?
                    "Your club sign-in expired." : "The standings server didn’t accept the update."));
                error.status = response.status;
                throw error;
            }
            return output;
        } finally {
            clearTimeout(timer);
        }
    }
    function elapsed(value, time = performance.now()) {
        if (value.state === "countdown") return 0;
        if (value.state !== "running") return value.stoppedAt;
        return Math.min(value.durationMs,Math.max(0,Math.floor(time - value.goAt)));
    }
    function snapshot(value) {
        const elapsedMs = elapsed(value);
        const standings = calls.order(value.drivers).map(({name,laps,bestMs,lastMs,totalMs}) =>
            ({name,laps,bestMs,lastMs,totalMs}));
        return {state:value.state,elapsedMs,remainingMs:value.durationMs-elapsedMs,standings};
    }
    async function publish() {
        const value = heat;
        if (!value || value.lost || value.terminalSent) return;
        if (publishing) { pending = true;return; }
        if (!navigator.onLine) {
            value.lastRequest = performance.now();
            showSync("Offline. The on-screen clock and laps still work; viewers aren’t receiving updates.", true);
            return;
        }
        publishing = true;
        value.lastRequest = performance.now();
        const update = snapshot(value);
        try {
            const answer = await request({action:"publish",id:value.id,token:value.token,snapshot:update});
            if (heat !== value) return;
            if (answer.race?.id !== value.id) {
                throw new Error("Couldn’t confirm this heat was received.");
            }
            if (update.state === "finished" || update.state === "aborted") value.terminalSent = true;
            value.retry = false;
            showSync(value.terminalSent ? "Final standings sent to the live board." : "Live board is receiving updates.");
        } catch (error) {
            if (heat !== value) return;
            if ([400,401,403,404,409,410].includes(error.status)) {
                value.lost = true;
                value.retry = false;
                showSync(error.status === 401 ? "Club sign-in expired. This heat is on this phone only." :
                    error.status === 400 ? "The live board rejected the heat data: " + error.message + " This heat is on this phone only." :
                    "Controller access ended. This heat can continue on this phone, but it isn’t live.",false);
            } else {
                value.retry = true;
                showSync("Live sync paused. The clock and laps are still working on this phone.",true);
            }
        } finally {
            publishing = false;
            if (pending) {
                pending = false;
                if (heat === value && !value.lost && !value.terminalSent && !value.retry) void publish();
            }
        }
    }
    function showSync(message, canRetry = false) {
        updateText(syncStatus,message);
        retry.hidden = !canRetry;
    }
    function createCards(value) {
        driverGrid.replaceChildren();
        value.drivers.forEach((driver, index) => {
            const card = document.createElement("article");
            card.className = "control-driver";
            const title = document.createElement("h3");title.textContent = driver.name;
            const stats = document.createElement("div");stats.className = "control-driver-stats";
            const laps = document.createElement("span");laps.className = "control-driver-lap";
            const best = document.createElement("span");
            const last = document.createElement("span");
            stats.append(laps,best,last);
            const lap = document.createElement("button");
            lap.type = "button";lap.className = "button";lap.textContent = "+ Lap";
            lap.setAttribute("aria-label","Add lap for " + driver.name);
            lap.hidden = value.mode !== "manual";lap.disabled = true;
            lap.addEventListener("click", () => {
                if (heat !== value || value.state !== "running" || elapsed(value) >= value.durationMs) return;
                if (addLap(value,index,elapsed(value))) { draw(value);void publish(); }
            });
            card.append(title,stats,lap);driverGrid.append(card);
            driver.view = {laps,best,last,lap};
        });
    }
    function addLap(value,index,stamp) {
        const driver = value.drivers[index];
        if (driver.laps >= LAP_LIMIT || stamp - driver.totalMs < MIN_LAP) return false;
        let prior;
        if (value.banter) {
            const fastest = value.drivers.reduce((best,d)=>d.bestMs === null ? best : Math.min(best,d.bestMs),Infinity);
            prior = {laps:driver.laps,bestMs:driver.bestMs,lastMs:driver.lastMs,totalMs:driver.totalMs,
                place:calls.order(value.drivers).indexOf(driver)+1,
                bestRank:driver.bestMs===null ? null : 1+value.drivers.filter(d=>d.bestMs!==null && d.bestMs<driver.bestMs).length,
                fastestMs:Number.isFinite(fastest) ? fastest : null};
        }
        const lapMs = stamp - driver.totalMs;
        driver.laps++;
        driver.totalMs = stamp;
        driver.lastMs = lapMs;
        driver.recent.push(lapMs);
        if (driver.recent.length > 3) driver.recent.shift();
        driver.bestMs = driver.bestMs === null ? lapMs : Math.min(driver.bestMs,lapMs);
        if (prior) calls.recordLap(value.radio,value.drivers,driver,stamp,prior);
        return true;
    }
    function draw(value, time = performance.now()) {
        const ran = elapsed(value,time);
        updateText(el("control-clock-label"),active(value) ? "Time left" : "Unused time");
        updateText(el("control-remaining"),clock(value.durationMs - ran,true));
        updateText(el("control-elapsed"),clock(ran));
        const countdown = Math.max(1,Math.ceil((value.goAt - time) / 1000));
        const phaseText = value.state === "countdown" ? "Starting in " + countdown :
            value.state === "running" ? (ran < 1100 ? "GO" : "Race running") :
            value.state === "finished" ? "Heat finished" : "Heat canceled";
        updateText(phase,phaseText);
        end.hidden = value.state !== "running";
        abort.hidden = !active(value);
        reset.hidden = active(value);
        for (const d of value.drivers) {
            updateText(d.view.laps,d.laps + (d.laps === 1 ? " lap" : " laps"));
            updateText(d.view.best,"Best: " + lapTime(d.bestMs));
            updateText(d.view.last,"Last: " + lapTime(d.lastMs));
            d.view.lap.disabled = value.state !== "running" || ran - d.totalMs < MIN_LAP || d.laps >= LAP_LIMIT;
        }
        updateText(el("control-instructions"), value.mode === "demo" ?
            "Simulated laps. Nothing in this heat is an official result." :
            "Tap + Lap once each time a driver completes a lap. A launch crossing is not a lap.");
    }
    function finish(value,state, at = elapsed(value)) {
        if (!active(value)) return;
        value.stoppedAt = at;value.state = state;
        releaseWakeLock();
        if (state === "finished") {
            const winner = calls.order(value.drivers)[0];
            updateText(radioStatus,winner?.laps > 0 ? "Checkered flag. " + winner.name + " wins!" : "Checkered flag. No laps recorded.");
            audio?.play(value.soundPack,"finish",value.voice);
        } else {
            audio?.stopVoice();
            updateText(radioStatus,"Heat canceled");
        }
        draw(value);
        void publish();
    }
    function heartbeat() {
        const value = heat;
        if (!value) return;
        const time = performance.now();
        if (value.state === "countdown") {
            const n = Math.ceil((value.goAt - time) / 1000);
            if (n <= 0) {
                value.state = "running";
                audio?.play(value.soundPack,"go",value.voice,value.guestStart);
                updateText(radioStatus,"Go!");
                void publish();
            } else if (n !== value.lastCountdown) {
                value.lastCountdown = n;
                audio?.play(value.soundPack,n === 3 ? "three" : n === 2 ? "two" : "one",value.voice);
            }
        }
        if (value.state === "running") {
            const ran = elapsed(value,time);
            const left = value.durationMs - ran;
            if (value.mode === "demo") {
                // Process simulated crossings in timestamp order, even if a tab
                // sleeps briefly, so position changes aren't invented by cycling drivers.
                for (;;) {
                    let index = -1, next = Math.min(ran+1,value.durationMs);
                    value.drivers.forEach((d,i)=>{
                        if (d.nextDemo < next) { index = i;next = d.nextDemo; }
                    });
                    if (index < 0) break;
                    addLap(value,index,next);
                    value.drivers[index].nextDemo += 2800 + Math.floor(Math.random() * 3400);
                }
            }
            if (!left) {
                finish(value,"finished",value.durationMs);
                return;
            }
            if (!document.hidden) {
                const call = calls.next(value.radio,value.drivers,ran,value.durationMs,value.banter);
                if (call) {
                    updateText(radioStatus,call.label);
                    if (call.type === "warning") audio?.play(value.soundPack,call.cues[0],value.voice);
                    else if (call.type === "joke") { if (value.voice !== "off") audio?.callChaos(call.cues); }
                    else audio?.call?.(value.voice,call.cues);
                }
            }
        }
        draw(value,time);
        // No polling or unconfirmed takeover after a lease ends or the final result is sent.
        if (!value.lost && !value.terminalSent && !publishing && time - value.lastRequest >= HEARTBEAT) {
            if (active(value) && document.hidden) return;
            void publish();
        }
        if (!active(value) && (value.lost || value.terminalSent)) {
            clearInterval(tickTimer);tickTimer = null;
        }
    }
    function setupValues() {
        const fields = new FormData(form);
        const clean = value => {
            if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)) throw new Error("Use plain text in the race, class, and driver names.");
            return value.trim().replace(/\s+/gu," ");
        };
        const names = fields.get("drivers").split(/\r?\n/).map(clean).filter(Boolean);
        if (!names.length || names.length > 16 || names.some(n => [...n].length > 80)) {
            throw new Error("Enter 1–16 drivers, one name per line, up to 80 characters each.");
        }
        if (new Set(names.map(n => n.toLocaleLowerCase())).size !== names.length) {
            throw new Error("Give each driver a different name so the pits can tell them apart.");
        }
        const duration = Number(fields.get("duration"));
        if (!Number.isInteger(duration) || duration < 30 || duration > 1800) throw new Error("Enter a duration from 30 to 1800 seconds.");
        const title = clean(fields.get("title"));
        if (!title) throw new Error("Enter a race or heat name.");
        return {title,category:clean(fields.get("category")),mode:fields.get("mode"),durationMs:duration*1000,
            names,banter:fields.has("banter"),guestStart:fields.has("guestStart"),voice:announcer.value,soundPack:audio?.normalize(fields.get("soundPack")) ?? "voice"};
    }
    form.addEventListener("submit",async event => {
        event.preventDefault();
        if (starting || heat) return;
        let options;
        try { options = setupValues(); } catch(error) { updateText(setupStatus,error.message);return; }
        stopPreview();
        void audio?.unlock();
        void audio?.prepare(options.voice);
        if (options.guestStart) void audio?.prepareGuest();
        if (options.banter && options.voice !== "off") void audio?.prepareChaos();
        starting = true;
        const fieldset = form.querySelector("fieldset");
        fieldset.disabled = true;
        updateText(setupStatus,"Getting the live board ready…");
        try {
            const result = await request({action:"claim",title:options.title,category:options.category,
                mode:options.mode,durationMs:options.durationMs});
            if (!result.race?.id || !result.token) throw new Error("Couldn’t confirm the live controller slot.");
            const value = {
                ...options,id:result.race.id,token:result.token,state:"countdown",
                goAt:performance.now() + COUNTDOWN,stoppedAt:0,lastRequest:0,
                lastCountdown:null,terminalSent:false,lost:false,retry:false,radio:calls.newRadio(),
                drivers:options.names.map((name,i) => ({name,laps:0,bestMs:null,lastMs:null,totalMs:0,recent:[],
                    nextDemo:2500+Math.floor(Math.random()*2300)+i*80}))
            };
            heat = value;
            setup.hidden = true;panel.hidden = false;
            updateText(el("control-race-name"),value.title);
            updateText(el("control-category"),value.category || "No class set");
            updateText(el("control-mode-label"),value.mode === "demo" ? "DEMO / SIMULATED LAPS" : "MANUAL / TAP TO COUNT LAPS");
            showSync("Connecting to the live board…");
            updateText(radioStatus,"Waiting for the start");
            createCards(value);draw(value);
            el("control-race-name").focus({preventScroll:true});panel.scrollIntoView({block:"start"});
            void takeWakeLock(value);
            heartbeat();tickTimer = setInterval(heartbeat,80);
        } catch(error) {
            audio?.stopVoice();
            updateText(setupStatus,error.status === 409 ?
                "Another phone is controlling a heat. View the live board or wait for that heat to end." :
                "Couldn’t start the live heat. " + (error.name === "AbortError" ? "Check your connection and retry." : error.message));
        } finally {
            starting = false;fieldset.disabled = Boolean(heat);
        }
    });
    soundPack.addEventListener("change",()=>{
        stopPreview();
        audio?.save(soundPack.value);
        updateAnnouncer();
    });
    announcer.addEventListener("change",()=>{
        stopPreview();
        voicePreference = announcer.value;
        audio?.saveVoice(voicePreference);
        void audio?.prepare(voicePreference);
    });
    previewButton.addEventListener("click",async ()=>{
        if (starting || heat) return;
        if (preview?.button === previewButton) { stopPreview("Preview stopped.");return; }
        if (preview) stopPreview();
        const pack = soundPack.value, voice = announcer.value, guest = guestStart.checked;
        const name = soundPack.selectedOptions[0].textContent;
        const failed = "Audio couldn’t start. Check your device audio; the visible countdown still works.";
        const sample = {cancel:null,timer:null,button:previewButton};
        preview = sample;
        updateText(previewButton,"Stop preview");
        updateText(soundStatus,"Starting preview…");
        sample.timer = setTimeout(()=>{ if (preview === sample) stopPreview(failed); },2500);
        // Invoke resume directly from the tap to unlock phone audio.
        const [unlocked] = await Promise.all([audio?.unlock(),audio?.prepare(voice),guest && audio?.prepareGuest()]);
        if (preview !== sample || heat || starting) return;
        clearTimeout(sample.timer);
        sample.cancel = unlocked ? audio.preview(pack,voice,guest) : null;
        if (!sample.cancel) { stopPreview(failed);return; }
        const missing = voice !== "off" && !audio.hasVoice(voice);
        const guestNote = guest ? audio.hasGuest() ? " Real Arnold plays at go." : " Archive clip unavailable; using the normal go cue." : "";
        updateText(soundStatus,missing ? "Announcer unavailable. Previewing the tones instead." :
            "Previewing " + name + (voice === "off" ? "" : " with " + announcer.selectedOptions[0].textContent) + ": 3–2–1, go, a warning, then finish." + guestNote);
        sample.timer = setTimeout(()=>{ if (preview === sample) stopPreview("Preview complete."); },audio.previewMs);
    });
    let lastSample = "";
    sampleButton.addEventListener("click",async ()=>{
        if (starting || heat) return;
        if (preview?.button === sampleButton) { stopPreview("Preview stopped.");return; }
        if (preview) stopPreview();
        const samples = Object.entries(window.DustBowlChaosLines).flatMap(([event,lines])=>
            lines.map((line,i)=>({cue:event+"-"+i,line,event}))).filter(x=>x.cue!==lastSample);
        const choice = samples[Math.floor(Math.random()*samples.length)];
        lastSample = choice.cue;
        const sample = {cancel:null,timer:null,button:sampleButton};
        preview = sample;
        updateText(sampleButton,"Stop sample");
        updateText(soundStatus,"Loading banter…");
        sample.timer = setTimeout(()=>{ if (preview === sample) stopPreview("Banter audio couldn’t load. Try again."); },3500);
        const [unlocked] = await Promise.all([audio?.unlock(),audio?.prepareChaos()]);
        if (preview !== sample || starting || heat) return;
        clearTimeout(sample.timer);
        const place = choice.event === "down" ? 2 : 1;
        const reaction = choice.event === "down" || choice.event === "slow" ? 0 : 2;
        sample.cancel = unlocked ? audio.previewChaos(["p"+place,choice.cue,"r"+reaction]) : null;
        if (!sample.cancel) { stopPreview("Banter audio couldn’t play.");return; }
        updateText(soundStatus,"Sample, P" + place + ": " + choice.line + " " + window.DustBowlBoothReactions[reaction]);
        sample.timer = setTimeout(()=>{ if (preview === sample) stopPreview("Sample complete."); },7400);
    });
    end.addEventListener("click",()=>{
        if (heat?.state === "running" && window.confirm("End this heat and show its current standings as final?")) finish(heat,"finished");
    });
    abort.addEventListener("click",()=>{
        if (active(heat) && window.confirm("Cancel this heat? The live board will mark it canceled.")) finish(heat,"aborted");
    });
    retry.addEventListener("click",()=>void publish());
    reset.addEventListener("click",()=>{
        if (!heat || active(heat)) return;
        if (!heat.terminalSent && !heat.lost && !window.confirm("Final standings haven’t synced yet. Start setting up another heat anyway?")) return;
        releaseWakeLock();
        clearInterval(tickTimer);tickTimer = null;
        pending = false;heat = null;audio?.stopVoice();
        panel.hidden = true;setup.hidden = false;
        form.querySelector("fieldset").disabled = false;
        updateText(setupStatus,"");
        form.elements.namedItem("title").focus();
    });
    document.addEventListener("visibilitychange",()=>{
        if (document.hidden && preview) stopPreview();
        if (document.hidden && active(heat)) audio?.stopVoice();
        if (!document.hidden && active(heat)) { void takeWakeLock(heat);heartbeat(); }
    });
    window.addEventListener("dustbowl:archive-preview",()=>{ if (preview) stopPreview(); });
    window.addEventListener("pagehide",()=>{ if (preview) stopPreview(); });
    window.addEventListener("online",()=>{ if (heat && !heat.lost && !heat.terminalSent) void publish(); });
    window.addEventListener("offline",()=>{
        if (heat && !heat.lost && !heat.terminalSent) showSync("Offline. The on-screen clock and laps still work; viewers aren’t receiving updates.",true);
    });
    window.addEventListener("beforeunload",event=>{
        if (active(heat)) { event.preventDefault();event.returnValue = ""; }
    });
})();
