const {test} = require("node:test");
const assert = require("node:assert/strict");
const program = require("./js/race-program.js");
const {splitHeats, ladder, structure, describe, runOrder, sections, qualifying, grid, standings, addClass, updateClass, record,
    removeClass, matchReport, fromReport, lapmonitorRaces, matchImport, parse, empty} = program;

const SIX = ["Tim", "Kelly", "Sam", "Jo", "Lee", "Max"];
const RACE_DAY = "2026-12-12T15:00:00.000Z";
const run = (name, laps, seconds, bestMs = null) => ({name, laps, totalMs:Math.round(seconds * 1000), bestMs});
const brushed = (racers = SIX, format = {}) => addClass({...empty(), created:RACE_DAY}, {name:"2WD Brushed", racers, format});
const keyOf = (p, label) => runOrder(p).find(row => row.title.endsWith(label)).key;
const qualify = (p, laps) => {
    for (const row of runOrder(p).filter(r => r.item.kind === "qualifier")) {
        p = record(p, row.key, {drivers:row.item.drivers.map(name => run(name, laps[name] - row.item.round + 1, 300 + row.item.round))});
    }
    return p;
};

test("qualifying heats hold at most four cars and stay balanced in entry order", () => {
    const sizes = n => splitHeats(Array.from({length:n}, (_, i) => i), 4).map(h => h.length);
    assert.deepEqual([1, 4, 5, 6, 7, 8, 9, 10, 12, 13].map(sizes),
        [[1], [4], [3, 2], [3, 3], [4, 3], [4, 4], [3, 3, 3], [4, 3, 3], [4, 4, 4], [4, 3, 3, 3]]);
    assert.deepEqual(splitHeats(SIX, 4), [["Tim", "Kelly", "Sam"], ["Jo", "Lee", "Max"]]);
});

test("straight mains take the top qualifiers, and nobody races a main alone", () => {
    const cars = n => ladder(n, 4, 0).map(m => m.direct);
    assert.deepEqual([3, 4, 5, 6, 7, 8, 9, 10, 13].map(cars), [[3], [4], [3, 2], [4, 2], [4, 3], [4, 4], [4, 3, 2], [4, 4, 2], [4, 4, 3, 2]]);
    assert.deepEqual(cars(3, 2), [3]);
    assert.deepEqual(ladder(3, 2, 0).map(m => m.direct), [2, 1], "two-car races can't spare a car");
    for (let size = 3; size <= 10; size++) for (let n = 2; n <= 40; n++) {
        assert.ok(ladder(n, size, 0).every(m => m.direct >= 2), `no solo main (${n} racers, ${size} cars)`);
    }
});

test("mains with bump-ups keep a spot for the winner of the main below", () => {
    assert.deepEqual(ladder(3, 4, 1), [{direct:3, bumps:0}]);
    assert.deepEqual(ladder(5, 4, 1), [{direct:3, bumps:1}, {direct:2, bumps:0}]);
    assert.deepEqual(ladder(6, 4, 1), [{direct:3, bumps:1}, {direct:3, bumps:0}]);
    assert.deepEqual(ladder(8, 4, 1), [{direct:3, bumps:1}, {direct:3, bumps:1}, {direct:2, bumps:0}]);
    for (let size = 2; size <= 10; size++) for (let bumps = 0; bumps < Math.min(size, 4); bumps++) for (let n = 1; n <= 40; n++) {
        const mains = ladder(n, size, bumps);
        assert.equal(mains.reduce((sum, m) => sum + m.direct, 0), n, `everyone gets a main (${n}/${size}/${bumps})`);
        mains.forEach((m, i) => {
            assert.ok(m.direct >= 1 && m.direct + m.bumps <= size, "no main is over the car limit");
            if (m.bumps) assert.ok(mains[i + 1].direct + mains[i + 1].bumps > m.bumps, "a lower main has more cars than the spots it feeds");
        });
        assert.equal(mains[mains.length - 1].bumps, 0);
    }
});

