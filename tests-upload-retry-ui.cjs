// Run with Chromium installed: CHROMIUM=/usr/bin/chromium node tests-upload-retry-ui.cjs
// Interrupted LapMonitor imports on an Android-sized page: retrying must keep the chosen
// track and classes without overwriting labels someone else saved. The API fixture below
// follows hosted.py: identical exports come back as duplicates, labels need the current
// revision, and removed heats are left out of the results.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {chromium, devices} = require("playwright");

const solo = (name, start) => ({name:"Winter TT", date:`2026-12-12T${start}:00.000-06:00`, duration:2, durationType:"laps",
  kind:"race", drivers:[{kind:"driver", name, transponderId:7, laps:[1850, 23330, 45250].map(endTimestamp => ({endTimestamp, kind:"normal"}))}]});
const exportText = JSON.stringify({deviceName:"test fixture", races:[solo("Tim", "09:15"), solo("Tim", "09:42")]});
const fileName = "2026-12-12--Winter_TT--" + crypto.createHash("sha256").update(exportText).digest("hex").slice(0, 32) + ".json";
const TRACK = "Kevin’s Track – Winter Layout";
const CHOSEN = {title:"", track:TRACK, heats:{"0":{name:"", category:"2WD Brushed"}, "1":{name:"", category:"2WD Brushed"}}};

