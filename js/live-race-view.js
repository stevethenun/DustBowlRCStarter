"use strict";

(() => {
    const get = id => document.getElementById(id);
    const status = get("lv-feed");
    const screen = get("lv-screen");
    const wait = get("lv-wait");
    const session = get("lv-session");
    const rows = get("lv-rows");
    const activeStates = new Set(["countdown", "running"]);
    const states = {
        countdown:"On the grid • starting",
        running:"On the track • running",
        finished:"Checkered flag • finished",
        aborted:"Stopped • no official result",
    };
    const localClock = new Intl.DateTimeFormat("en-US", {
        timeZone:"America/Chicago", hour:"numeric", minute:"2-digit", second:"2-digit", timeZoneName:"short"
    });
    const STALE_MS = 10000;
    let current = null, ageAtFetch = 0, fetchedAt = 0, problem = "", timeoutId, request, clockId;
    let renderedStandings = null;
    const write = (element, value) => { if (element.textContent !== value) element.textContent = value; };

    function clockText(ms, ceil = true) {
        const seconds = (ceil ? Math.ceil : Math.floor)(Math.max(0, ms) / 1000);
        return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    }

    function lapText(ms) {
        if (!Number.isFinite(ms) || ms <= 0) return "—";
        const seconds = ms / 1000;
        if (seconds < 60) return seconds.toFixed(3);
        return Math.floor(seconds / 60) + ":" + (seconds % 60).toFixed(3).padStart(6, "0");
    }

    function badge(message, tone = "") {
        write(status, message);
        status.dataset.tone = tone;
    }

    function paintClock() {
        if (!current) return;
        const sinceFetch = Math.max(0, performance.now() - fetchedAt);
        const isActive = activeStates.has(current.state);
        const stale = isActive && ageAtFetch + sinceFetch > STALE_MS;
        const now = current.state === "running" && !stale && !problem ? sinceFetch + ageAtFetch : 0;
        const lapTarget = current.lapTarget || 0;
        const finishWindow = current.stage === "grace" || (!lapTarget && current.state === "running" && current.remainingMs === 0 && current.session !== "practice");
        const cap = 64800000;
        const elapsed = Math.min(cap, current.elapsedMs + now);
        const left = Math.max(0, current.remainingMs - now);
        const lapsLeft = Math.max(0,lapTarget-Math.max(0,...current.standings.map(d=>d.laps)));
        write(get("lv-clock-label"), finishWindow && isActive ? "Finish window" : lapTarget ? "Laps to target" :
            current.state === "countdown" ? "Session duration" : isActive ? (current.session==="practice"?"First driver’s clock":"Time left") : "Unused time");
        write(get("lv-clock"), finishWindow && isActive ? "FLAG" : lapTarget ? String(lapsLeft) : clockText(left));
        write(get("lv-elapsed"), "Elapsed " + clockText(elapsed, false));
        if (problem) badge(problem === "offline" ? "Offline • last update shown" : "Feed unavailable • last update shown", "warn");
        else if (stale) badge("Controller paused • last update shown", "warn");
        else if (current.state === "running") badge("Receiving live updates", "fresh");
        else if (current.state === "countdown") badge("Ready at the line", "fresh");
        else if (current.endReason === "connection_lost") badge("Controller disconnected • heat stopped", "warn");
        else badge(current.state === "finished" ? "Heat finished" : "Heat stopped");
    }

    function drawRows(collection) {
        const signature = JSON.stringify(collection);
        if (signature === renderedStandings) return;
        const fragment = document.createDocumentFragment();
        collection.forEach((driver, index) => {
            const tr = document.createElement("tr");
            for (const [value, cls] of [[index + 1,""],[driver.name + (driver.done ? " ✓" : ""),""],[driver.laps,"lv-laps"],[lapText(driver.lastMs),"lv-time"],[lapText(driver.bestMs),"lv-time"]]) {
                const td = document.createElement("td");
                td.textContent = value;
                if (cls) td.className = cls;
                tr.append(td);
            }
            fragment.append(tr);
        });
        rows.replaceChildren(fragment);
        renderedStandings = signature;
        get("lv-no-drivers").hidden = collection.length > 0;
    }

    function showRace(race, serverNow) {
        current = race;
        fetchedAt = performance.now();
        ageAtFetch = Math.max(0, serverNow - race.updatedAt);
        wait.hidden = true;
        session.hidden = false;
        write(get("lv-title"), race.title);
        write(get("lv-phase"), race.state === "countdown" && race.stage === "ready" ? "Ready • waiting for first pass" :
            race.state === "running" && race.stage === "grace" ? "Checkered • final crossings" : states[race.state]);
        write(get("lv-category"), race.category || "Open practice");
        write(get("lv-mode"), (race.mode === "demo" ? "DEMO • simulated laps" : "MANUAL TIMING • unofficial") +
            " · " + ({race:"Race",qualifying:"Qualifying",practice:"Practice · fastest lap"}[race.session] || "Race"));
        const stamp = new Date(race.updatedAt);
        write(get("lv-fresh"), Number.isNaN(+stamp) ? "Latest controller snapshot" : "Last controller update: " + localClock.format(stamp));
        drawRows(Array.isArray(race.standings) ? race.standings : []);
        paintClock();
        document.dispatchEvent(new CustomEvent("dustbowl:live-race", {detail:race}));
    }

    function showWait() {
        wait.hidden = false;
        session.hidden = true;
        get("lv-sign-in").hidden = problem !== "sign-in";
        if (problem === "sign-in") {
            badge("Sign-in needed", "warn");
            write(get("lv-wait-title"), "Sign in to follow the race");
            write(get("lv-wait-copy"), "Live standings are only available to signed-in club members.");
        } else if (problem) {
            badge(problem === "offline" ? "You’re offline" : "Feed unavailable", "warn");
            write(get("lv-wait-title"), "Live feed unavailable");
            write(get("lv-wait-copy"), "This page will retry when it can. Official results are in the archive.");
        } else {
            badge("Waiting for a controller");
            write(get("lv-wait-title"), "No heat on the board");
            write(get("lv-wait-copy"), "Standings appear automatically when an organizer opens a heat in Dust Bowl Race Control.");
        }
    }

    function plan(ms) {
        clearTimeout(timeoutId);
        if (!document.hidden && problem !== "sign-in") timeoutId = setTimeout(poll, ms);
    }

    async function poll() {
        clearTimeout(timeoutId);
        if (document.hidden || request || problem === "sign-in") return;
        if (!navigator.onLine) {
            problem = "offline";
            if (current) paintClock(); else showWait();
            plan(5000);
            return;
        }
        const controller = new AbortController();
        request = controller;
        const deadline = setTimeout(() => controller.abort(), 5000);
        try {
            const response = await fetch("/api/live-race", {cache:"no-store", signal:controller.signal});
            if (response.status === 401) {
                problem = "sign-in";
                current = null;
                rows.replaceChildren();
                renderedStandings = null;
                showWait();
                return;
            }
            if (!response.ok) throw new Error("Unavailable");
            const data = await response.json();
            if (!data || !Number.isFinite(data.serverNow) || !("race" in data)) throw new Error("Invalid snapshot");
            if (data.race && (!Object.hasOwn(states, data.race.state) || !Number.isFinite(data.race.updatedAt) ||
                ![data.race.durationMs, data.race.elapsedMs, data.race.remainingMs].every(Number.isFinite))) throw new Error("Invalid heat");
            problem = "";
            if (data.race) showRace(data.race, data.serverNow);
            else {
                current = null;
                showWait();
                document.dispatchEvent(new CustomEvent("dustbowl:live-race", {detail:null}));
            }
        } catch {
            problem = navigator.onLine ? "network" : "offline";
            if (current) paintClock(); else showWait();
        } finally {
            clearTimeout(deadline);
            request = null;
            plan(!problem && current && activeStates.has(current.state) ? 2000 : 5000);
        }
    }

    screen.addEventListener("click", () => {
        const big = document.body.classList.toggle("lv-big");
        screen.setAttribute("aria-pressed", String(big));
        write(screen, big ? "Exit big screen mode" : "Big screen mode");
    });
    document.addEventListener("visibilitychange", () => {
        clearInterval(clockId);
        if (document.hidden) clearTimeout(timeoutId);
        else {
            clockId = setInterval(paintClock, 250);
            poll();
        }
    });
    window.addEventListener("online", poll);
    window.addEventListener("offline", () => {
        if (problem === "sign-in") return;
        problem = "offline";
        if (current) paintClock(); else showWait();
    });
    if (!document.hidden) clockId = setInterval(paintClock, 250);
    poll();
})();
