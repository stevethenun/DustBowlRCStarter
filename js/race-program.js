"use strict";

// Race-day program: qualifying heats and mains for each class. The console device keeps it
// and can share a copy for spectators. Qualifying works like most club timing: every run
// is ranked by most laps in the least time, a racer's best run counts and their next-best
// run breaks ties. Mains are gridded from that ranking and lower mains run first. With
// bump-ups, a lower main's top finishers start at the back of the next main up.
(() => {
    const CLASSES = [
        {name:"2WD Brushed", label:"2WD Brushed"},
        {name:"2WD Brushless", label:"2WD Brushless"},
        {name:"4WD Brushless", label:"4WD Brushless"},
        {name:"Open", label:"Open (unlimited)"}
    ];
    const DEFAULT_FORMAT = {size:4, rounds:3, qualifyMinutes:5, mainMinutes:6, bumps:0};
    const LIMITS = {size:[2,10,"Cars per race"], rounds:[1,3,"Qualifying rounds"],
        qualifyMinutes:[1,15,"Qualifier length (minutes)"], mainMinutes:[1,30,"Main length (minutes)"],
        bumps:[0,3,"Bump-ups"]};
    const MAX_RACERS = 40, MAX_CLASSES = 8, MAX_MS = 18 * 3600 * 1000;
    const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const fold = name => String(name).trim().replace(/\s+/gu," ").toLocaleLowerCase();
    const plain = (value, max, label) => {
        if (typeof value !== "string" || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)) throw new Error("Use plain text for the " + label + ".");
        const text = value.trim().replace(/\s+/gu," ");
        if (!text || [...text].length > max) throw new Error("Enter a " + label + " of 1–" + max + " characters.");
        return text;
    };

    function cleanFormat(raw = {}) {
        const format = {};
        for (const [key,[low,high,label]] of Object.entries(LIMITS)) {
            const value = raw[key] ?? DEFAULT_FORMAT[key];
            if (!Number.isInteger(value) || value < low || value > high) throw new Error(label + " must be a whole number from " + low + " to " + high + ".");
            format[key] = value;
        }
        if (format.bumps >= format.size) throw new Error("Leave at least one direct spot in each main: use fewer bump-ups than cars per race.");
        return format;
    }

    // The fewest heats of at most `size` cars, in entry order, sizes differing by at most one.
    function splitHeats(racers, size) {
        const count = Math.ceil(racers.length / size);
        const base = Math.floor(racers.length / count), extra = racers.length % count;
        const heats = [];
        for (let i = 0, at = 0; i < count; i++) {
            const n = base + (i < extra ? 1 : 0);
            heats.push(racers.slice(at, at += n));
        }
        return heats;
    }

    // Mains from the top. Each main except the lowest keeps `bumps` spots at the back of its
    // grid for the top finishers of the main below it. Straight mains fill from the top, but
    // nobody is left to race a main alone when the main above can spare a car.
    function ladder(count, size, bumps) {
        if (count <= size) return [{direct:count, bumps:0}];
        const mains = [];
        let left = count;
        while (left > size) {
            mains.push({direct:size - bumps, bumps});
            left -= size - bumps;
        }
        if (left === 1 && !bumps && mains[mains.length - 1].direct >= 3) {
            mains[mains.length - 1].direct--;
            left++;
        }
        mains.push({direct:left, bumps:0});
        return mains;
    }

    function structure(cls) {
        const groups = splitHeats(cls.racers, cls.format.size);
        const qualifiers = [];
        for (let round = 1; round <= cls.format.rounds; round++) {
            groups.forEach((drivers, i) => qualifiers.push({key:cls.id + ":q" + round + "." + (i + 1), kind:"qualifier",
                round, heat:i + 1, heats:groups.length, drivers}));
        }
        const steps = ladder(cls.racers.length, cls.format.size, cls.format.bumps);
        if (steps.length > LETTERS.length) throw new Error("That format needs more than 26 mains. Use more cars per race or fewer bump-ups.");
        let from = 0;
        const mains = steps.map((step, tier) => {
            const main = {key:cls.id + ":m" + LETTERS[tier], kind:"main", tier, letter:LETTERS[tier], direct:step.direct, bumps:step.bumps, from};
            from += step.direct;
            return main;
        });
        return {qualifiers, mains};
    }

    function title(cls, item) {
        return item.kind === "qualifier" ?
            cls.name + " · Qualifier " + item.round + (item.heats > 1 ? " · Heat " + item.heat : "") :
            cls.name + " · " + item.letter + "-Main";
    }

    // Short enough for a phone's dropdown: "2WD Brushed · Q2 H1", "Open · A-Main".
    const shortTitle = (cls, item) => cls.name + " · " + (item.kind === "qualifier" ?
        "Q" + item.round + (item.heats > 1 ? " H" + item.heat : "") : item.letter + "-Main");

    function describe(count, rawFormat) {
        if (!Number.isInteger(count) || count < 1) return "";
        const format = cleanFormat(rawFormat);
        const plan = structure({id:"preview", racers:Array.from({length:count}, (_, i) => "Racer " + i), format});
        const heats = plan.qualifiers.length / format.rounds;
        const mains = plan.mains.map(m => m.letter + "-Main").reverse();
        const top = plan.mains[0];
        const a = top.bumps ? "A-Main: top " + top.direct + " qualifier" + (top.direct === 1 ? "" : "s") + " + " +
            (top.bumps === 1 ? "the B-Main winner" : "the top " + top.bumps + " from the B-Main") : "A-Main: " +
            (plan.mains.length === 1 ? "everyone" : "top " + top.direct + " qualifiers");
        return count + " racer" + (count === 1 ? "" : "s") + ": " + heats + " heat" + (heats === 1 ? "" : "s") + " per round × " +
            format.rounds + " qualifying round" + (format.rounds === 1 ? "" : "s") + ", then " + mains.join(", then ") + " (" + a + "). " +
            (plan.qualifiers.length + plan.mains.length) + " races.";
    }

    const byRun = (a, b) => b.laps - a.laps || a.totalMs - b.totalMs;
    const NO_RUN = {laps:0, totalMs:Infinity};

    // Every racer's qualifying runs, ranked: best run, then next-best run, then best lap, then entry order.
    function qualifying(cls, results, plan = structure(cls)) {
        const runs = new Map(cls.racers.map(name => [fold(name), []]));
        for (const heat of plan.qualifiers) {
            const result = results[heat.key];
            if (!result) continue;
            const inHeat = new Set(heat.drivers.map(fold)), seen = new Set();
            for (const d of result.drivers) {
                const key = fold(d.name);
                if (!inHeat.has(key) || seen.has(key)) continue;
                seen.add(key);
                if (d.laps > 0) runs.get(key).push({round:heat.round, laps:d.laps, totalMs:d.totalMs, bestMs:d.bestMs ?? null});
            }
        }
        return cls.racers.map((name, entry) => {
            const list = runs.get(fold(name)).sort(byRun);
            const lap = Math.min(...list.map(r => r.bestMs ?? Infinity));
            return {name, entry, runs:list, best:list[0] ?? null, bestLapMs:Number.isFinite(lap) ? lap : null};
        }).sort((a, b) => byRun(a.best ?? NO_RUN, b.best ?? NO_RUN) || byRun(a.runs[1] ?? NO_RUN, b.runs[1] ?? NO_RUN) ||
            (a.bestLapMs ?? Infinity) - (b.bestLapMs ?? Infinity) || a.entry - b.entry);
    }

    const qualifyingDone = (results, plan) => plan.qualifiers.every(q => results[q.key]);

    // A main's finishing order: class racers in its result by laps and time, then anyone on
    // its grid who didn't take the start.
    function finishers(cls, result, gridNames) {
        const racers = new Map(cls.racers.map(name => [fold(name), name]));
        const seen = new Set(), order = [];
        for (const d of [...result.drivers].sort(byRun)) {
            const key = fold(d.name);
            if (!racers.has(key) || seen.has(key)) continue;
            seen.add(key);
            order.push({name:racers.get(key), laps:d.laps, totalMs:d.totalMs});
        }
        for (const name of gridNames) if (!seen.has(fold(name))) { seen.add(fold(name)); order.push({name, laps:0, totalMs:0}); }
        return order;
    }

    // Who starts a main, in grid order. Direct qualifiers come in qualifying order; bump-ups
    // start at the back once the main below has a result.
    function grid(cls, results, main, plan = structure(cls)) {
        if (!qualifyingDone(results, plan)) return {ready:false, drivers:[], bumped:[], waiting:"qualifying"};
        const direct = qualifying(cls, results, plan).slice(main.from, main.from + main.direct).map(r => r.name);
        if (!main.bumps) return {ready:true, drivers:direct, bumped:[], waiting:null};
        const lower = plan.mains[main.tier + 1];
        const lowerResult = results[lower.key];
        if (!lowerResult) return {ready:true, drivers:direct, bumped:[], waiting:lower.letter + "-Main"};
        const bumped = finishers(cls, lowerResult, grid(cls, results, lower, plan).drivers)
            .filter(d => d.laps > 0 && !direct.some(name => fold(name) === fold(d.name))).slice(0, main.bumps).map(d => d.name);
        return {ready:true, drivers:[...direct, ...bumped], bumped, waiting:null};
    }

    // Final class order once every main has a result: A-Main finishers first, then each lower
    // main's finishers who didn't bump up.
    function standings(cls, results, plan = structure(cls)) {
        if (!plan.mains.every(m => results[m.key])) return null;
        const placed = new Set(), order = [];
        for (const main of plan.mains) {
            for (const d of finishers(cls, results[main.key], grid(cls, results, main, plan).drivers)) {
                if (placed.has(fold(d.name))) continue;
                placed.add(fold(d.name));
                order.push({...d, main:main.letter});
            }
        }
        return order;
    }

    // Qualifying rounds first (every class's heats for round 1, then round 2...), then mains
    // from the lowest tier up so bump-ups are known before the main above them.
    function runOrder(program) {
        const plans = program.classes.map(cls => ({cls, plan:structure(cls)}));
        const rows = [];
        const rounds = Math.max(0, ...program.classes.map(c => c.format.rounds));
        for (let round = 1; round <= rounds; round++) {
            for (const {cls, plan} of plans) for (const q of plan.qualifiers) if (q.round === round) rows.push({cls, plan, item:q});
        }
        const tiers = Math.max(0, ...plans.map(p => p.plan.mains.length));
        for (let tier = tiers - 1; tier >= 0; tier--) {
            for (const {cls, plan} of plans) if (plan.mains[tier]) rows.push({cls, plan, item:plan.mains[tier]});
        }
        return rows.map(row => ({...row, key:row.item.key, title:title(row.cls, row.item)}));
    }

    function cleanRacers(lines) {
        const racers = (Array.isArray(lines) ? lines : String(lines).split(/\r?\n/)).map(line => String(line).trim()).filter(Boolean)
            .map(name => plain(name, 80, "racer name"));
        if (racers.length < 1 || racers.length > MAX_RACERS) throw new Error("Enter 1–" + MAX_RACERS + " racers, one per line.");
        if (new Set(racers.map(fold)).size !== racers.length) throw new Error("Give each racer a different name so results match the right driver.");
        return racers;
    }

    function addClass(program, raw) {
        const name = plain(raw.name, 48, "class name");
        if (program.classes.length >= MAX_CLASSES) throw new Error("A program can hold up to " + MAX_CLASSES + " classes.");
        if (program.classes.some(c => fold(c.name) === fold(name))) throw new Error(name + " is already in today’s program.");
        const cls = {id:"c" + (1 + Math.max(0, ...program.classes.map(c => Number(c.id.slice(1)) || 0))), name,
            racers:cleanRacers(raw.racers), format:cleanFormat(raw.format)};
        structure(cls);
        return {...program, classes:[...program.classes, cls]};
    }

    // Late entries: change a class's racers or format in place, before any of its results exist.
    function updateClass(program, id, raw) {
        const index = program.classes.findIndex(c => c.id === id);
        if (index < 0) throw new Error("That class isn’t in the program anymore.");
        if (Object.keys(program.results).some(key => key.startsWith(id + ":"))) {
            throw new Error("Racers can’t change once a result is recorded. Remove the class and add it again.");
        }
        const others = {...program, classes:program.classes.filter(c => c.id !== id)};
        const added = addClass(others, raw);
        const classes = [...program.classes];
        classes[index] = {...added.classes[added.classes.length - 1], id};
        return {...program, classes};
    }

    function removeClass(program, id) {
        return {...program, classes:program.classes.filter(c => c.id !== id),
            results:Object.fromEntries(Object.entries(program.results).filter(([key]) => !key.startsWith(id + ":")))};
    }

    function cleanResult(raw) {
        if (!raw || !Array.isArray(raw.drivers) || raw.drivers.length > 16) throw new Error("Results need 1–16 drivers.");
        const drivers = raw.drivers.map(d => {
            const laps = d.laps, totalMs = d.totalMs, bestMs = d.bestMs ?? null;
            if (!Number.isInteger(laps) || laps < 0 || laps > 1000) throw new Error("Laps must be a whole number from 0 to 1000.");
            if (!Number.isInteger(totalMs) || totalMs < 0 || totalMs > MAX_MS || (laps > 0 && totalMs === 0)) throw new Error("Enter a time for every driver with laps.");
            if (bestMs !== null && (!Number.isInteger(bestMs) || bestMs <= 0 || bestMs > MAX_MS)) throw new Error("Best laps must be positive times.");
            return {name:plain(d.name, 80, "driver name"), laps, totalMs:laps ? totalMs : 0, bestMs};
        }).sort(byRun);
        const result = {source:["console","demo","manual","lapmonitor"].includes(raw.source) ? raw.source : "manual",
            at:typeof raw.at === "string" ? raw.at.slice(0, 40) : new Date().toISOString(), drivers};
        if (typeof raw.ref === "string" && /^[A-Za-z0-9-]{1,64}$/.test(raw.ref)) result.ref = raw.ref;
        return result;
    }

    function record(program, key, raw) {
        if (!runOrder(program).some(row => row.key === key)) throw new Error("That heat isn’t in the program.");
        return {...program, results:{...program.results, [key]:cleanResult(raw)}};
    }

    function clearResult(program, key) {
        const results = {...program.results};
        delete results[key];
        return {...program, results};
    }

    // A finished console heat belongs to the program heat with the same title and class.
    function matchReport(program, report) {
        if (!report || typeof report.title !== "string") return null;
        const row = runOrder(program).find(r => fold(r.title) === fold(report.title) && fold(r.cls.name) === fold(report.category || ""));
        return row ? row.key : null;
    }

    const fromReport = report => ({source:report.mode === "demo" ? "demo" : "console", at:report.date,
        drivers:(report.drivers || []).map(d => ({name:d.name, laps:d.laps, totalMs:d.totalMs, bestMs:d.bestMs ?? null}))});

    const newId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
    const empty = () => ({version:1, id:newId(), created:new Date().toISOString(), classes:[], results:{}});

    // Rebuilds a stored program, dropping anything malformed instead of failing the page.
    function parse(raw) {
        let program = empty();
        if (!raw || raw.version !== 1 || !Array.isArray(raw.classes)) return program;
        if (typeof raw.created === "string") program.created = raw.created.slice(0, 40);
        if (typeof raw.id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(raw.id)) program.id = raw.id;
        for (const c of raw.classes.slice(0, MAX_CLASSES)) {
            try {
                const next = addClass(program, c);
                const added = next.classes[next.classes.length - 1];
                if (typeof c.id === "string" && /^c\d{1,4}$/.test(c.id) && !program.classes.some(x => x.id === c.id)) added.id = c.id;
                program = next;
            } catch { /* Skip a class that no longer validates. */ }
        }
        for (const [key, value] of Object.entries(raw.results && typeof raw.results === "object" ? raw.results : {})) {
            try { program = record(program, key, value); } catch { /* Skip a result that doesn't fit. */ }
        }
        return program;
    }

    // Shared wording for the console and Live Standings.
    function timeText(ms) {
        const minutes = Math.floor(ms / 60000);
        const seconds = ((ms % 60000) / 1000).toFixed(3).replace(/\.?0+$/, "");
        return minutes + ":" + (Number(seconds) < 10 ? "0" : "") + seconds;
    }
    const runText = d => d.laps ? d.laps + " laps · " + timeText(d.totalMs) : "No laps";

    // Who is on a race's grid, and what it's waiting for when the grid isn't set yet.
    function lineup(program, row) {
        if (row.item.kind === "qualifier") return {names:row.item.drivers, bumped:[], note:""};
        const g = grid(row.cls, program.results, row.item, row.plan);
        const top = row.item.from + 1, last = row.item.from + row.item.direct;
        const seats = top === last ? "qualifier " + top : "qualifiers " + top + "–" + last;
        if (!g.ready) return {names:[], bumped:[], note:"Starts after qualifying: " + seats + (row.item.bumps ? " + " + row.item.bumps +
            " from the " + row.plan.mains[row.item.tier + 1].letter + "-Main" : "") + "."};
        return {names:g.drivers, bumped:g.bumped, note:g.waiting ? "Waiting for " + (row.item.bumps === 1 ? "the winner" : "the top " +
            row.item.bumps) + " of the " + g.waiting + " to bump up." : ""};
    }

    // Run order grouped the way a race day is called: each qualifying round, then the mains.
    function sections(rows) {
        const groups = [];
        for (const row of rows) {
            const label = row.item.kind === "qualifier" ? "Qualifying round " + row.item.round : "Mains";
            if (groups[groups.length - 1]?.label !== label) groups.push({label, rows:[]});
            groups[groups.length - 1].rows.push(row);
        }
        return groups;
    }

    // Every race in a LapMonitor export, oldest first. Like the club archive, a driver's first
    // crossing is the launch pass and doesn't count as a lap.
    function lapmonitorRaces(data) {
        if (data?.documentType !== "com.gyfx.LapMonitor.raceJsonData" || !Array.isArray(data.races)) {
            throw new Error("Choose a LapMonitor JSON export.");
        }
        const races = [];
        for (const race of data.races.slice(0, 300)) {
            if (!race || !Array.isArray(race.drivers)) continue;
            const drivers = [], seen = new Set();
            for (const d of race.drivers.slice(0, 16)) {
                if (!d || typeof d.name !== "string" || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(d.name)) continue;
                const name = d.name.trim().replace(/\s+/gu, " ");
                if (!name || [...name].length > 80 || seen.has(fold(name))) continue;
                seen.add(fold(name));
                const times = [...new Set((Array.isArray(d.laps) ? d.laps : []).slice(0, 1001).map(lap => lap?.endTimestamp)
                    .filter(t => Number.isInteger(t) && t >= 0 && t <= MAX_MS))].sort((a, b) => a - b);
                const splits = times.slice(1).map((t, i) => t - times[i]);
                drivers.push({name, laps:splits.length, first:times[0] ?? 0, last:times[times.length - 1] ?? 0,
                    bestMs:splits.length ? Math.min(...splits) : null});
            }
            if (!drivers.length) continue;
            races.push({ref:typeof race.uuid === "string" && /^[A-Za-z0-9-]{1,64}$/.test(race.uuid) ? race.uuid : "",
                name:typeof race.name === "string" ? race.name.trim().slice(0, 100) : "",
                date:typeof race.date === "string" && Number.isFinite(Date.parse(race.date)) ? race.date : "", drivers});
        }
        if (!races.length) throw new Error("That export has no races with drivers.");
        return races.map((race, i) => ({race, i})).sort((a, b) => (Date.parse(a.race.date) || 0) - (Date.parse(b.race.date) || 0) || a.i - b.i)
            .map(x => x.race);
    }

    // Qualifiers count each driver's own clock from their first pass; mains count from the start.
    const fromLapMonitor = (race, row) => ({source:"lapmonitor", ref:race.ref || undefined, at:race.date || new Date().toISOString(),
        drivers:race.drivers.map(d => ({name:d.name, laps:d.laps, totalMs:d.laps ? (row.item.kind === "main" ? d.last : d.last - d.first) : 0,
            bestMs:d.bestMs}))});

    const localDay = stamp => {
        const d = new Date(stamp);
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    };
    // A race's own calendar day, as LapMonitor wrote it (its timestamps carry the local offset).
    const raceDay = date => /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : "";

    // Pairs each LapMonitor race with a program heat. Without a choice from the operator, a
    // race goes to the earliest open heat whose grid holds all of its drivers (so the same
    // group's runs fill Qualifier 1, 2 and 3 in order). Races already imported, or from
    // another day, are skipped unless picked. Mains are matched against grids seeded by the
    // races before them in the same file.
    function matchImport(program, races, choices = {}) {
        const imported = new Map();
        for (const [key, result] of Object.entries(program.results)) if (result.ref) imported.set(result.ref, key);
        const today = localDay(program.created);
        let working = program;
        const matches = races.map((race, index) => {
            const rows = runOrder(working);
            const lineup = row => row.item.kind === "qualifier" ? row.item.drivers : grid(row.cls, working.results, row.item, row.plan).drivers;
            // Drivers with no laps (a spare transponder, a no-show) don't decide the match.
            const names = race.drivers.filter(d => d.laps > 0).map(d => fold(d.name));
            let key = "", reason = "";
            if (Object.hasOwn(choices, index)) {
                key = rows.some(r => r.key === choices[index]) ? choices[index] : "";
                reason = key ? "" : "Skipped";
            } else if (race.ref && imported.has(race.ref)) reason = "Already in the program";
            else if (race.date && raceDay(race.date) && raceDay(race.date) !== today) reason = "From another day";
            else if (!names.length) reason = "No laps recorded";
            else {
                let best = null;
                for (const row of rows) {
                    if (working.results[row.key]) continue;
                    const seats = new Set(lineup(row).map(fold));
                    if (!seats.size || !names.every(n => seats.has(n))) continue;
                    if (!best || names.length / seats.size > best.fit) best = {row, fit:names.length / seats.size};
                    if (best.fit === 1) break;
                }
                key = best?.row.key ?? "";
                reason = key ? "" : "No heat has all of these drivers";
            }
            const row = rows.find(r => r.key === key);
            let missing = [];
            if (row) {
                const seats = new Set(lineup(row).map(fold));
                missing = race.drivers.filter(d => !seats.has(fold(d.name))).map(d => d.name);
                working = record(working, key, fromLapMonitor(race, row));
            }
            return {index, race, key:row ? key : "", title:row?.title ?? "", replaces:Boolean(row && program.results[key]),
                reason, notCounted:missing};
        });
        return {program:working, matches};
    }

    const api = {CLASSES, DEFAULT_FORMAT, LIMITS, MAX_RACERS, cleanFormat, splitHeats, ladder, structure, title, shortTitle, describe,
        qualifying, grid, finishers, standings, runOrder, sections, timeText, runText, lineup, cleanRacers, addClass, updateClass, removeClass, record, clearResult,
        matchReport, fromReport, lapmonitorRaces, fromLapMonitor, matchImport, empty, parse};
    if (typeof module !== "undefined") module.exports = api;
    else window.DustBowlProgram = api;
})();