test("the preview explains the club format in plain terms", () => {
    assert.equal(describe(6, {}), "6 racers: 2 heats per round × 3 qualifying rounds, then B-Main, then A-Main " +
        "(A-Main: top 4 qualifiers). 8 races.");
    assert.equal(describe(3, {}), "3 racers: 1 heat per round × 3 qualifying rounds, then A-Main (A-Main: everyone). 4 races.");
    const [heat, , , , , , , main] = runOrder(brushed()).map(r => program.shortTitle(r.cls, r.item));
    assert.deepEqual([heat, main], ["2WD Brushed · Q1 H1", "2WD Brushed · A-Main"]);
    assert.equal(describe(6, {rounds:2, bumps:1}), "6 racers: 2 heats per round × 2 qualifying rounds, then B-Main, then A-Main " +
        "(A-Main: top 3 qualifiers + the B-Main winner). 6 races.");
    assert.throws(() => describe(6, {bumps:4}), /Bump-ups must be a whole number from 0 to 3/);
    assert.throws(() => describe(6, {size:2, bumps:2}), /fewer bump-ups than cars per race/);
});

test("three qualifying rounds seed straight mains and give final results", () => {
    let p = brushed();
    assert.deepEqual(sections(runOrder(p)).map(s => s.label + ": " + s.rows.length),
        ["Qualifying round 1: 2", "Qualifying round 2: 2", "Qualifying round 3: 2", "Mains: 2"]);
    p = qualify(p, {Tim:19, Kelly:20, Sam:17, Jo:18, Lee:21, Max:16});
    assert.deepEqual(qualifying(p.classes[0], p.results).map(r => r.name), ["Lee", "Kelly", "Tim", "Jo", "Sam", "Max"]);
    const [aMain, bMain] = structure(p.classes[0]).mains;
    assert.deepEqual(grid(p.classes[0], p.results, aMain).drivers, ["Lee", "Kelly", "Tim", "Jo"]);
    assert.deepEqual(grid(p.classes[0], p.results, bMain).drivers, ["Sam", "Max"]);
    p = record(p, keyOf(p, "B-Main"), {drivers:[run("Max", 20, 361), run("Sam", 19, 359)]});
    p = record(p, keyOf(p, "A-Main"), {drivers:[run("Kelly", 22, 360), run("Lee", 22, 361), run("Jo", 21, 362), run("Tim", 20, 358)]});
    assert.deepEqual(standings(p.classes[0], p.results).map(d => d.name + " " + d.main),
        ["Kelly A", "Lee A", "Jo A", "Tim A", "Max B", "Sam B"]);
});

test("with bump-ups, the B-Main winner starts at the back of the A-Main", () => {
    let p = brushed(SIX, {rounds:2, bumps:1});
    const plan = structure(p.classes[0]);
    const [aMain, bMain] = plan.mains;
    assert.deepEqual(grid(p.classes[0], p.results, aMain), {ready:false, drivers:[], bumped:[], waiting:"qualifying"});
    p = record(p, keyOf(p, "Qualifier 1 · Heat 1"), {drivers:[run("Tim", 18, 303.2), run("Kelly", 19, 301.4), run("Sam", 0, 0)]});
    p = record(p, keyOf(p, "Qualifier 1 · Heat 2"), {drivers:[run("Jo", 17, 300.9), run("Lee", 18, 304.0), run("Max", 16, 302.2)]});
    p = record(p, keyOf(p, "Qualifier 2 · Heat 1"), {drivers:[run("Tim", 19, 302.0), run("Kelly", 18, 300.5), run("Sam", 17, 305.5)]});
    p = record(p, keyOf(p, "Qualifier 2 · Heat 2"), {drivers:[run("Jo", 18, 303.9), run("Lee", 18, 301.1), run("Max", 17, 299.0)]});
    assert.deepEqual(qualifying(p.classes[0], p.results).map(r => r.name), ["Kelly", "Tim", "Lee", "Jo", "Max", "Sam"]);
    assert.deepEqual(grid(p.classes[0], p.results, bMain).drivers, ["Jo", "Max", "Sam"]);
    assert.deepEqual(grid(p.classes[0], p.results, aMain), {ready:true, drivers:["Kelly", "Tim", "Lee"], bumped:[], waiting:"B-Main"});
    p = record(p, keyOf(p, "B-Main"), {drivers:[run("Max", 22, 361.0), run("Jo", 22, 362.5), run("Sam", 21, 360.2)]});
    assert.deepEqual(grid(p.classes[0], p.results, aMain), {ready:true, drivers:["Kelly", "Tim", "Lee", "Max"], bumped:["Max"], waiting:null});
    p = record(p, keyOf(p, "A-Main"), {drivers:[run("Tim", 23, 359.9), run("Kelly", 23, 361.2), run("Max", 22, 358.0), run("Lee", 0, 0)]});
    assert.deepEqual(standings(p.classes[0], p.results).map(d => d.name + " " + d.main), ["Tim A", "Kelly A", "Max A", "Lee A", "Jo B", "Sam B"]);
    let q = brushed(["Ann", "Bea", "Cal", "Dee", "Eve"], {bumps:1});
    q = qualify(q, {Ann:12, Bea:11, Cal:10, Dee:9, Eve:8});
    q = record(q, keyOf(q, "B-Main"), {drivers:[run("Dee", 0, 0), run("Eve", 0, 0)]});
    assert.deepEqual(grid(q.classes[0], q.results, structure(q.classes[0]).mains[0]).bumped, [], "no finisher, no bump-up");
});

