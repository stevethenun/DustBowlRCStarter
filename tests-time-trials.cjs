"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {rank,groupArchive,groupKey,selectUploads} = require("./js/time-trials");
const driver = (name, marks) => ({name,laps:marks.map(endTimestamp=>({endTimestamp}))});
const heat = (...drivers) => ({drivers});
const source = (file, entries) => ({file,raceData:{races:entries.map(([race])=>race)},details:{heats:Object.fromEntries(entries.map(([,category],i)=>[i,{category}]))}});
test("combines same date and event without mixing other dates or names",()=>{
    const row = {date:"2026-10-11",title:"kevin track kelly 4wd bl",file:"a.json"};
    const groups = groupArchive([row,{...row,title:" Kevin  Track Kelly 4WD BL ",file:"b.json"},row,
        {...row,date:"2026-10-12",file:"c.json"},{...row,title:"another event",file:"d.json"}]);
    assert.equal(groups.size,3);
    assert.deepEqual(groups.get(groupKey(row)).map(r=>r.file),["a.json","b.json"]);
});
test("fastest post-launch lap wins even when another driver completed more laps",()=>{
    const a=source("a.json",[[heat(driver("Steve",[100,4100,8100,12100]),driver("Spare Tag",[55]),driver("Other Spare Tag",[3745])),"Open"]]);
    const b=source("b.json",[[heat(driver("Kelly",[50,3700])),"Open"]]);
    assert.deepEqual(rank([a,b])[0].standings.map(r=>[r.name,r.best,r.rank]),[["Kelly",3650,1],["Steve",4000,2]]);
});
test("ignores normal races, empty laps, launch timing and duplicates; keeps best attempt per driver",()=>{
    const a=source("a.json",[[heat(driver("Steve",[5000,9000,9000])),"Open"],
        [heat(driver("Not solo",[5,10]),driver("Other",[100,200])),"Open"],
        [heat(driver("Launch Only",[5000,5000])),"Open"]]);
    const b=source("b.json",[[heat(driver(" steve ",[0,3900])),"OPEN"],[heat(driver("Kate",[1,3000])),"2WD Brushed"]]);
    const [open]=rank([a,b],"class:open");
    assert.equal(open.files,2);
    assert.deepEqual(open.standings,[{file:"b.json",heatIndex:0,name:"steve",best:3900,attempts:2,rank:1}]);
    assert.equal(rank([a,b]).length,2);
});
test("ties share position instead of picking a winner alphabetically",()=>{
    const a=source("a.json",[[heat(driver("Kelly",[100,4000])),"Open"]]);
    const b=source("b.json",[[heat(driver("Steve",[0,3900])),"Open"]]);
    assert.deepEqual(rank([a,b])[0].standings.map(r=>r.rank),[1,1]);
});

test("hand-picked runs can have different names but must be archived on the same date",()=>{
    const a={date:"2026-10-11",title:"Tim's laps",file:"a.json"};
    const b={...a,title:"Kelly's laps",file:"b.json"};
    const c={...b,date:"2026-10-12",file:"c.json"};
    const pool=[a,b,c];
    assert.deepEqual(selectUploads(pool,"a.json").selected,[a]);
    assert.deepEqual(selectUploads(pool,"a.json",["a.json","b.json","c.json","not-listed.json"]).selected,[a,b]);
    assert.equal(selectUploads(pool,"missing.json"),null);
});
