// Run with Chromium installed: CHROMIUM=/usr/bin/chromium node tests-race-program-ui.cjs
// Race day program, phone-sized: build classes on the Race Console, run a heat in the real
// console on a fake clock, fill results from a LapMonitor export, and follow along on Live.
// The API fixture below follows hosted.py and race_program.py for the routes these pages use.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {chromium, devices} = require("playwright");
const P = require("./js/race-program.js");

let shared = null, token = null, liveRace = null;
const server = http.createServer((req, res) => {
  const target = new URL(req.url, "http://localhost");
  const json = (data, status = 200) => { res.writeHead(status, {"Content-Type":"application/json"}); res.end(JSON.stringify(data)); };
  if (target.pathname === "/api/live-race") return json({race:liveRace, serverNow:Date.now()});
  if (target.pathname === "/api/race-program" && req.method === "GET") {
    const {id, ...program} = shared?.program ?? {};
    return json({program:shared ? program : null, updatedAt:shared?.updatedAt ?? null, serverNow:Date.now()});
  }
  if (target.pathname === "/api/race-program") {
    const parts = [];
    req.on("data", c => parts.push(c));
    return req.on("end", () => {
      if (req.headers["x-dustbowl-program"] !== "1") return json({error:"Share from the Race Console."}, 403);
      const body = JSON.parse(Buffer.concat(parts).toString());
      const ours = shared && body.token === token;
      if (body.action === "clear") {
        if (shared && !ours) return json({error:"Only the sharing console can stop sharing."}, 409);
        shared = null;token = null;
        return json({cleared:true});
      }
      if (shared && !ours && !body.replace) return json({error:"Another Race Console is sharing a different race day program."}, 409);
      if (!ours) token = "token-" + Math.random().toString(36).slice(2);
      shared = {program:body.program, updatedAt:Date.now()};
      return json({token, updatedAt:shared.updatedAt});
    });
  }
  if (target.pathname.startsWith("/api/")) return json({}, 404);
  const file = path.join(__dirname, target.pathname);
  if (!file.startsWith(__dirname) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.setHeader("Content-Type", {".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".json":"application/json"}[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});
const RACE_DAY = new Date("2026-12-12T09:00:00-06:00");
const FIVE = ["Tim", "Kelly", "Sam", "Jo", "Lee"], SIX = [...FIVE, "Max"];
const day = (racers, format = {}) => P.addClass({...P.empty(), created:RACE_DAY.toISOString()}, {name:"2WD Brushed", racers, format});
const until = async (check, what) => {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 50)); }
  assert.fail("Timed out waiting for " + what);
};
let browser, home;
test.before(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  home = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({executablePath:process.env.CHROMIUM});
});
test.after(async () => { await browser?.close(); await new Promise(resolve => server.close(resolve)); });
test.beforeEach(() => { shared = null;token = null;liveRace = null; });

async function open(page, {stored, clock, profile = "Pixel 7", url = "/race-control.html"} = {}) {
  const context = await browser.newContext({...devices[profile], serviceWorkers:"block", timezoneId:"America/Chicago"});
  page = await context.newPage();
  const faults = [];
  page.on("pageerror", error => faults.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  if (clock) await page.clock.install({time:RACE_DAY});
  if (stored) await page.addInitScript(value => {
    if (!sessionStorage.getItem("seeded")) { localStorage.setItem("dustbowl.race-program.v1", value);sessionStorage.setItem("seeded", "1"); }
  }, JSON.stringify(stored));
  await page.goto(home + url);
  const close = async () => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no sideways scrolling");
    assert.deepEqual(faults, []);
    await context.close();
  };
  return {page, close, field:name => page.locator("#control-form").locator(`[name="${name}"]`),
    heat:n => page.locator("#program-list .program-heat").nth(n),
    heats:() => page.locator("#program-list .program-heat > h3").evaluateAll(hs => hs.map(h => h.firstChild.textContent))};
}

test("a class becomes heats and mains, a heat run in the console is recorded, and the program is shared", async () => {
  const op = await open(null, {clock:true});
  const {page} = op;
  assert.deepEqual(await page.locator("#program-form [name=preset] option").allTextContents(),
    ["2WD Brushed", "2WD Brushless", "4WD Brushless", "Open (unlimited)", "Other class…"]);
  await page.locator("#program-form [name=racers]").fill(FIVE.join("\n"));
  assert.equal(await page.locator("#program-preview").textContent(), "5 racers: 2 heats per round × 3 qualifying rounds, " +
    "then B-Main, then A-Main (A-Main: top 3 qualifiers). 8 races.");
  await page.getByRole("button", {name:"Add to program"}).click();
  assert.equal(await page.locator("#program-form [name=preset]").inputValue(), "2WD Brushless", "the next class is ready to add");
  await page.clock.runFor(1000);
  await until(async () => /^Shown on Live Standings/.test(await page.locator("#program-share-status").textContent()), "sharing");
  assert.deepEqual(shared.program.classes[0].racers, FIVE);
  assert.deepEqual(await op.heats(), ["1. 2WD Brushed · Qualifier 1 · Heat 1", "2. 2WD Brushed · Qualifier 1 · Heat 2",
    "3. 2WD Brushed · Qualifier 2 · Heat 1", "4. 2WD Brushed · Qualifier 2 · Heat 2", "5. 2WD Brushed · Qualifier 3 · Heat 1",
    "6. 2WD Brushed · Qualifier 3 · Heat 2", "7. 2WD Brushed · B-Main", "8. 2WD Brushed · A-Main"]);
  assert.deepEqual(await page.locator("#program-list .program-section > summary").allTextContents(),
    ["Qualifying round 1 · 0/2 done", "Qualifying round 2 · 0/2 done", "Qualifying round 3 · 0/2 done", "Mains · 0/2 done"]);
  assert.match(await op.heat(6).textContent(), /Starts after qualifying: qualifiers 4–5\./);
  assert.ok(await op.heat(6).getByRole("button", {name:"Load into console"}).isDisabled());

  await page.locator("#program-next").getByRole("button", {name:"Load into console"}).click();
  assert.equal(await op.field("title").inputValue(), "2WD Brushed · Qualifier 1 · Heat 1");
  assert.equal(await op.field("category").inputValue(), "2WD Brushed");
  assert.equal(await op.field("session").inputValue(), "qualifying");
  assert.equal(await op.field("duration").inputValue(), "300");
  assert.equal(await op.field("drivers").inputValue(), "Tim\nKelly\nSam");
  await op.field("mode").selectOption("demo");
  await page.locator("#program-next").getByRole("button", {name:"Load into console"}).click();
  assert.match(await page.locator("#control-setup-status").textContent(), /Timing mode is Demo, so these laps will be simulated\.$/);
  await op.field("shareLive").uncheck();
  await page.getByRole("button", {name:"Start race"}).click();
  await page.locator("#control-race").waitFor({state:"visible"});
  assert.ok(await page.locator("#race-program").isHidden(), "the program steps aside while a heat is on track");
  await page.clock.runFor(330_000);
  await page.locator("#control-reset").waitFor({state:"visible"});
  assert.equal(await page.locator("#program-status").textContent(), "Recorded 2WD Brushed · Qualifier 1 · Heat 1 in the race day program.");
  await page.locator("#control-reset").click();
  assert.match(await op.heat(0).textContent(), /Done.*Simulated in demo mode/s);
  assert.equal(await op.heat(0).locator(".program-results li").count(), 3);
  assert.match(await page.locator("#program-next").textContent(), /2WD Brushed · Qualifier 1 · Heat 2Jo, Lee/);
  await page.clock.runFor(1000);
  await until(() => Object.keys(shared.program.results).length === 1, "the result to reach Live Standings");
  await op.close();
});

test("hand-entered results seed the mains, bump the B-Main winner and give final results", async () => {
  let p = day(FIVE, {rounds:2, bumps:1});
  const laps = {Tim:[19, 302.0], Kelly:[19, 301.4], Sam:[17, 305.5], Jo:[18, 303.9], Lee:[18, 301.1]};
  for (const row of P.runOrder(p).filter(r => r.item.kind === "qualifier")) {
    p = P.record(p, row.key, {source:"manual", drivers:row.item.drivers.map(name => ({name, laps:laps[name][0] - row.item.round + 1,
      totalMs:laps[name][1] * 1000, bestMs:null}))});
  }
  const op = await open(null, {stored:p});
  const {page, heat} = op;
  assert.match(await heat(4).locator(".program-grid").textContent(), /^Grid: Jo, Sam$/);
  assert.match(await heat(5).textContent(), /Grid: Kelly, Tim, Lee.*Waiting for the winner of the B-Main to bump up\./);
  await heat(4).getByRole("button", {name:"Enter results"}).click();
  await heat(4).getByLabel("Laps for Jo").fill("21");
  await heat(4).getByLabel("Total time for Jo").fill("6:02.5");
  await heat(4).getByLabel("Laps for Sam").fill("22");
  await heat(4).getByLabel("Total time for Sam").fill("abc");
  await heat(4).getByRole("button", {name:"Save results"}).click();
  assert.equal(await page.locator("#program-status").textContent(), "Enter a total time like 5:03.2 for Sam.");
  await heat(4).getByLabel("Total time for Sam").fill("6:01.75");
  await heat(4).getByRole("button", {name:"Save results"}).click();
  assert.equal(await page.locator("#program-status").textContent(), "Saved results for 2WD Brushed · B-Main.");
  assert.match(await heat(4).textContent(), /Sam · 22 laps · 6:01\.75.*Jo · 21 laps · 6:02\.5/);
  assert.match(await heat(5).locator(".program-grid").textContent(), /^Grid: Kelly, Tim, Lee, Sam \(bumped up\)$/);
  await page.locator("#program-next").getByRole("button", {name:"Load into console"}).click();
  assert.equal(await op.field("title").inputValue(), "2WD Brushed · A-Main");
  assert.equal(await op.field("session").inputValue(), "race");
  assert.equal(await op.field("duration").inputValue(), "360");
  assert.equal(await op.field("drivers").inputValue(), "Kelly\nTim\nLee\nSam");
  await heat(5).getByRole("button", {name:"Enter results"}).click();
  for (const [name, count, total] of [["Kelly", 23, "6:01.2"], ["Tim", 23, "5:59.9"], ["Lee", 22, "6:03"], ["Sam", 0, ""]]) {
    await heat(5).getByLabel("Laps for " + name).fill(String(count));
    await heat(5).getByLabel("Total time for " + name).fill(total);
  }
  await heat(5).getByRole("button", {name:"Save results"}).click();
  assert.match(await page.locator("#program-next").textContent(), /Every heat and main is recorded/);
  const summary = page.locator(".program-class").first();
  await summary.locator("summary").click();
  assert.deepEqual(await summary.locator("ol").nth(1).locator("li").allTextContents(), ["Tim · A-Main · 23 laps · 5:59.9",
    "Kelly · A-Main · 23 laps · 6:01.2", "Lee · A-Main · 22 laps · 6:03", "Sam · A-Main · No laps", "Jo · B-Main · 21 laps · 6:02.5"]);
  assert.ok(await summary.getByRole("button", {name:"Edit racers"}).isHidden(), "racers are locked once results exist");
  await until(() => Object.keys(shared?.program.results ?? {}).length === 6, "the mains to reach Live Standings");
  await page.reload();
  assert.match(await page.locator("#program-next").textContent(), /Every heat and main is recorded/, "the program survives a reload");
  assert.equal(await page.locator("#program-add").evaluate(d => d.open), false, "setup stays folded once a program exists");
  await page.getByRole("button", {name:"Clear program"}).click();
  assert.equal(await page.locator("#program-status").textContent(), "Program cleared.");
  await until(() => shared === null, "Live Standings to stop showing the cleared program");
  await op.close();
});

test("a late entry can be added before the class has results, without losing its place", async () => {
  const op = await open();
  const {page} = op;
  for (const [preset, racers] of [["2WD Brushed", ["Tim", "Kelly", "Sam"]], ["4WD Brushless", ["Ann", "Bea"]]]) {
    await page.locator("#program-form [name=preset]").selectOption(preset);
    await page.locator("#program-form [name=racers]").fill(racers.join("\n"));
    await page.getByRole("button", {name:"Add to program"}).click();
  }
  const brushed = page.locator(".program-class").first();
  await brushed.locator("summary").click();
  await brushed.getByRole("button", {name:"Edit racers"}).click();
  assert.equal(await page.locator("#program-form [name=racers]").inputValue(), "Tim\nKelly\nSam");
  await page.locator("#program-form [name=racers]").fill("Tim\nKelly\nSam\nJo\nLee");
  await page.getByRole("button", {name:"Save class"}).click();
  assert.match(await page.locator("#program-status").textContent(), /^Saved 2WD Brushed\. 5 racers: 2 heats per round/);
  assert.deepEqual((await op.heats()).slice(0, 3), ["1. 2WD Brushed · Qualifier 1 · Heat 1", "2. 2WD Brushed · Qualifier 1 · Heat 2",
    "3. 4WD Brushless · Qualifier 1"]);
  await page.locator("#program-form [name=preset]").selectOption("");
  await page.locator("#program-form [name=custom]").fill("4wd brushless");
  await page.locator("#program-form [name=racers]").fill("Cal");
  await page.getByRole("button", {name:"Add to program"}).click();
  assert.equal(await page.locator("#program-status").textContent(), "4wd brushless is already in today’s program.");
  await op.close();
});

const lmRace = (uuid, clock, drivers, date = "2026-12-12") => ({uuid, name:"Heat " + uuid, kind:"qualification", durationType:"time",
  duration:5, date:`${date}T${clock}:00.000-06:00`, drivers:Object.entries(drivers).map(([name, [launch, laps, lap]]) =>
    ({kind:"driver", name, laps:Array.from({length:laps + 1}, (_, i) => ({endTimestamp:launch + i * lap, kind:"normal"}))}))});
// Saved with a byte-order mark, as LapMonitor exports can be.
const lapmonitorFile = races => ({name:"LapMonitor export.json", mimeType:"application/json",
  buffer:Buffer.from("\uFEFF" + JSON.stringify({documentType:"com.gyfx.LapMonitor.raceJsonData", deviceName:"test fixture", races}))});

test("a LapMonitor export fills heats after a preview, and a re-upload changes nothing", async () => {
  const op = await open(null, {stored:day(SIX)});
  const {page, heat} = op;
  const preview = page.locator("#program-import-preview");
  const file = lapmonitorFile([lmRace("q1h2", "09:24", {jo:[1500, 18, 16000], Lee:[2500, 20, 14000], Max:[1800, 16, 18000], Spare:[0, 0, 0]}),
    lmRace("q1h1", "09:15", {Tim:[3000, 18, 15000], Kelly:[1000, 19, 15000], Sam:[2000, 17, 17000]}),
    lmRace("old", "09:15", {Tim:[1000, 5, 20000]}, "2026-12-05")]);
  await page.locator("#program-import").setInputFiles(file);
  assert.equal(await preview.locator("h3").textContent(), "LapMonitor export · 3 races");
  const rows = preview.locator(".program-import-list > li");
  assert.deepEqual(await rows.locator("strong").allTextContents(), ["Heat old · 9:15 AM", "Heat q1h1 · 9:15 AM", "Heat q1h2 · 9:24 AM"]);
  assert.deepEqual(await rows.locator("select").evaluateAll(s => s.map(x => x.value ? x.selectedOptions[0].textContent : "skip")),
    ["skip", "2WD Brushed · Q1 H1", "2WD Brushed · Q1 H2"]);
  assert.match(await rows.nth(0).textContent(), /From another day/);
  assert.match(await rows.nth(2).textContent(), /Not in this heat, not counted: Spare/);
  await rows.nth(2).locator("select").selectOption("");
  assert.equal(await preview.getByRole("button", {name:/^Fill/}).textContent(), "Fill 1 heat", "the operator can skip a race");
  await rows.nth(2).locator("select").selectOption({label:"2WD Brushed · Q1 H2"});
  await preview.getByRole("button", {name:"Fill 2 heats"}).click();
  assert.equal(await page.locator("#program-status").textContent(), "Filled 2 heats from LapMonitor.");
  assert.ok(await preview.isHidden());
  assert.match(await heat(0).textContent(), /Kelly · 19 laps · 4:45.*Tim · 18 laps · 4:30.*From LapMonitor/s,
    "qualifiers count from each driver's first pass");
  assert.match(await heat(1).textContent(), /Lee · 20 laps · 4:40.*jo · 18 laps.*Spare · No laps · not in this heat, not counted/s);
  await until(() => Object.values(shared?.program.results ?? {}).filter(r => r.source === "lapmonitor").length === 2, "sharing the filled heats");

  await page.locator("#program-import").setInputFiles(file);
  assert.equal(await preview.locator(".program-known > summary").textContent(), "2 races already in the program");
  assert.equal(await preview.locator(".program-known").evaluate(d => d.open), false, "earlier races stay folded");
  assert.ok(await preview.getByRole("button", {name:"Fill 0 heats"}).isDisabled());
  await preview.getByRole("button", {name:"Cancel"}).click();
  assert.equal(await page.locator("#program-status").textContent(), "Import canceled. Nothing changed.");
  await page.locator("#program-import").setInputFiles({name:"notes.json", mimeType:"application/json", buffer:Buffer.from("{\"races\":[]}")});
  await until(async () => await page.locator("#program-status").textContent() === "Choose a LapMonitor JSON export.", "the wrong-file message");
  await op.close();
});

test("spectators follow the shared program on Live Standings, with the heat on track marked", async () => {
  const fan = await open(null, {profile:"iPhone 15", url:"/live.html"});
  const {page} = fan;
  await page.waitForTimeout(300);
  assert.ok(await page.locator("#lv-program").isHidden(), "nothing to show until a console shares a program");
  let p = day(SIX);
  const [q1h1] = P.runOrder(p);
  p = P.record(p, q1h1.key, {source:"lapmonitor", ref:"q1h1", drivers:[{name:"Kelly", laps:19, totalMs:285000, bestMs:15000},
    {name:"Tim", laps:18, totalMs:270000, bestMs:15000}, {name:"Sam", laps:17, totalMs:289000, bestMs:17000}]});
  shared = {program:p, updatedAt:Date.parse("2026-12-12T15:30:00Z")};
  liveRace = {id:"x", title:"2WD Brushed · Qualifier 1 · Heat 2", category:"2WD Brushed", mode:"manual", session:"qualifying",
    state:"running", stage:"track", durationMs:300000, elapsedMs:60000, remainingMs:240000, lapTarget:0, graceMs:20000,
    updatedAt:Date.now(), standings:[]};
  await page.reload();
  await page.locator("#lv-program").waitFor({state:"visible"});
  await until(async () => /ON TRACK/.test(await page.locator("#lv-program-next").textContent()), "the on-track heat");
  assert.equal((await page.locator("#lv-program-next").innerText()).replace(/\s+/g, " "),
    "ON TRACK 2WD Brushed · Qualifier 1 · Heat 2 Jo, Lee, Max UP NEXT 2WD Brushed · Qualifier 2 · Heat 1 Tim, Kelly, Sam");
  assert.equal(await page.locator("#lv-program-stamp").textContent(), "Updated 9:30 AM CST by the Race Console.");
  const items = page.locator("#lv-program-run .program-heat");
  assert.match(await items.nth(0).textContent(), /Done.*Kelly · 19 laps · 4:45/s);
  assert.match(await items.nth(1).textContent(), /On track/);
  assert.equal(await page.locator("#lv-program-run .program-heat button").count(), 0, "spectators can't change anything");
  const summary = page.locator("#lv-program-classes .program-class").first();
  await summary.locator("summary").click();
  assert.deepEqual(await summary.locator("ol").first().locator("li").allTextContents(),
    ["Kelly · 19 laps · 4:45", "Tim · 18 laps · 4:30", "Sam · 17 laps · 4:49", "Jo · No laps yet", "Lee · No laps yet", "Max · No laps yet"]);
  await fan.close();
});