let archive, labelWrites, uploadReplies;
function reset() { archive = new Map(); labelWrites = 0; uploadReplies = []; }
const tidy = value => String(value || "").trim().replace(/\s+/g, " ");
function view(entry) {
  const ids = entry.races.map((_, i) => i).filter(i => !entry.removed.includes(i));
  const heats = {};
  ids.forEach((original, shown) => { if (entry.heats[original]) heats[shown] = entry.heats[original]; });
  const details = entry.title || entry.track || Object.keys(heats).length ? {title:entry.title, heats, ...(entry.track ? {track:entry.track} : {})} : {};
  return {ids, details};
}
const server = http.createServer((req, res) => {
  const target = new URL(req.url, "http://localhost");
  const json = (data, status = 200) => { res.writeHead(status, {"Content-Type":"application/json"}); res.end(JSON.stringify(data)); };
  const read = () => new Promise(resolve => { const parts = []; req.on("data", c => parts.push(c)); req.on("end", () => resolve(Buffer.concat(parts).toString())); });
  if (target.pathname === "/data/races.json") return json([]);
  if (target.pathname === "/api/upload" && req.method === "POST") return read().then(body => {
    if (req.headers["content-type"] !== "application/json" || req.headers["x-dustbowl-upload"] !== "1") return json({error:"Expected a JSON upload."}, 415);
    if (uploadReplies.length) { const [status, html] = uploadReplies.shift(); res.writeHead(status, {"Content-Type":"text/html"}); return res.end(html); }
    assert.equal(body, exportText);
    const duplicate = archive.has(fileName);
    if (!duplicate) archive.set(fileName, {races:JSON.parse(body).races, removed:[], title:"", track:"", heats:{}, revision:1});
    return json({file:fileName, duplicate, url:"/raceday.html?file=" + fileName}, duplicate ? 200 : 201);
  });
  if (target.pathname === "/api/race-details") {
    const entry = archive.get(target.searchParams.get("file"));
    if (!entry) return json({error:"Race day not found."}, 404);
    if (req.method === "GET") {
      const {ids, details} = view(entry);
      return json({details, revision:"r" + entry.revision,
        ...(target.searchParams.get("results") === "1" ? {raceData:{races:ids.map(i => entry.races[i])}} : {})});
    }
    return read().then(body => {
      if (req.headers["x-dustbowl-details"] !== "1") return json({error:"Edit race details from the signed-in club site."}, 403);
      const update = JSON.parse(body);
      if (update.revision !== "r" + entry.revision) return json({error:"Someone else saved changes."}, 409);
      const {ids} = view(entry);
      entry.title = tidy(update.title); entry.track = tidy(update.track); entry.heats = {};
      for (const [shown, heat] of Object.entries(update.heats || {})) {
        const labels = {name:tidy(heat.name), category:tidy(heat.category)};
        if (labels.name || labels.category) entry.heats[ids[Number(shown)]] = labels;
      }
      entry.revision++; labelWrites++;
      return json({details:view(entry).details, revision:"r" + entry.revision});
    });
  }
  const file = path.join(__dirname, target.pathname);
  if (!file.startsWith(__dirname) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json({}, 404);
  res.setHeader("Content-Type", {".html":"text/html", ".js":"text/javascript", ".css":"text/css"}[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});

let browser, home;
test.before(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  home = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({executablePath:process.env.CHROMIUM});
});
test.after(async () => { await browser?.close(); await new Promise(resolve => server.close(resolve)); });

// Opens the upload page as an Android operator and picks a track and a class for every heat.
async function operator({choose = true} = {}) {
  reset();
  const context = await browser.newContext({...devices["Pixel 7"], serviceWorkers:"block"});
  const page = await context.newPage();
  const faults = [];
  page.on("pageerror", error => faults.push(error.message));
  await page.goto(home + "/upload.html");
  await page.locator("#file").setInputFiles({name:"Tim TT.json", mimeType:"application/json", buffer:Buffer.from(exportText)});
  await page.locator("#import-details").waitFor({state:"visible"});
  if (choose) {
    await page.locator("#import-details summary").click();
    await page.locator("#import-editor label").filter({hasText:/^Track/}).locator("select").selectOption("custom");
    await page.getByLabel("New track name").fill(TRACK);
    await page.getByLabel("Class for all heats").selectOption("class:2WD Brushed");
    await page.getByRole("button", {name:"Apply to all heats"}).click();
  }
  const importRace = async () => {
    const before = await page.locator("#status").textContent();
    await page.getByRole("button", {name:/Import race day/}).click();
    await page.waitForFunction(prior => {
      const text = document.getElementById("status").textContent;
      return text !== prior && text !== "Importing..." && !document.getElementById("upload").disabled;
    }, before);
    return page.locator("#status").textContent();
  };
  // Lets the request reach the fixture server, then drops the reply like a lost phone signal.
  const loseReplyOnce = async pattern => {
    let first = true;
    await page.route(pattern, async route => {
      if (!first || route.request().method() !== "POST") return route.continue();
      first = false;
      await route.fetch();
      await route.abort("internetdisconnected");
    });
  };
  const close = async () => { assert.deepEqual(faults, []); await context.close(); };
  return {page, importRace, loseReplyOnce, close};
}
const saved = () => view(archive.get(fileName)).details;

// Each test checks what was saved before it checks the wording shown to the operator.
test("a lost upload reply can be retried and still saves the chosen track and classes", async () => {
  const op = await operator();
  await op.loseReplyOnce("**/api/upload");
  const firstTry = await op.importRace();
  assert.ok(archive.has(fileName), "the server stored the export even though the phone lost the reply");
  assert.deepEqual(saved(), {}, "labels are not saved until the retry");
  const retry = await op.importRace();
  assert.deepEqual(saved(), CHOSEN, "the retry must save the chosen track and classes");
  assert.equal(labelWrites, 1);
  assert.match(firstTry, /^Connection lost before the import was confirmed\. Tap Import race day again\./);
  assert.equal(retry, "Already imported. Labels saved.");
  assert.equal(await op.page.locator("#result").getAttribute("href"), "/raceday.html?file=" + fileName);
  await op.close();
});

test("a label save that never reached the server is applied on retry", async () => {
  const op = await operator();
  let first = true;
  await op.page.route("**/api/race-details*", route =>
    route.request().method() === "POST" && first ? (first = false, route.abort("internetdisconnected")) : route.continue());
  const firstTry = await op.importRace();
  assert.deepEqual(saved(), {});
  const retry = await op.importRace();
  assert.deepEqual(saved(), CHOSEN, "the retry must save the chosen track and classes");
  assert.equal(labelWrites, 1);
  assert.equal(firstTry, "Results saved, but the labels weren’t saved. Tap Import race day again, or open the results and use Edit race details.");
  assert.equal(retry, "Already imported. Labels saved.");
  await op.close();
});

test("a label save whose reply was lost is recognized on retry without writing again", async () => {
  const op = await operator();
  await op.loseReplyOnce("**/api/race-details*");
  const firstTry = await op.importRace();
  assert.deepEqual(saved(), CHOSEN, "the server saved the labels before the reply was lost");
  const retry = await op.importRace();
  assert.equal(labelWrites, 1);
  assert.match(firstTry, /^Results saved, but the labels weren’t saved\./);
  assert.equal(retry, "Already imported. Labels saved.");
  await op.close();
});

test("a re-upload never overwrites labels that someone already saved", async () => {
  const op = await operator();
  archive.set(fileName, {races:JSON.parse(exportText).races, removed:[], title:"Kelly’s session", track:"Other Track",
    heats:{0:{name:"", category:"Open"}}, revision:4});
  const before = saved();
  assert.equal(await op.importRace(), "Already imported with other labels, so yours weren’t applied. Open the results to check them.");
  assert.deepEqual(saved(), before);
  assert.equal(labelWrites, 0);
  await op.close();
});

test("a re-upload does not shift labels onto the wrong heats after a heat was removed", async () => {
  const op = await operator();
  archive.set(fileName, {races:JSON.parse(exportText).races, removed:[0], title:"", track:"", heats:{}, revision:2});
  assert.equal(await op.importRace(), "Already imported, but some of its heats were removed, so the labels weren’t applied. Open the results and use Edit race details.");
  assert.deepEqual(saved(), {});
  assert.equal(labelWrites, 0);
  await op.close();
});

test("a re-upload without choices keeps the existing message and saves nothing", async () => {
  const op = await operator({choose:false});
  archive.set(fileName, {races:JSON.parse(exportText).races, removed:[], title:"", track:"", heats:{}, revision:1});
  assert.equal(await op.importRace(), "Already imported. Open the results to edit its name, track, or class.");
  assert.equal(labelWrites, 0);
  await op.close();
});

test("a non-JSON gateway error asks for a retry, keeps the choices, and the retry saves them", async () => {
  const op = await operator();
  uploadReplies.push([502, "<!doctype html><title>Bad gateway</title>"]);
  const firstTry = await op.importRace();
  assert.equal(archive.size, 0);
  const retry = await op.importRace();
  assert.deepEqual(saved(), CHOSEN);
  assert.equal(firstTry, "The club site didn’t confirm the import (HTTP 502). Wait a moment, then tap Import race day again.");
  assert.equal(retry, "Race day and labels saved.");
  assert.equal(await op.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await op.close();
});
