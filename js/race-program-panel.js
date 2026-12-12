"use strict";

// Race day program panel on the Race Console. The program lives on this device; with sharing
// on, a copy goes to Live Standings for spectators. It never changes the official archive.
(() => {
    const P = window.DustBowlProgram;
    const el = id => document.getElementById(id);
    const section = el("race-program");
    const form = el("program-form");
    const consoleForm = el("control-form");
    if (!P || !section || !form || !consoleForm) return;
    const storeKey = "dustbowl.race-program.v1", shareKey = "dustbowl.race-program-share.v1";
    const list = el("program-list"), next = el("program-next"), classes = el("program-classes");
    const status = el("program-status"), preview = el("program-preview"), stale = el("program-stale");
    const submit = el("program-submit"), cancelEdit = el("program-cancel");
    const shareBox = el("program-share"), shareStatus = el("program-share-status"), takeOver = el("program-replace");
    const importInput = el("program-import"), importBox = el("program-import-preview");
    const field = name => form.elements.namedItem(name);
    const fold = name => name.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
    const say = message => { status.textContent = message; };
    const clock = new Intl.DateTimeFormat([], {hour:"numeric", minute:"2-digit"});
    const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
    const openSections = new Map();
    let program = load(), share = loadShare(), editing = null, editingClass = null, pendingImport = null;

    function load() {
        try { return P.parse(JSON.parse(localStorage.getItem(storeKey) || "null")); } catch { return P.empty(); }
    }
    function save() {
        try { localStorage.setItem(storeKey, JSON.stringify(program)); return true; } catch {
            say("This device couldn’t save the program. Keep this page open until the mains are done.");
            return false;
        }
    }
    function loadShare() {
        try {
            const stored = JSON.parse(localStorage.getItem(shareKey) || "{}");
            return {on:stored.on !== false, token:typeof stored.token === "string" ? stored.token : null};
        } catch { return {on:true, token:null}; }
    }
    const storeShare = () => { try { localStorage.setItem(shareKey, JSON.stringify(share)); } catch { /* Sharing still works this visit. */ } };
    const persist = () => { save();render();scheduleShare(); };

    function button(label, handler, kind = "quiet") {
        const b = document.createElement("button");
        b.type = "button";b.className = kind;b.textContent = label;b.addEventListener("click", handler);
        return b;
    }
    const node = (tag, text, className) => {
        const n = document.createElement(tag);
        if (text != null) n.textContent = text;
        if (className) n.className = className;
        return n;
    };

    // ----- Adding and editing classes -----
    const preset = field("preset");
    for (const c of P.CLASSES) preset.append(new Option(c.label, c.name));
    preset.append(new Option("Other class…", ""));
    for (const [name, value] of Object.entries(P.DEFAULT_FORMAT)) field(name).value = value;
    const pickUnusedPreset = () => {
        const unused = P.CLASSES.find(c => !program.classes.some(x => fold(x.name) === fold(c.name)));
        preset.value = unused ? unused.name : "";
    };
    const className = () => preset.value || field("custom").value;
    const racerLines = () => field("racers").value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const formatValues = () => Object.fromEntries(Object.keys(P.DEFAULT_FORMAT).map(name => [name, Number(field(name).value)]));
    function updatePreview() {
        el("program-custom").hidden = Boolean(preset.value);
        field("custom").required = !preset.value;
        const count = racerLines().length;
        try { preview.textContent = count ? P.describe(count, formatValues()) : "Enter racers to see the heats and mains."; }
        catch (error) { preview.textContent = error.message; }
    }
    function stopEditingClass() {
        editingClass = null;
        submit.textContent = "Add to program";
        cancelEdit.hidden = true;
        field("racers").value = "";
        field("custom").value = "";
        pickUnusedPreset();
        updatePreview();
    }
    form.addEventListener("input", updatePreview);
    form.addEventListener("change", updatePreview);
    form.addEventListener("submit", event => {
        event.preventDefault();
        const raw = {name:className(), racers:racerLines(), format:formatValues()}, wasEditing = Boolean(editingClass);
        try {
            program = wasEditing ? P.updateClass(program, editingClass, raw) : P.addClass(program, raw);
            const saved = wasEditing ? program.classes.find(c => c.id === editingClass) : program.classes[program.classes.length - 1];
            stopEditingClass();
            persist();
            say((wasEditing ? "Saved " : "Added ") + saved.name + ". " + P.describe(saved.racers.length, saved.format));
        } catch (error) { say(error.message); }
    });
    cancelEdit.addEventListener("click", () => { stopEditingClass();say("Edit canceled. Nothing changed."); });

    // ----- Loading a race into On the grid -----
    function loadIntoConsole(row) {
        const race = el("control-race");
        if (race && !race.hidden) {
            if (el("control-reset").hidden) { say("Finish or cancel the current heat before loading the next one.");return; }
            el("control-reset").click();
            if (!race.hidden) return;
        }
        const main = row.item.kind === "main";
        const {names, note} = P.lineup(program, row);
        if (!names.length) { say(note);return; }
        const set = (name, value) => {
            const input = consoleForm.elements.namedItem(name);
            input.value = value;
            input.dispatchEvent(new Event("change", {bubbles:true}));
        };
        set("title", row.title);
        set("category", row.cls.name);
        set("session", main ? "race" : "qualifying");
        set("finishBy", "time");
        set("duration", String((main ? row.cls.format.mainMinutes : row.cls.format.qualifyMinutes) * 60));
        set("drivers", names.join("\n"));
        // Update text before scrolling so the layout above the form doesn't shift mid-scroll.
        const demo = consoleForm.elements.namedItem("mode").value === "demo";
        const message = "Loaded " + row.title + ". Check the drivers, then tap Start race. Keep this heat name so its result joins the program." +
            (note ? " " + note : "") + (demo ? " Timing mode is Demo, so these laps will be simulated." : "");
        say(message);
        el("control-setup-status").textContent = message;
        el("race-setup").scrollIntoView({block:"start"});
        el("control-start").focus({preventScroll:true});
    }

    // ----- Entering results by hand -----
    function parseTime(text) {
        const match = /^(?:(\d{1,3}):)?(\d{1,5}(?:\.\d{1,3})?)$/.exec(text.trim());
        if (!match || (match[1] && Number(match[2]) >= 60)) return NaN;
        return Math.round(((match[1] ? Number(match[1]) * 60 : 0) + Number(match[2])) * 1000);
    }
    function resultEditor(row, item) {
        const {names} = P.lineup(program, row);
        const prior = program.results[row.key];
        const entries = [...new Map([...names, ...(prior?.drivers || []).map(d => d.name)].map(n => [fold(n), n])).values()];
        const box = node("form", null, "program-editor");
        box.append(node("p", "Enter laps and total time (m:ss.s) for each driver. Leave laps at 0 for anyone who didn’t start.", "program-note"));
        for (const name of entries) {
            const d = prior?.drivers.find(x => fold(x.name) === fold(name));
            const line = node("div", null, "program-entry");
            const laps = document.createElement("input");
            Object.assign(laps, {type:"number", inputMode:"numeric", min:0, max:1000, step:1, value:d ? d.laps : 0, name:"laps"});
            laps.setAttribute("aria-label", "Laps for " + name);
            const total = document.createElement("input");
            Object.assign(total, {type:"text", inputMode:"decimal", placeholder:"5:03.2", value:d?.laps ? P.timeText(d.totalMs) : "", name:"time"});
            total.setAttribute("aria-label", "Total time for " + name);
            line.dataset.name = name;
            line.append(node("span", name, "program-entry-name"), laps, total);
            box.append(line);
        }
        const actions = node("div", null, "control-actions");
        const saveButton = node("button", "Save results", "button");
        saveButton.type = "submit";
        actions.append(saveButton, button("Cancel", () => { editing = null;render(); }));
        box.append(actions);
        box.addEventListener("submit", event => {
            event.preventDefault();
            try {
                const drivers = [...box.querySelectorAll(".program-entry")].map(line => {
                    const laps = Number(line.querySelector("[name=laps]").value);
                    const ms = parseTime(line.querySelector("[name=time]").value);
                    if (laps > 0 && !(ms > 0)) throw new Error("Enter a total time like 5:03.2 for " + line.dataset.name + ".");
                    return {name:line.dataset.name, laps, totalMs:laps > 0 ? ms : 0, bestMs:null};
                });
                program = P.record(program, row.key, {source:"manual", drivers});
                editing = null;
                persist();
                say("Saved results for " + row.title + ".");
            } catch (error) { say(error.message); }
        });
        item.append(box);
    }

    // ----- Filling results from a LapMonitor export -----
    importInput.addEventListener("change", async () => {
        const file = importInput.files[0];
        importInput.value = "";
        if (!file) return;
        try {
            if (file.size > 8 * 1024 * 1024) throw new Error("Choose an export under 8 MB.");
            let data;
            try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, "")); } catch { throw new Error("That file isn’t a LapMonitor JSON export."); }
            pendingImport = {races:P.lapmonitorRaces(data), choices:{}};
            say("");
        } catch (error) {
            pendingImport = null;
            say(error.message);
        }
        renderImport();
        if (pendingImport) importBox.scrollIntoView({block:"start"});
    });
    function renderImport() {
        importBox.replaceChildren();
        importBox.hidden = !pendingImport;
        if (!pendingImport) return;
        const result = pendingImport.result = P.matchImport(program, pendingImport.races, pendingImport.choices);
        const rows = P.runOrder(program);
        const filling = result.matches.filter(m => m.key).length;
        importBox.append(node("h3", "LapMonitor export · " + plural(pendingImport.races.length, "race")),
            node("p", "Check where each race goes, then fill the results. Nothing changes until you tap Fill.", "program-note"));
        // A cumulative export repeats earlier races; keep those folded away below the new ones.
        const known = result.matches.filter(m => m.reason === "Already in the program");
        const ol = node("ol", null, "program-import-list"), knownList = node("ol", null, "program-import-list");
        for (const m of result.matches) {
            const li = node("li");
            const when = m.race.date ? clock.format(new Date(m.race.date)) : "";
            li.append(node("strong", (m.race.name || "Race " + (m.index + 1)) + (when ? " · " + when : "")),
                node("p", m.race.drivers.map(d => d.name + " " + plural(d.laps, "lap")).join(" · "), "program-note"));
            const select = document.createElement("select");
            select.setAttribute("aria-label", "Heat for " + (m.race.name || "race " + (m.index + 1)) + (when ? " at " + when : ""));
            select.append(new Option("Skip this race", ""));
            for (const row of rows) select.append(new Option(P.shortTitle(row.cls, row.item) + (program.results[row.key] ? " (replace)" : ""), row.key));
            select.value = m.key;
            select.addEventListener("change", () => { pendingImport.choices[m.index] = select.value;renderImport(); });
            li.append(select);
            const notes = [m.reason, m.replaces ? "Replaces the recorded result" : "",
                m.notCounted.length ? "Not in this heat, not counted: " + m.notCounted.join(", ") : ""].filter(Boolean);
            if (notes.length) li.append(node("p", notes.join(" · "), "program-note"));
            (known.includes(m) ? knownList : ol).append(li);
        }
        const actions = node("div", null, "control-actions");
        const apply = button("Fill " + plural(filling, "heat"), () => {
            program = pendingImport.result.program;
            pendingImport = null;
            persist();renderImport();
            say("Filled " + plural(filling, "heat") + " from LapMonitor.");
        }, "button");
        apply.disabled = !filling;
        actions.append(apply, button("Cancel", () => { pendingImport = null;renderImport();say("Import canceled. Nothing changed."); }));
        if (ol.childElementCount) importBox.append(ol);
        else importBox.append(node("p", "No new races in this export.", "program-note"));
        if (known.length) {
            const earlier = node("details", null, "program-known");
            earlier.open = Boolean(pendingImport.showKnown);
            earlier.addEventListener("toggle", () => { pendingImport.showKnown = earlier.open; });
            earlier.append(node("summary", plural(known.length, "race") + " already in the program"), knownList);
            importBox.append(earlier);
        }
        importBox.append(actions);
    }

    // ----- Run order -----
    const sourceText = {console:"From console timing", demo:"Simulated in demo mode", manual:"Entered by hand", lapmonitor:"From LapMonitor"};
    function heatItem(row, number, nextKey) {
        const result = program.results[row.key];
        const isNext = row.key === nextKey;
        const item = node("li", null, "program-heat" + (result ? " is-done" : isNext ? " is-next" : ""));
        item.dataset.key = row.key;
        const head = node("h3", number + ". " + row.title);
        const {names, bumped, note} = P.lineup(program, row);
        const chip = result ? "Done" : isNext ? "Up next" : names.length ? "" : "Waiting";
        if (chip) head.append(node("span", chip, "program-chip"));
        item.append(head);
        if (names.length) item.append(node("p", "Grid: " + names.map(n => bumped.includes(n) ? n + " (bumped up)" : n).join(", "), "program-grid"));
        if (note) item.append(node("p", note, "program-note"));
        if (result) {
            const order = node("ol", null, "program-results");
            const allowed = new Set((row.item.kind === "qualifier" ? row.item.drivers : row.cls.racers).map(fold));
            const warning = row.item.kind === "qualifier" ? " · not in this heat, not counted" : " · not on this class list";
            for (const d of result.drivers) order.append(node("li", d.name + " · " + P.runText(d) + (allowed.has(fold(d.name)) ? "" : warning)));
            item.append(order, node("p", sourceText[result.source] || "Recorded", "program-note"));
        }
        const actions = node("div", null, "control-actions");
        const load = button("Load into console", () => loadIntoConsole(row), isNext ? "button" : "quiet");
        load.disabled = !names.length;
        const enter = button(result ? "Edit results" : "Enter results", () => { editing = row.key;render(); });
        enter.disabled = !names.length && !result;
        actions.append(load, enter);
        if (result) actions.append(button("Clear result", () => {
            if (!window.confirm("Clear the recorded result for " + row.title + "?")) return;
            program = P.clearResult(program, row.key);persist();say("Cleared " + row.title + ".");
        }));
        item.append(actions);
        if (editing === row.key) resultEditor(row, item);
        return item;
    }

    function classSummary(cls) {
        const box = node("details", null, "program-class");
        const plan = P.structure(cls);
        const done = Object.keys(program.results).filter(k => k.startsWith(cls.id + ":")).length;
        box.append(node("summary", cls.name + " · " + cls.racers.length + " racers · " + done + "/" + (plan.qualifiers.length + plan.mains.length) + " races done"));
        box.append(node("p", P.describe(cls.racers.length, cls.format) + " Qualifiers " + cls.format.qualifyMinutes +
            " min, mains " + cls.format.mainMinutes + " min, up to " + cls.format.size + " cars per race.", "program-note"));
        const ranking = P.qualifying(cls, program.results, plan);
        if (ranking.some(r => r.best)) {
            box.append(node("h3", "Qualifying order"));
            const order = node("ol", null, "program-results");
            for (const r of ranking) order.append(node("li", r.name + " · " + (r.best ? P.runText(r.best) + " (best of " + r.runs.length + ")" : "No laps yet")));
            box.append(order);
        }
        const final = P.standings(cls, program.results, plan);
        if (final) {
            box.append(node("h3", "Final results"));
            const order = node("ol", null, "program-results");
            for (const d of final) order.append(node("li", d.name + " · " + d.main + "-Main · " + P.runText(d)));
            box.append(order);
        }
        const actions = node("div", null, "control-actions");
        if (!done) actions.append(button("Edit racers", () => {
            editingClass = cls.id;
            preset.value = P.CLASSES.some(c => c.name === cls.name) ? cls.name : "";
            field("custom").value = preset.value ? "" : cls.name;
            field("racers").value = cls.racers.join("\n");
            for (const [name, value] of Object.entries(cls.format)) field(name).value = value;
            submit.textContent = "Save class";
            cancelEdit.hidden = false;
            el("program-add").open = true;
            updatePreview();
            field("racers").focus();
            say("Editing " + cls.name + ". Change the racers or format, then tap Save class.");
        }));
        actions.append(button("Remove class", () => {
            if (!window.confirm("Remove " + cls.name + " and its recorded results from this program?")) return;
            if (editingClass === cls.id) stopEditingClass();
            program = P.removeClass(program, cls.id);persist();say("Removed " + cls.name + ".");
        }));
        box.append(actions);
        return box;
    }

    function render() {
        const rows = P.runOrder(program);
        const upcoming = rows.find(row => !program.results[row.key]);
        list.replaceChildren(...P.sections(rows).map(group => {
            const done = group.rows.filter(r => program.results[r.key]).length;
            const auto = done < group.rows.length;
            const box = node("details", null, "program-section");
            box.open = openSections.has(group.label) ? openSections.get(group.label) : auto;
            box.addEventListener("toggle", () => { if (box.open === auto) openSections.delete(group.label); else openSections.set(group.label, box.open); });
            const ol = node("ol", null, "program-list");
            for (const row of group.rows) ol.append(heatItem(row, rows.indexOf(row) + 1, upcoming?.key));
            box.append(node("summary", group.label + " · " + done + "/" + group.rows.length + " done"), ol);
            return box;
        }));
        classes.replaceChildren(...program.classes.map(classSummary));
        el("program-run").hidden = el("program-tools").hidden = !rows.length;
        el("program-order-title").textContent = "Run order · " + plural(rows.length, "race") + " · " +
            rows.filter(row => program.results[row.key]).length + " done";
        next.replaceChildren();
        next.hidden = !rows.length;
        if (upcoming) {
            const {names, note} = P.lineup(program, upcoming);
            const text = node("div");
            text.append(node("p", "UP NEXT", "eyebrow"), node("strong", upcoming.title), node("p", names.length ? names.join(", ") : note, "program-note"));
            const load = button("Load into console", () => loadIntoConsole(upcoming), "button");
            load.disabled = !names.length;
            next.append(text, load);
        } else if (rows.length) next.append(node("p", "Every heat and main is recorded. Final results are under each class below.", "program-note"));
        const built = new Date(program.created);
        stale.hidden = !program.classes.length || built.toDateString() === new Date().toDateString();
        stale.textContent = "This program was built on " + built.toLocaleDateString() + ". Clear it before a new race day.";
    }

    // ----- Sharing with Live Standings -----
    let shareTimer = null, sharing = false, shareAgain = false;
    function scheduleShare(delay = 300) {
        clearTimeout(shareTimer);
        shareTimer = setTimeout(() => void sendShare(false), delay);
    }
    async function sendShare(replace) {
        if (sharing) { shareAgain = true;return; }
        const live = share.on && program.classes.length > 0;
        const body = live ? {action:"publish", program, ...(share.token ? {token:share.token} : {}), ...(replace ? {replace:true} : {})} :
            share.token ? {action:"clear", token:share.token} : null;
        if (!body) {
            shareStatus.textContent = share.on ? "" : "Not shown on Live Standings.";
            takeOver.hidden = true;
            return;
        }
        sharing = true;
        try {
            const response = await fetch("/api/race-program", {method:"POST", cache:"no-store",
                headers:{"Content-Type":"application/json", "X-DustBowl-Program":"1"}, body:JSON.stringify(body)});
            let data = {};
            try { data = await response.json(); } catch { /* Handled by the status below. */ }
            if (response.status === 409 && body.action === "publish") {
                shareStatus.textContent = "Another Race Console is sharing a different program on Live Standings.";
                takeOver.hidden = false;
                return;
            }
            if (response.status !== 409 && !response.ok) {
                throw Object.assign(new Error(response.status === 401 ? "Sign in again to share the program." :
                    data.error || "Live Standings didn’t accept the program."), {status:response.status});
            }
            takeOver.hidden = true;
            share.token = body.action === "publish" ? data.token : null;
            storeShare();
            shareStatus.textContent = body.action === "publish" ? "Shown on Live Standings · updated " + clock.format(new Date()) : "Not shown on Live Standings.";
        } catch (error) {
            shareStatus.textContent = (error.status ? error.message : navigator.onLine ? "Couldn’t reach Live Standings." : "You’re offline.") +
                (error.status && error.status < 500 ? "" : " Retrying soon.");
            if (!error.status || error.status >= 500) scheduleShare(20000);
        } finally {
            sharing = false;
            if (shareAgain) { shareAgain = false;scheduleShare(0); }
        }
    }
    shareBox.checked = share.on;
    shareBox.addEventListener("change", () => { share.on = shareBox.checked;storeShare();scheduleShare(0); });
    takeOver.addEventListener("click", () => {
        if (window.confirm("Show this console’s program on Live Standings instead of the other one?")) void sendShare(true);
    });
    // A server restart forgets the shared copy, so keep it fresh while this page is open.
    setInterval(() => { if (!document.hidden && share.on && program.classes.length) scheduleShare(0); }, 120000);
    window.addEventListener("online", () => scheduleShare(0));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleShare(0); });

    // ----- Console heats, other tabs, clearing -----
    window.addEventListener("dustbowl:heat-finished", event => {
        const report = event.detail, key = P.matchReport(program, report);
        if (!key) return;
        try {
            program = P.record(program, key, P.fromReport(report));
            persist();
            say("Recorded " + report.title + " in the race day program.");
        } catch (error) { say("Couldn’t add that heat to the program: " + error.message); }
    });
    window.addEventListener("storage", event => {
        if (event.key === storeKey) { program = load();render();renderImport(); }
        if (event.key === shareKey) share = loadShare();
    });
    el("program-clear").addEventListener("click", () => {
        if (!window.confirm("Clear today’s program and every result recorded in it? Session history and the archive aren’t affected.")) return;
        program = P.empty();editing = null;pendingImport = null;
        if (editingClass) stopEditingClass();
        persist();renderImport();pickUnusedPreset();updatePreview();
        el("program-add").open = true;
        say("Program cleared.");
    });
    // Keep the race in view while a heat is on track; show the program again between heats.
    const race = el("control-race");
    if (race) new MutationObserver(() => { section.hidden = !race.hidden; }).observe(race, {attributes:true, attributeFilter:["hidden"]});
    el("program-add").open = !program.classes.length;
    pickUnusedPreset();
    updatePreview();
    render();
    scheduleShare(0);
})();
