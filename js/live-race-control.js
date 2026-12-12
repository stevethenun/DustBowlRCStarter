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
    const timing = window.DustBowlTiming;
    const history = window.DustBowlHistory;
    const field = name => form.elements.namedItem(name);
    const clockLimit = value => value.lapTarget ? timing.MAX : Math.min(timing.MAX,
        value.durationMs * (value.session === "practice" ? 2 : 1) + value.graceMs);
    const positions = value => timing.order(value.drivers,value.session);
    const HEARTBEAT = 2000;
    let heat = null, tickTimer = null, starting = false, wakeLock = null;
    let publishing = false, pending = false;
    let preview = null;

    const active = value => value && (value.state === "countdown" || value.state === "running");
    const clock = (ms, roundup = false) => {
        const secs = (roundup ? Math.ceil : Math.floor)(Math.max(0,ms) / 1000);
        return String(Math.floor(secs / 60)).padStart(2,"0") + ":" + String(secs % 60).padStart(2,"0");
    };
    const lapTime = ms => ms == null ? "—" : (ms / 1000).toFixed(3) + " s";
    const signed = ms => ms === null ? "—" : (ms > 0 ? "+" : ms < 0 ? "−" : "") + lapTime(Math.abs(ms));
    const sessionName = {race:"Race",qualifying:"Qualifying",practice:"Practice"};
    const speech = window.speechSynthesis;
    let lastSpoken = -Infinity;
    function stopSpeech() { if (speech?.speaking || speech?.pending) speech.cancel(); }
    function speak(value,message,stamp) {
        if (!message || !speech || !window.SpeechSynthesisUtterance || !value.soundEnabled || value.voice === "off" ||
            document.hidden || speech.speaking || stamp-lastSpoken < 1900 || stamp < value.radio.quietUntil ||
            (!value.lapTarget && [0,10000,30000,60000].some(t => {
                const distance = value.durationMs-stamp-t;
                return distance >= 0 && distance < 2300;
            }))) return false;
        const localVoice = speech.getVoices().find(v=>v.localService && /^en(?:-|$)/i.test(v.lang));
        if (!localVoice) return false;
        lastSpoken = stamp;
        const line = new SpeechSynthesisUtterance(message);
        line.voice = localVoice;
        line.lang = localVoice.lang;
        line.rate = 1.07;
        speech.speak(line);
        value.radio.quietUntil = stamp + 3000;
        return true;
    }
    function play(value,cue) {
        stopSpeech();
        if (value.soundEnabled) audio?.play(value.soundPack,cue,value.voice,value.guestStart);
    }
    function button(label,fn) {
        const b = document.createElement("button");
        b.type = "button";b.className = "quiet";b.textContent = label;b.addEventListener("click",fn);
        return b;
    }
    const ghostChoices = new Map();
    let importedGhosts = [];
    el("timing-ghost-file").addEventListener("change",async event=>{
        const file = event.target.files[0];
        if (!file) return;
        el("timing-ghost-file").value = "";
        try {
            if (file.size > 8*1024*1024) throw new Error("Choose an export under 8 MB.");
            const parsed = history.ghostsFrom(JSON.parse(await file.text()));
            if (!parsed.length) throw new Error("No compatible lap splits found in that export.");
            importedGhosts = parsed;
            refreshGhost();
            const count = [...ghostChoices.keys()].filter(k=>k.startsWith("import:")).length;
            updateText(el("timing-ghost-status"),count ? count+" matching replay option"+(count===1?"":"s")+" added to Ghost driver." :
                "Loaded. Choose a matching session type and finish rule to see these ghosts.");
        } catch (error) { updateText(el("timing-ghost-status"),error.message === "No compatible lap splits found in that export." ||
            error.message === "Choose an export under 8 MB." ? error.message : "Couldn’t read that JSON export."); }
    });
    function refreshGhost() {
        const old = field("ghost").value;
        ghostChoices.clear();
        field("ghost").replaceChildren(new Option("No ghost",""));
        for (const row of history.read().filter(r=>r.mode !== "demo" && r.session===field("session").value &&
            Boolean(r.lapTarget)===(field("finishBy").value==="laps"))) {
            row.drivers.forEach((d,i)=>{
                if (!d.splits?.length || !d.splits.every(ms=>Number.isInteger(ms)&&ms>0&&ms<=timing.MAX)) return;
                const id = row.id+":"+i;
                ghostChoices.set(id,{name:d.name,splits:d.splits});
                field("ghost").append(new Option(d.name+" · "+row.title+" ("+d.laps+" laps)",id));
            });
        }
        importedGhosts.forEach((d,i)=>{
            if (d.session!==field("session").value || d.byLaps!==(field("finishBy").value==="laps")) return;
            ghostChoices.set("import:"+i,d);
            field("ghost").append(new Option(d.name+" · "+d.title+" (file)","import:"+i));
        });
        if (ghostChoices.has(old)) field("ghost").value = old;
    }
    function refreshHistory() {
        refreshGhost();
        const key = el("timing-search").value.toLowerCase().trim(), list = el("timing-history-list");
        list.replaceChildren();
        for (const row of history.read()) {
            if (!([row.title,row.category,row.track,row.notes,...row.drivers.map(d=>d.name)].join(" ").toLowerCase().includes(key))) continue;
            const item = document.createElement("details");item.className="timing-entry";
            const title = document.createElement("summary");
            const desc = document.createElement("p");desc.className = "control-help";
            title.textContent = row.title+" · "+sessionName[row.session]+" · "+new Date(row.date).toLocaleDateString();
            desc.textContent = [row.category,row.mode==="demo" ? "Simulated" : "Manual timing",row.track,row.notes].filter(Boolean).join(" · ");
            const results = document.createElement("ol");
            for (const d of row.drivers) {
                const line = document.createElement("li"), details = document.createElement("details"), label = document.createElement("summary");
                label.textContent = d.name+" · "+d.laps+" laps · Best "+lapTime(d.bestMs);
                const splits = document.createElement("p");splits.className = "control-help";
                splits.textContent = d.splits.map((ms,n)=>(n+1)+": "+lapTime(ms)).join(" • ") || "No scored laps";
                details.append(label,splits);line.append(details);results.append(line);
            }
            const actions = document.createElement("div");actions.className="control-actions";
            actions.append(button("Download CSV",()=>history.exportFile(row,true)),button("Download JSON",()=>history.exportFile(row,false)),
                button("Reuse setup",()=>{
                    if (active(heat) || starting) return;
                    if (heat) reset.click();
                    if (heat) return;
                    for (const k of ["title","category","notes","track","session","mode","units","trackLength"]) field(k).value = row[k] || "";
                    field("finishBy").value = row.lapTarget ? "laps":"time";
                    field("lapTarget").value = row.lapTarget || 10;
                    field("duration").value = row.durationMs/1000;
                    for (const [key,value] of [["minLap",row.minLap],["grace",row.graceMs],["countdown",row.countdownMs],
                        ["target",row.targetMs],["threshold",row.threshold]]) field(key).value = value==null ? "" : value/1000;
                    field("drivers").value = row.drivers.map(d=>d.name).join("\n");
                    controlsChanged();
                    field("title").focus();
                }));
            item.append(title,desc,results,actions);list.append(item);
        }
        if (!list.childElementCount) list.textContent = key ? "No matching sessions." : "Finished sessions appear here.";
    }
    function controlsChanged() {
        const lap = field("finishBy").value === "laps";
        el("timing-duration").hidden = lap;
        el("timing-laps").hidden = !lap;
        field("duration").disabled = lap;
        field("lapTarget").disabled = !lap;
        field("countdown").disabled = field("session").value === "practice";
        refreshGhost();
    }
    const storeRoster = () => { try { localStorage.setItem("dustbowl.timing-roster",field("drivers").value); } catch {} };
    try { field("drivers").value = localStorage.getItem("dustbowl.timing-roster") || ""; } catch {}
    field("drivers").addEventListener("change",storeRoster);
    field("session").addEventListener("change",controlsChanged);
    field("finishBy").addEventListener("change",controlsChanged);
    el("timing-search").addEventListener("input",refreshHistory);
    el("timing-csv").addEventListener("click",()=>{ if (heat?.report) history.exportFile(heat.report,true); });
    el("timing-json").addEventListener("click",()=>{ if (heat?.report) history.exportFile(heat.report,false); });
    const prefsKey = "dustbowl.timing-radio.v1";
    const preferenceFields = ["soundEnabled","shareLive","speakName","speakLaps","speakBest","speakLead","pacemaker","rankInterval"];
    try {
        const prefs = JSON.parse(localStorage.getItem(prefsKey) || "{}");
        for (const name of preferenceFields) {
            const input = field(name);
            if (input.type === "checkbox" && typeof prefs[name] === "boolean") input.checked = prefs[name];
            if (input.type === "number" && /^\d{1,3}$/.test(prefs[name] ?? "")) input.value = prefs[name];
        }
    } catch {}
    for (const name of preferenceFields) field(name).addEventListener("change",()=>{
        try { localStorage.setItem(prefsKey,JSON.stringify(Object.fromEntries(preferenceFields.map(key=>{
            const input = field(key);
            return [key,input.type === "checkbox" ? input.checked : input.value];
        })))); } catch {}
    });
    controlsChanged();refreshHistory();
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
        return Math.min(clockLimit(value),Math.max(0,Math.floor(time - value.goAt)));
    }
    function stage(value, ran) {
        if (value.state === "countdown") return value.session === "practice" ? "ready" : "grid";
        return timing.flagDue(value,ran) ? "grace" : "track";
    }
    function snapshot(value) {
        const elapsedMs = elapsed(value);
        const standings = positions(value).map(({name,laps,bestMs,lastMs,totalMs,done}) =>
            ({name,laps,bestMs,lastMs,totalMs,done}));
        return {state:value.state,elapsedMs,remainingMs:value.lapTarget ? 0 : Math.max(0,value.durationMs-elapsedMs),
            stage:stage(value,elapsedMs),standings};
    }
    async function publish() {
        const value = heat;
        if (!value || !value.shareLive || value.lost || value.terminalSent) return;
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
                if (heat !== value || !active(value)) return;
                if (value.state === "countdown" && value.session === "practice") startRunning(value,performance.now());
                if (value.state !== "running") return;
                if (addLap(value,index,elapsed(value))) { heartbeat();void publish(); }
            });
            const detail = document.createElement("details");detail.className="timing-detail";
            const summary = document.createElement("summary");summary.textContent="Lap details & pit timer";
            const info = document.createElement("p");info.className="control-help";
            const list = document.createElement("ol");list.className="timing-splits";
            const pit = button("Start pit stopwatch",()=>{
                if (driver.pitAt != null) {
                    driver.pitRecorded = performance.now()-driver.pitAt;
                    driver.pitAt = null;
                    pit.textContent = "Start pit stopwatch";
                    draw(value);
                } else {
                    driver.pitAt = performance.now();
                    pit.textContent = "Stop pit stopwatch";
                    if (!tickTimer) tickTimer = setInterval(heartbeat,80);
                }
            });
            const pitTime = document.createElement("p");pitTime.textContent = "Pit: 00:00";
            detail.append(summary,info,list,pit,pitTime);
            card.append(title,stats,lap,detail);driverGrid.append(card);
            driver.view = {laps,best,last,lap,detail,info,list,pitTime};
            detail.addEventListener("toggle",()=>{ if (detail.open) draw(value); });
        });
    }
    function addLap(value,index,stamp) {
        const driver = value.drivers[index];
        if (!timing.accepts(value,driver,stamp)) return false;
        const fastest = Math.min(...value.drivers.map(d=>d.bestMs ?? Infinity));
        const prior = {laps:driver.laps,bestMs:driver.bestMs,lastMs:driver.lastMs,totalMs:driver.totalMs,
            place:positions(value).indexOf(driver)+1,
            bestRank:driver.bestMs===null ? null : 1+value.drivers.filter(d=>d.bestMs!==null && d.bestMs<driver.bestMs).length,
            fastestMs:Number.isFinite(fastest) ? fastest : null};
        const result = timing.cross(value,driver,stamp);
        if (result === "start") return true;
        if (!result) return false;
        if (value.banter) calls.recordLap(value.radio,value.drivers,driver,stamp,prior,d=>timing.order(d,value.session));
        const best = (prior.bestMs === null || driver.bestMs < prior.bestMs) &&
            (value.threshold === null || driver.bestMs <= value.threshold);
        const pref = value.speakName ? driver.name + ". " : "";
        const ghost = timing.ghostDelta(driver.splits,value.ghost?.splits);
        const pace = value.targetMs ? driver.totalMs - value.targetMs*driver.laps : null;
        const gap = ghost ?? pace;
        if (value.speakBest && best) updateText(radioStatus,driver.name+" · New best "+lapTime(driver.bestMs));
        if (!driver.done && value.flagAt === null && (value.lapTarget || stamp < value.durationMs) &&
            !(value.lapTarget && driver.laps===value.lapTarget-1)) {
            const phrase = value.pacemaker && gap !== null ? (gap===0 ? "On pace." :
                (Math.abs(gap)/1000).toFixed(2)+" seconds "+(gap>0?"behind":"ahead")+" of "+(ghost!==null?"the ghost.":"target.")) :
                value.speakLaps ? "Lap "+(driver.lastMs/1000).toFixed(2)+" seconds." : "";
            if (phrase || (value.speakBest && best)) speak(value,pref+(value.speakBest && best?"New best lap. ":"")+phrase,stamp);
        }
        return true;
    }
    function showDriver(value,d,ran,time) {
        const {view} = d;
        if (!view.detail.open) return;
        const stats = timing.stats(d.splits);
        const forecast = !d.done && timing.forecast(value,d);
        const ghost = timing.ghostDelta(d.splits,value.ghost?.splits);
        const speed = value.trackLength && d.totalMs ? value.trackLength*d.laps/(d.totalMs/1000) * (value.units==="mph"?2.236936:3.6) : null;
        const details = [d.startMs===null ? "Waiting for first pass" : "Driver elapsed "+clock(Math.max(0,(d.done || !active(value)?d.lastCross:ran)-d.startMs)),
            d.laps ? "Total "+lapTime(d.totalMs) : "",
            stats ? "Avg "+lapTime(stats.mean)+" · σ "+lapTime(stats.sigma)+" · "+stats.consistency.toFixed(1)+"% consistency" : "",
            stats?.three!=null ? "Best 3 consecutive "+lapTime(stats.three) : "",
            stats?.top5!=null ? "Top 5 avg "+lapTime(stats.top5) : "",
            stats?.top10!=null ? "Top 10 avg "+lapTime(stats.top10) : "",
            speed ? "Avg "+speed.toFixed(1)+" "+(value.units==="mph"?"mph":"km/h") : "",
            forecast ? "Forecast "+forecast.laps+" laps / "+lapTime(forecast.ms) : "",
            value.targetMs ? "Target pace "+signed(d.totalMs-d.laps*value.targetMs)+" · Target forecast "+
                (value.lapTarget ? lapTime(value.lapTarget*value.targetMs) : Math.floor(value.durationMs/value.targetMs)+" laps") : "",
            ghost!==null ? "Ghost ("+value.ghost.name+") "+signed(ghost) : ""];
        updateText(view.info,details.filter(Boolean).join(" • "));
        if (view.list.childElementCount < d.splits.length) {
            const fragment = document.createDocumentFragment();
            for (let i=view.list.childElementCount;i<d.splits.length;i++) {
                const item = document.createElement("li");item.textContent=lapTime(d.splits[i]);fragment.append(item);
            }
            view.list.append(fragment);
        }
        updateText(view.pitTime,"Pit: "+clock(d.pitAt!=null ? time-d.pitAt : d.pitRecorded ?? 0));
    }
    function draw(value, time = performance.now()) {
        const ran = elapsed(value,time);
        const flag = stage(value,ran)==="grace";
        const lapsRun = Math.max(0,...value.drivers.map(d=>d.laps));
        updateText(el("control-clock-label"),flag && active(value) ? "Finish window" :
            value.lapTarget ? "Laps to target" : active(value) ? (value.session==="practice" ? "First driver’s clock" : "Time left") : "Unused time");
        updateText(el("control-remaining"),flag && active(value) ? "FLAG" : value.lapTarget ?
            String(Math.max(0,value.lapTarget-lapsRun)) : clock(value.durationMs - ran,true));
        updateText(el("control-elapsed"),clock(ran));
        const countdown = Math.max(1,Math.ceil((value.goAt - time) / 1000));
        const phaseText = value.state === "countdown" ? value.session === "practice" ? "Ready · waiting for first pass" :
            "Starting in " + countdown : value.state === "running" ? flag ? "Checkered · final crossings" :
            ran < 1100 ? "GO" : sessionName[value.session]+" running" :
            value.state === "finished" ? "Heat finished" : "Heat canceled";
        updateText(phase,phaseText);
        end.hidden = value.state !== "running";
        abort.hidden = !active(value);
        reset.hidden = active(value);
        const sorted = positions(value);
        for (const d of value.drivers) {
            updateText(d.view.laps,"P"+(sorted.indexOf(d)+1)+" · "+d.laps + (d.laps === 1 ? " lap" : " laps")+(d.done?" · Finished":""));
            updateText(d.view.best,"Best: " + lapTime(d.bestMs));
            updateText(d.view.last,"Last: " + lapTime(d.lastMs));
            const first = d.startMs===null && value.session!=="race";
            updateText(d.view.lap,first ? "First pass" : "+ Lap");
            d.view.lap.setAttribute("aria-label",(first?"First pass for ":"Add lap for ") + d.name);
            d.view.lap.disabled = !(value.state === "countdown" && value.session === "practice") &&
                (value.state !== "running" || !timing.accepts(value,d,ran));
            showDriver(value,d,ran,time);
        }
        updateText(el("control-instructions"), value.mode === "demo" ?
            "Simulated laps. Nothing in this heat is an official result." : value.session === "race" ?
            "Tap + Lap at each completed lap. Do not count a launch crossing." :
            "Tap First pass to start that driver’s clock, then + Lap at each completed lap.");
    }
    function finish(value,state, at = elapsed(value)) {
        if (!active(value)) return;
        value.stoppedAt = at;value.state = state;
        releaseWakeLock();
        if (state === "finished") {
            const winner = positions(value)[0];
            updateText(radioStatus,winner?.laps > 0 ? "Checkered flag. "+winner.name+
                (value.session==="practice"?" set the fastest lap.":" wins!") : "Checkered flag. No laps recorded.");
            if (!value.flagCalled) play(value,"finish");
            const report = value.report = history.capture(value);
            updateText(el("timing-save"),history.save(report) ?
                "Saved to this device’s session history. Not an official result." : "History couldn’t be saved on this device. Download a copy below.");
            window.dispatchEvent(new CustomEvent("dustbowl:heat-finished",{detail:report}));
            el("timing-json").hidden = el("timing-csv").hidden = false;
            refreshHistory();
        } else {
            stopSpeech();audio?.stopVoice();
            updateText(radioStatus,"Heat canceled");
        }
        draw(value);
        void publish();
    }
    function startRunning(value,at) {
        value.goAt=at;
        value.state="running";
        if (value.session==="race") value.drivers.forEach(d=>{ d.startMs=0; });
        play(value,"go");
        value.radio.quietUntil = 1800;
        value.ghostIndex = 0;
        value.nextGhost = value.ghost?.splits[0] ?? Infinity;
        updateText(radioStatus,"Go!");
    }
    function heartbeat() {
        const value = heat;
        if (!value) return;
        const time = performance.now();
        if (value.state === "countdown") {
            if (value.session === "practice") {
                if (value.mode === "demo" && time >= value.armedAt+1200) {
                    startRunning(value,value.armedAt+1200);
                    value.drivers[0].nextDemo = 0;
                }
            } else {
                const n = Math.ceil((value.goAt - time) / 1000);
                if (n <= 0) {
                    startRunning(value,value.goAt);
                    void publish();
                } else if (n <= 3 && n !== value.lastCountdown) {
                    value.lastCountdown = n;
                    play(value,n === 3 ? "three" : n === 2 ? "two" : "one");
                }
            }
        }
        if (value.state === "running") {
            const ran = elapsed(value,time);
            if (value.mode === "demo") {
                for (;;) {
                    let index = -1, next = ran+1;
                    value.drivers.forEach((d,i)=>{
                        if (d.nextDemo < next && !d.done) { index = i;next = d.nextDemo; }
                    });
                    if (index < 0) break;
                    addLap(value,index,next);
                    // Stop scheduling passes once further crossings can no longer count.
                    const d = value.drivers[index];
                    d.nextDemo = next >= timing.cutoff(value,d) + (d.startMs===null && value.session!=="race" ? 0 : value.graceMs) ?
                        Infinity : next + value.minLap + 1800 + Math.floor(Math.random() * 3400);
                }
            }
            if (timing.isComplete(value,ran)) {
                finish(value,"finished",ran);
                return;
            }
            if (stage(value,ran)==="grace") {
                if (!value.flagCalled) {
                    value.flagCalled = true;
                    play(value,"finish");
                    updateText(radioStatus,"Checkered flag. Waiting for final crossings.");
                }
            } else if (!document.hidden) {
                const ghostDue = ran >= value.nextGhost && ran-value.nextGhost < 350;
                while (ran >= value.nextGhost) value.nextGhost += value.ghost.splits[++value.ghostIndex] ?? Infinity;
                const call = calls.next(value.radio,value.drivers,ran,value.lapTarget ? Infinity : value.durationMs,value.banter,
                    Math.random,{leaderCalls:value.speakLead,lapTarget:value.lapTarget,order:d=>timing.order(d,value.session)});
                if (call) {
                    updateText(radioStatus,call.label);
                    stopSpeech();
                    if (call.type === "warning" || call.type === "lastlap") play(value,call.cues[0]);
                    else if (value.soundEnabled && call.type === "joke") { if (value.voice !== "off") audio?.callChaos(call.cues); }
                    else if (value.soundEnabled) audio?.call?.(value.voice,call.cues);
                } else if (value.rankInterval && ran >= value.nextRank && ran-value.nextRank < 7000) {
                    const started = positions(value).filter(d=>d.laps).slice(0,3);
                    if (started.length && speak(value,"Standings. "+started.map((d,i)=>(i+1)+". "+d.name).join(". "),ran)) {
                        value.nextRank += value.rankInterval;
                    }
                } else if (value.rankInterval && ran-value.nextRank >= 7000) value.nextRank=ran+value.rankInterval;
                else if (ghostDue && value.soundEnabled && !speech?.speaking && ran>=value.radio.quietUntil) audio?.ghostPass?.();
            }
        }
        draw(value,time);
        if (value.shareLive && !value.lost && !value.terminalSent && !publishing && time - value.lastRequest >= HEARTBEAT) {
            if (active(value) && document.hidden) return;
            void publish();
        }
        if (!active(value) && (value.lost || value.terminalSent || !value.shareLive)) {
            if (!value.drivers.some(d=>d.pitAt!=null)) { clearInterval(tickTimer);tickTimer = null; }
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
        const num = (name,fallback=0) => fields.get(name) ? Number(fields.get(name)) : fallback;
        const duration = num("duration",300), lapTarget = fields.get("finishBy")==="laps" ? num("lapTarget") : 0;
        if (!Number.isInteger(duration) || duration < 30 || duration > 64800) throw new Error("Enter a duration from 30 to 64800 seconds.");
        if (!Number.isInteger(lapTarget) || lapTarget < 0 || lapTarget > timing.LAP_LIMIT) throw new Error("Enter a valid lap target.");
        const title = clean(fields.get("title"));
        if (!title) throw new Error("Enter a race or heat name.");
        const {checked:soundEnabled} = field("soundEnabled");
        const rank = num("rankInterval");
        if (rank && rank < 10) throw new Error("Standings announcements must be at least 10 seconds apart (or 0 to turn them off).");
        return {title,category:clean(fields.get("category")),mode:fields.get("mode"),durationMs:duration*1000,lapTarget,
            session:fields.get("session"),shareLive:fields.has("shareLive"),soundEnabled,
            minLap:Math.round(num("minLap",1)*1000),graceMs:num("grace",20)*1000,countdownMs:num("countdown",3)*1000,
            track:clean(fields.get("track")),notes:clean(fields.get("notes")),trackLength:num("trackLength"),units:fields.get("units"),
            targetMs:num("target",null) === null ? null : Math.round(num("target")*1000),
            threshold:num("threshold",null) === null ? null : Math.round(num("threshold")*1000),
            ghost:ghostChoices.get(fields.get("ghost")),rankInterval:rank*1000,
            speakLaps:fields.has("speakLaps"),speakName:fields.has("speakName"),speakLead:fields.has("speakLead"),speakBest:fields.has("speakBest"),pacemaker:fields.has("pacemaker"),
            names,banter:fields.has("banter"),guestStart:fields.has("guestStart"),voice:announcer.value,soundPack:audio?.normalize(fields.get("soundPack")) ?? "voice"};
    }
    form.addEventListener("submit",async event => {
        event.preventDefault();
        if (starting || heat) return;
        let options;
        try { options = setupValues(); } catch(error) { updateText(setupStatus,error.message);return; }
        stopPreview();
        storeRoster();lastSpoken = -Infinity;
        if (options.soundEnabled) void audio?.unlock();
        if (options.soundEnabled) void audio?.prepare(options.voice);
        if (options.soundEnabled && options.guestStart) void audio?.prepareGuest();
        if (options.soundEnabled && options.banter && options.voice !== "off") void audio?.prepareChaos();
        starting = true;
        const fieldset = form.querySelector("fieldset");
        fieldset.disabled = true;
        updateText(setupStatus,"Getting the live board ready…");
        try {
            const result = options.shareLive ? await request({action:"claim",title:options.title,category:options.category,
                mode:options.mode,durationMs:options.durationMs,lapTarget:options.lapTarget,session:options.session,graceMs:options.graceMs}) : null;
            if (options.shareLive && (!result?.race?.id || !result?.token)) throw new Error("Couldn’t confirm the live controller slot.");
            const armedAt = performance.now();
            const value = {
                ...options,id:result?.race.id,token:result?.token,state:"countdown",flagAt:null,flagCalled:false,
                armedAt,goAt:armedAt+options.countdownMs,stoppedAt:0,lastRequest:0,nextRank:options.rankInterval,
                lastCountdown:null,terminalSent:false,lost:false,retry:false,radio:calls.newRadio(),
                drivers:options.names.map((name,i) => timing.racer(name,options.minLap+1500+Math.floor(Math.random()*2300)+i*80))
            };
            heat = value;
            setup.hidden = true;panel.hidden = false;
            updateText(el("control-race-name"),value.title);
            updateText(el("control-category"),value.category || "No class set");
            updateText(el("control-mode-label"),(value.mode === "demo" ? "DEMO / " : "MANUAL / ") + sessionName[value.session].toUpperCase());
            showSync(value.shareLive ? "Connecting to the live board…" : "Local timing only. This heat is not shared.");
            updateText(el("timing-save"),"");
            el("timing-csv").hidden = el("timing-json").hidden = true;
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
        if (heat.shareLive && !heat.terminalSent && !heat.lost && !window.confirm("Final standings haven’t synced yet. Start setting up another heat anyway?")) return;
        releaseWakeLock();
        clearInterval(tickTimer);tickTimer = null;
        pending = false;heat = null;stopSpeech();audio?.stopVoice();
        panel.hidden = true;setup.hidden = false;
        form.querySelector("fieldset").disabled = false;
        updateText(setupStatus,"");
        controlsChanged();
        form.elements.namedItem("title").focus();
    });
    document.addEventListener("visibilitychange",()=>{
        if (document.hidden && preview) stopPreview();
        if (document.hidden && active(heat)) { stopSpeech();audio?.stopVoice(); }
        if (!document.hidden && active(heat)) { void takeWakeLock(heat);heartbeat(); }
    });
    window.addEventListener("dustbowl:archive-preview",()=>{ if (preview) stopPreview(); });
    window.addEventListener("pagehide",()=>{ if (preview) stopPreview(); });
    window.addEventListener("online",()=>{ if (heat && !heat.lost && !heat.terminalSent) void publish(); });
    window.addEventListener("offline",()=>{
        if (heat?.shareLive && !heat.lost && !heat.terminalSent) showSync("Offline. The on-screen clock and laps still work; viewers aren’t receiving updates.",true);
    });
    window.addEventListener("beforeunload",event=>{
        if (active(heat)) { event.preventDefault();event.returnValue = ""; }
    });
})();