test("ties go to the next-best run, then best lap, then entry order; racers with no laps rank last", () => {
    let p = brushed(["Ann", "Bea", "Cal", "Dee"], {rounds:2});
    const [q1, q2] = runOrder(p);
    p = record(p, q1.key, {drivers:[run("Ann", 10, 300, 28000), run("Bea", 10, 300, 27500), run("Cal", 10, 300, 27500), run("Dee", 0, 0)]});
    p = record(p, q2.key, {drivers:[run("Ann", 9, 301), run("Bea", 9, 305), run("Cal", 9, 305)]});
    assert.deepEqual(qualifying(p.classes[0], p.results).map(r => r.name), ["Ann", "Bea", "Cal", "Dee"]);
    assert.deepEqual(grid(p.classes[0], p.results, structure(p.classes[0]).mains[0]).drivers, ["Ann", "Bea", "Cal", "Dee"],
        "small classes run one A-Main");
});

test("classes alternate by round, lower mains run first, and finished console heats match by title and class", () => {
    let p = addClass(brushed(), {name:"4WD Brushless", racers:["Ann", "Bea", "Cal"], format:{qualifyMinutes:4}});
    assert.deepEqual(runOrder(p).map(r => r.title), [
        "2WD Brushed · Qualifier 1 · Heat 1", "2WD Brushed · Qualifier 1 · Heat 2", "4WD Brushless · Qualifier 1",
        "2WD Brushed · Qualifier 2 · Heat 1", "2WD Brushed · Qualifier 2 · Heat 2", "4WD Brushless · Qualifier 2",
        "2WD Brushed · Qualifier 3 · Heat 1", "2WD Brushed · Qualifier 3 · Heat 2", "4WD Brushless · Qualifier 3",
        "2WD Brushed · B-Main", "2WD Brushed · A-Main", "4WD Brushless · A-Main"]);
    const report = {title:"4wd brushless · qualifier 2", category:"4WD Brushless", mode:"demo", date:"2026-12-12T16:00:00.000Z",
        drivers:[{name:"Bea", laps:12, totalMs:300100, bestMs:23000, splits:[]}, {name:"Ann", laps:11, totalMs:299000, bestMs:24000, splits:[]}]};
    const key = matchReport(p, report);
    assert.equal(key, keyOf(p, "4WD Brushless · Qualifier 2"));
    assert.equal(matchReport(p, {...report, category:"Open"}), null, "a different class never matches");
    p = record(p, key, fromReport(report));
    assert.equal(p.results[key].source, "demo");
    assert.deepEqual(p.results[key].drivers.map(d => d.name), ["Bea", "Ann"]);
    assert.equal(Object.keys(removeClass(p, p.classes[1].id).results).length, 0);
});

