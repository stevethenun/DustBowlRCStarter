"use strict";

// The race day program on Live Standings: run order, grids, results and final order, as
// shared by the Race Console. Read-only; it refreshes while the page is open.
(() => {
    const P = window.DustBowlProgram;
    const get = id => document.getElementById(id);
    const panel = get("lv-program");
    if (!P || !panel) return;
    const nextBox = get("lv-program-next"), run = get("lv-program-run"), classes = get("lv-program-classes"), stamp = get("lv-program-stamp");
    const clock = new Intl.DateTimeFormat("en-US", {timeZone:"America/Chicago", hour:"numeric", minute:"2-digit", timeZoneName:"short"});
    const openSections = new Map(), openClasses = new Set();
    let program = null, updatedAt = null, live = null, timer = null, busy = false, drawn = "";
    const node = (tag, text, className) => {
        const n = document.createElement(tag);
        if (text != null) n.textContent = text;
        if (className) n.className = className;
        return n;
    };

    function onTrackKey() {
        if (!program || !live || !["countdown", "running"].includes(live.state)) return null;
        return P.matchReport(program, {title:live.title, category:live.category});
    }

    function heatItem(row, number, nextKey, liveKey) {
        const result = program.results[row.key];
        const state = result ? "done" : row.key === liveKey ? "live" : row.key === nextKey ? "next" : "";
        const item = node("li", null, "program-heat" + (state ? " is-" + state : ""));
        const head = node("h3", number + ". " + row.title);
        const {names, bumped, note} = P.lineup(program, row);
        const chip = {done:"Done", live:"On track", next:"Up next"}[state] || (names.length ? "" : "Waiting");
        if (chip) head.append(node("span", chip, "program-chip"));
        item.append(head);
        if (names.length) item.append(node("p", "Grid: " + names.map(n => bumped.includes(n) ? n + " (bumped up)" : n).join(", "), "program-grid"));
        if (note) item.append(node("p", note, "program-note"));
        if (result) {
            const order = node("ol", null, "program-results");
            for (const d of result.drivers) order.append(node("li", d.name + " · " + P.runText(d)));
            item.append(order);
        }
        return item;
    }

    function classSummary(cls) {
        const box = node("details", null, "program-class");
        box.open = openClasses.has(cls.name);
        box.addEventListener("toggle", () => { if (box.open) openClasses.add(cls.name); else openClasses.delete(cls.name); });
        const plan = P.structure(cls);
        box.append(node("summary", cls.name + " · " + cls.racers.length + " racers"));
        box.append(node("p", P.describe(cls.racers.length, cls.format), "program-note"));
        const ranking = P.qualifying(cls, program.results, plan);
        if (ranking.some(r => r.best)) {
            box.append(node("h3", "Qualifying order"));
            const order = node("ol", null, "program-results");
            for (const r of ranking) order.append(node("li", r.name + " · " + (r.best ? P.runText(r.best) : "No laps yet")));
            box.append(order);
        }
        const final = P.standings(cls, program.results, plan);
        if (final) {
            box.append(node("h3", "Final results"));
            const order = node("ol", null, "program-results");
            for (const d of final) order.append(node("li", d.name + " · " + d.main + "-Main · " + P.runText(d)));
            box.append(order);
        }
        return box;
    }

    function render() {
        const liveKey = onTrackKey();
        const signature = JSON.stringify([program, updatedAt, liveKey]);
        if (signature === drawn) return;
        drawn = signature;
        panel.hidden = !program?.classes.length;
        if (panel.hidden) return;
        const rows = P.runOrder(program);
        const upcoming = rows.find(row => !program.results[row.key] && row.key !== liveKey);
        const onTrack = rows.find(row => row.key === liveKey);
        stamp.textContent = updatedAt ? "Updated " + clock.format(new Date(updatedAt)) + " by the Race Console." : "";
        nextBox.replaceChildren();
        for (const [label, row, className] of [["ON TRACK", onTrack, "eyebrow program-live"], ["UP NEXT", upcoming, "eyebrow"]]) {
            if (!row) continue;
            const {names, note} = P.lineup(program, row);
            const text = node("div");
            text.append(node("p", label, className), node("strong", row.title), node("p", names.length ? names.join(", ") : note, "program-note"));
            nextBox.append(text);
        }
        if (!onTrack && !upcoming) nextBox.append(node("p", "Every heat and main is in. Final results are under each class.", "program-note"));
        run.replaceChildren(...P.sections(rows).map(group => {
            const done = group.rows.filter(r => program.results[r.key]).length;
            const auto = done < group.rows.length;
            const box = node("details", null, "program-section");
            box.open = openSections.has(group.label) ? openSections.get(group.label) : auto;
            box.addEventListener("toggle", () => { if (box.open === auto) openSections.delete(group.label); else openSections.set(group.label, box.open); });
            const ol = node("ol", null, "program-list");
            for (const row of group.rows) ol.append(heatItem(row, rows.indexOf(row) + 1, upcoming?.key, liveKey));
            box.append(node("summary", group.label + " · " + done + "/" + group.rows.length + " done"), ol);
            return box;
        }));
        classes.replaceChildren(...program.classes.map(classSummary));
    }

    async function poll() {
        clearTimeout(timer);
        if (document.hidden || busy) return;
        busy = true;
        try {
            const response = await fetch("/api/race-program", {cache:"no-store"});
            if (!response.ok) throw new Error("Unavailable");
            const data = await response.json();
            program = data?.program ? P.parse({...data.program, id:"shared-program"}) : null;
            updatedAt = Number.isFinite(data?.updatedAt) ? data.updatedAt : null;
            render();
        } catch { /* Keep the last program on screen and try again. */ } finally {
            busy = false;
            if (!document.hidden) timer = setTimeout(poll, 15000);
        }
    }
    document.addEventListener("dustbowl:live-race", event => { live = event.detail;if (program) render(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(timer); else poll(); });
    window.addEventListener("online", poll);
    poll();
})();
