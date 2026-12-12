// Run with Chromium installed: CHROMIUM=/usr/bin/chromium node tests-race-videos-ui.cjs
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");
const archive = require("./data/results/2026-07-04.json");
const sample = {...archive.races[0]};
const races = [ {...sample, name:"Open Qualifier"}, {...sample, name:"Open Finale"} ];
const stock = [{clips:[], youtube:null},{clips:[], youtube:null}];
const clip = "a".repeat(64);
const yt = "M7lc1UVf-VE";
const writes = [];
const server = http.createServer((req,res) => {
  const target = new URL(req.url, "http://localhost");
  const type = {".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json"};
  function json(data, status=200) {
    res.writeHead(status, {"Content-Type":"application/json"});
    return res.end(JSON.stringify(data));
  }
  if (target.pathname === "/api/race-details")
    return json({details:{}, revision:"abc", canManage:true, raceData:{races}});
  if (target.pathname === "/api/race-photos")
    return json({photos:[], limit:12});
  if (target.pathname === "/api/race-videos") {
    const i = Number(target.searchParams.get("heat"));
    const state = stock[i];
    if (target.searchParams.get("revision") !== "abc" || !state) return json({error:"Wrong heat."},409);
    if (req.method === "GET") return json({...state,limit:3,maxBytes:33554432});
    let parts = [];
    req.on("data",chunk=>parts.push(chunk));
    req.on("end",()=>{
      const action = target.searchParams.get("action");
      const body = Buffer.concat(parts);
      writes.push({i,action,body,guard:req.headers["x-dustbowl-video"]});
      if (action === "youtube" && !state.youtube && JSON.parse(body).url === "https://youtu.be/"+yt)
        state.youtube = yt;
      else if (action === "remove-youtube" && target.searchParams.get("id") === yt)
        state.youtube = null;
      else if (action === "upload" && req.headers["content-type"] === "video/quicktime")
        state.clips.push(clip);
      else if (action === "remove" && target.searchParams.get("id") === clip)
        state.clips = [];
      else return json({error:"Unexpected request"},400);
      return json({});
    });
    return;
  }
  const file = path.join(__dirname,target.pathname);
  if (!file.startsWith(__dirname) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json({},404);
  res.setHeader("Content-Type", type[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});

(async ()=>{
  await new Promise(resolve=>server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROMIUM});
    const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block"});
    const faults = [];
    page.on("pageerror",e=>faults.push(e.message));
    await page.route("https://www.youtube-nocookie.com/**",route=>route.fulfill({body:"Mock YouTube player"}));
    page.on("dialog",dialog=>dialog.accept());
    const home = "http://127.0.0.1:" + server.address().port;
    const url = home + "/raceday.html?file=2026-07-04.json&heat=1";
    const checked = (value, locator) => value ? locator.waitFor({state:"visible"}) : locator.waitFor({state:"hidden"});
    await page.goto(url);
    await checked(true,page.getByText("Selected race: Open Finale"));
    const form = page.locator("#race-youtube-form");
    await checked(true,form);
    await page.locator("#race-youtube-url").fill("https://youtu.be/" + yt);
    await page.getByRole("button",{name:"Save replay"}).click();
    await checked(false,form);
    await checked(true,page.getByRole("button",{name:"Play YouTube replay"}));
    assert.equal(await page.locator("iframe").count(),0);
    await page.getByRole("button",{name:"Play YouTube replay"}).click();
    assert((await page.locator("iframe").getAttribute("src")).includes("/embed/"+yt));
    assert.equal(await page.locator("iframe").getAttribute("allowfullscreen"),"");
    assert.equal(await page.locator("iframe").getAttribute("referrerpolicy"),"strict-origin-when-cross-origin");
    await page.selectOption("#classSelect","0");
    await checked(true,page.getByText("Selected race: Open Qualifier"));
    await checked(true,form);
    await page.selectOption("#classSelect","1");
    await checked(true,page.getByRole("button",{name:"Remove replay"}));
    await checked(false,form);
    await page.getByRole("button",{name:"Remove replay"}).click();
    await checked(true,form);
    assert.equal(await page.locator("iframe").count(),0);
    await page.locator("#race-video-files").setInputFiles({name:"From iPhone.mov",mimeType:"video/quicktime",buffer:Buffer.from("test clip")});
    await checked(true,page.getByText("1 clip added. 1 of 3 trackside clips"));
    assert.equal(await page.locator("video").getAttribute("src"),"/api/race-video?race=2026-07-04.json&heat=1&id="+clip+"&revision=abc");
    assert.equal(await page.locator("video").getAttribute("playsinline"),"");
    await page.reload();
    await checked(true,page.locator("video"));
    await page.getByRole("button",{name:"Remove trackside clip 1"}).click();
    await checked(true,page.getByText("No trackside clips yet."));
    assert.deepEqual(writes.map(x=>[x.i,x.action,x.guard]),[[1,"youtube","1"],[1,"remove-youtube","1"],[1,"upload","1"],[1,"remove","1"]]);
    assert.equal(await page.locator("#photo-heading").textContent(),"Race-day photos");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    assert.deepEqual(faults,[]);
    console.log("Race replay save/play/heat switch/delete and phone clip upload/persistence/delete verified in a 390px browser viewport (API fixture).");
  } finally {
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error); process.exitCode=1;});