// A synthetic LapMonitor export: crossings in ms from each race's start; the first is the launch pass.
const crossing = (launch, splits) => [launch, ...splits].map((_, i, all) => ({endTimestamp:all.slice(0, i + 1).reduce((a, b) => a + b, 0), kind:"normal"}));
const lmRace = (uuid, clock, kind, drivers, day = "2026-12-12") => ({uuid, name:"Race " + uuid, kind, durationType:"time", duration:5,
    date:`${day}T${clock}:00.000-06:00`, drivers:Object.entries(drivers).map(([name, [launch, laps, lap]]) =>
        ({kind:"driver", name, transponderId:1, laps:crossing(launch, Array(laps).fill(lap))}))});
const lapmonitor = races => ({documentType:"com.gyfx.LapMonitor.raceJsonData", deviceName:"test fixture", races});

test("a LapMonitor export fills each qualifying round in order and the mains from the seeded grids", () => {
    let p = brushed();
    const heat1 = (n, clock) => lmRace("q" + n + "h1", clock, "qualification", {Tim:[3000, 19 - n, 15000], Kelly:[1000, 20 - n, 15000], Sam:[2000, 17, 17000]});
    const heat2 = (n, clock) => lmRace("q" + n + "h2", clock, "qualification", {jo:[1500, 18, 16000], Lee:[2500, 21 - n, 14000], Max:[1800, 16, 18000], Spare:[0, 0, 0]});
    const qualifiers = [heat1(1, "09:15"), heat2(1, "09:24"), heat1(2, "10:05"), heat2(2, "10:14"), heat1(3, "10:55"), heat2(3, "11:04")];
    const file = lapmonitor([qualifiers[3], ...qualifiers.slice(0, 3), ...qualifiers.slice(4),
        lmRace("old", "09:15", "race", {Tim:[1000, 5, 20000]}, "2026-12-05"),
        lmRace("other", "11:20", "race", {Ann:[1000, 9, 20000]})]);
    const races = lapmonitorRaces(file);
    assert.deepEqual(races.map(r => r.ref), ["old", "q1h1", "q1h2", "q2h1", "q2h2", "q3h1", "q3h2", "other"], "oldest first");
    const {program:filled, matches} = matchImport(p, races);
    assert.deepEqual(matches.map(m => m.title || m.reason), ["From another day",
        "2WD Brushed · Qualifier 1 · Heat 1", "2WD Brushed · Qualifier 1 · Heat 2", "2WD Brushed · Qualifier 2 · Heat 1",
        "2WD Brushed · Qualifier 2 · Heat 2", "2WD Brushed · Qualifier 3 · Heat 1", "2WD Brushed · Qualifier 3 · Heat 2",
        "No heat has all of these drivers"]);
    assert.deepEqual(matches[2].notCounted, ["Spare"], "a spare transponder with no laps doesn't block the match");
    const q1 = filled.results[keyOf(p, "Qualifier 1 · Heat 1")];
    assert.equal(q1.source, "lapmonitor");
    assert.equal(q1.ref, "q1h1");
    assert.deepEqual(q1.drivers.find(d => d.name === "Tim"), {name:"Tim", laps:18, totalMs:18 * 15000, bestMs:15000},
        "qualifiers count each driver's own clock from their first pass");
    assert.deepEqual(qualifying(filled.classes[0], filled.results).map(r => r.name), ["Lee", "Kelly", "Tim", "Jo", "Sam", "Max"]);

    const mains = lapmonitor([lmRace("b", "11:40", "race", {Sam:[1200, 20, 17000], Max:[1100, 20, 16900]}),
        lmRace("a", "11:52", "race", {Lee:[900, 24, 14500], Kelly:[1000, 24, 14600], Tim:[1100, 23, 15000], Jo:[1300, 22, 16000]})]);
    const done = matchImport(filled, lapmonitorRaces(mains));
    assert.deepEqual(done.matches.map(m => m.title), ["2WD Brushed · B-Main", "2WD Brushed · A-Main"]);
    assert.equal(done.program.results[keyOf(p, "A-Main")].drivers[0].totalMs, 900 + 24 * 14500, "mains count from the start");
    assert.deepEqual(standings(done.program.classes[0], done.program.results).map(d => d.name), ["Lee", "Kelly", "Tim", "Jo", "Max", "Sam"]);

    const again = matchImport(done.program, races);
    assert.deepEqual(again.matches.filter(m => m.race.ref.startsWith("q")).map(m => m.reason), Array(6).fill("Already in the program"),
        "a re-upload of the same export changes nothing");
    assert.deepEqual(again.program.results, done.program.results);
    const picked = matchImport(p, races, {1:keyOf(p, "Qualifier 2 · Heat 1"), 2:""});
    assert.equal(picked.matches[1].title, "2WD Brushed · Qualifier 2 · Heat 1", "the operator can move a race to another heat");
    assert.equal(picked.matches[2].reason, "Skipped");
    assert.equal(picked.matches[3].title, "2WD Brushed · Qualifier 1 · Heat 1", "later races fill what's still open");
    assert.throws(() => lapmonitorRaces({races:[]}), /Choose a LapMonitor JSON export/);
    assert.throws(() => lapmonitorRaces(lapmonitor([{drivers:[]}])), /no races with drivers/);
});

