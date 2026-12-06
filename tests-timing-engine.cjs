const {test} = require("node:test");
const assert = require("node:assert/strict");
const {racer,order,cross,flagDue,isComplete,stats,ghostDelta,forecast} = require("./js/timing-engine.js");
const {ghostsFrom} = require("./js/timing-history.js");
const {next,newRadio} = require("./js/race-calls.js");

const heat = (session="race",lapTarget=0) => ({
    session,lapTarget,durationMs:30000,graceMs:5000,minLap:1200,flagAt:null,drivers:[racer("Red"),racer("Blue")]
});

test("race starts on green, blocks duplicate/too-fast taps",()=>{
    const h=heat(), [a]=h.drivers;
    assert.equal(cross(h,a,1100),null);
    assert.equal(cross(h,a,4200),"lap");
    assert.equal(cross(h,a,5000),null);
    assert.equal(cross(h,a,6800),"lap");
    assert.deepEqual(a.splits,[4200,2600]);
    assert.equal(a.totalMs,6800);
});

test("qualifying uses each driver's first crossing without giving a lap",()=>{
    const h=heat("qualifying"), [a,b]=h.drivers;
    assert.equal(cross(h,a,3500),"start");
    assert.equal(cross(h,b,6000),"start");
    assert.equal(b.laps,0);
    assert.equal(b.totalMs,0);
    cross(h,a,13000);
    cross(h,b,14200);
    assert.deepEqual([a.totalMs,b.totalMs],[9500,8200]);
    assert.equal(order(h.drivers,h.session)[0],b);
});

test("practice is ranked by fastest and gives late drivers their own window",()=>{
    const h=heat("practice"), [a,b]=h.drivers;
    cross(h,a,0);
    cross(h,b,11000);
    cross(h,a,8100);
    cross(h,a,16000);
    cross(h,b,17400);
    assert.equal(order(h.drivers,"practice")[0],b);
    assert.equal(flagDue(h,30000),false);
    cross(h,a,31500);
    cross(h,b,39500);
    assert.equal(a.done,true);
    assert.equal(b.done,false);
    assert.equal(isComplete(h,41000),false);
    assert.equal(cross(h,b,41500),"lap");
    assert.equal(isComplete(h,41500),true);
});

test("only one crossing counts during grace and late crossings are rejected",()=>{
    const h=heat(), [a,b]=h.drivers;
    cross(h,a,10000);cross(h,b,12000);
    assert.equal(flagDue(h,30000),true);
    assert.equal(cross(h,a,33400),"lap");
    assert.equal(a.done,true);
    assert.equal(cross(h,a,34800),null);
    assert.equal(cross(h,b,35001),null);
    assert.equal(isComplete(h,35000),true);
});

test("lap target triggers checkered independent of timed duration",()=>{
    const h=heat("race",2), [a,b]=h.drivers;
    cross(h,a,50000);cross(h,b,56000);
    const last = next(newRadio(),h.drivers,50000,Infinity,false,Math.random,{lapTarget:2});
    assert.equal(last.label,"Final lap for Red");
    cross(h,a,62500);
    assert.equal(h.flagAt,62500);
    assert.equal(flagDue(h,62500),true);
    assert.equal(isComplete(h,62500),false);
    cross(h,b,64000);
    assert.equal(isComplete(h,64000),true);
    assert.equal(order(h.drivers,h.session)[0],a);
});

test("split stats, forecast and ghost compare equivalent completed laps",()=>{
    const laps=[7300,8000,7600,7100,6900];
    const s=stats(laps);
    assert.equal(s.three,21600);
    assert.equal(s.top5,7380);
    assert.equal(s.top10,null);
    assert.ok(s.sigma>0 && s.consistency<100);
    assert.equal(ghostDelta([1000,2000],[1200,2400]),-600);
    assert.equal(ghostDelta([1000,2000],[1200]),null);
    const h=heat("race",4), [a]=h.drivers;
    cross(h,a,6000);cross(h,a,12000);
    assert.deepEqual(forecast(h,a),{laps:4,ms:24000});
});

test("LapMonitor ghost JSON skips the launch and ignores the file if it is not timing history",()=>{
    const file={documentType:"com.gyfx.LapMonitor.raceJsonData",races:[{name:"A-Main",kind:"race",durationType:"laps",
        drivers:[{name:"Red",laps:[{endTimestamp:20400},{endTimestamp:400},{endTimestamp:9400}]}]}]};
    assert.deepEqual(ghostsFrom(file),[{session:"race",byLaps:true,name:"Red",title:"A-Main",splits:[9000,11000]}]);
    assert.deepEqual(ghostsFrom({...file,documentType:"other"}),[]);
    assert.deepEqual(ghostsFrom({format:"dustbowl-timing-v1",session:"race",mode:"demo",
        drivers:[{name:"Red",splits:[2000]}]}),[]);
});