test("stored programs survive a reload and drop anything that no longer fits", () => {
    let p = brushed();
    const key = runOrder(p)[0].key;
    p = record(p, key, {source:"lapmonitor", ref:"7ee81120-ff54-4883-ad0e-6e769cf58d8b", drivers:[run("Tim", 18, 303.2)]});
    const back = parse(JSON.parse(JSON.stringify(p)));
    assert.equal(back.id, p.id);
    assert.deepEqual(back.classes, p.classes);
    assert.deepEqual(back.results, p.results);
    const damaged = {...JSON.parse(JSON.stringify(p)), results:{...p.results, "c9:mA":{drivers:[]}, [key + "x"]:{drivers:[]}}};
    damaged.classes.push({id:"c2", name:"Open", racers:["Same", "same"], format:{}});
    const cleaned = parse(damaged);
    assert.deepEqual(cleaned.classes.map(c => c.name), ["2WD Brushed"]);
    assert.deepEqual(Object.keys(cleaned.results), [key]);
    assert.deepEqual(parse(null).classes, []);
    assert.deepEqual(parse({version:2, classes:[]}).classes, []);
    assert.notEqual(parse({...p, id:"bad id"}).id, "bad id");
});

test("class setup rejects duplicates and impossible formats", () => {
    const p = brushed();
    assert.throws(() => addClass(p, {name:"2wd brushed", racers:["A"]}), /already in today’s program/);
    assert.throws(() => addClass(empty(), {name:"Open", racers:["Tim", "tim "]}), /different name/);
    assert.throws(() => addClass(empty(), {name:"Open", racers:[]}), /Enter 1–40 racers/);
    assert.throws(() => addClass(empty(), {name:"Open", racers:Array.from({length:41}, (_, i) => "R" + i)}), /Enter 1–40 racers/);
    assert.throws(() => addClass(empty(), {name:"Open", racers:["Tim"], format:{size:11}}), /Cars per race must be a whole number from 2 to 10/);
    assert.throws(() => addClass(empty(), {name:"Open", racers:Array.from({length:40}, (_, i) => "R" + i), format:{size:2, bumps:1}}), /more than 26 mains/);
    assert.throws(() => addClass(empty(), {name:"Bad\u0007", racers:["Tim"]}), /plain text/);
    assert.throws(() => record(p, "c1:q9.9", {drivers:[]}), /isn’t in the program/);
});

test("late entries change a class in place until it has results", () => {
    let p = addClass(brushed(["Tim", "Kelly", "Sam"]), {name:"Open", racers:["Ann"]});
    p = updateClass(p, "c1", {name:"2WD Brushed", racers:["Tim", "Kelly", "Sam", "Jo", "Lee"]});
    assert.deepEqual(p.classes.map(c => c.id + " " + c.name + " " + c.racers.length), ["c1 2WD Brushed 5", "c2 Open 1"]);
    assert.throws(() => updateClass(p, "c1", {name:"open", racers:["Max"]}), /already in today’s program/);
    p = record(p, runOrder(p)[0].key, {drivers:[run("Tim", 10, 300)]});
    assert.throws(() => updateClass(p, "c1", {name:"2WD Brushed", racers:["Tim"]}), /once a result is recorded/);
});
