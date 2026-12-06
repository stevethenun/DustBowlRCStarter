"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {newRadio,next,order,recordLap} = require("./js/race-calls.js");
const zero = () => 0;
const d = (name,laps,totalMs,recent=[9000,9000,9000]) => ({name,laps,totalMs,recent});

test("same standings order, genuine lead changes only, with debounce",()=>{
    const radio=newRadio(zero);
    const original=[d("B",1,9200),d("A",1,9000)];
    assert.equal(order(original)[0].name,"A");
    assert.equal(next(radio,original,9250,120000,false),null);
    const passed=[d("A",1,9000),d("B",2,18700)];
    assert.equal(next(radio,passed,18750,120000,false),null);
    assert.equal(next(radio,passed,19499,120000,false),null);
    assert.deepEqual(next(radio,passed,19500,120000,false),
        {type:"lead",cues:["lead"],label:"New leader: B"});
    assert.equal(next(radio,passed,24750,120000,false),null);
});

test("warnings fire once; no old warning or banter over a late wake",()=>{
    const radio=newRadio(zero);
    const field=[d("A",4,34100),d("B",3,31100)];
    assert.deepEqual(next(radio,field,60000,120000,true).cues,["sixty"]);
    assert.equal(next(radio,field,60100,120000,true),null);
    assert.deepEqual(next(radio,field,90000,120000,true).cues,["thirty"]);
    assert.deepEqual(next(radio,field,110000,120000,true).cues,["ten"]);
    const late=newRadio(zero);
    assert.deepEqual(next(late,field,110010,120000,true).cues,["ten"]);
    assert.equal(next(late,field,112400,120000,true),null);
    assert.equal(next(newRadio(zero),field,100,60000,true),null);
});

test("a likely final lap needs three laps and a fresh crossing, and doesn't repeat",()=>{
    const radio=newRadio(zero);
    const field=[d("A",6,52500,[8500,9500,9200]),d("B",5,51000)];
    assert.equal(next(radio,field,50000,60000,false).type,"warning");
    assert.equal(next(radio,[d("A",2,52500,[8500,9500])],52500,60000,false),null);
    assert.equal(next(radio,field,52600,60000,false).type,"lastlap");
    assert.equal(next(radio,field,56000,60000,false),null);
    assert.equal(next(newRadio(zero),field,57000,60000,false)?.type,"warning");
});

const prepare = () => {
    const radio = newRadio(zero);
    radio.nextJoke = 0;
    return radio;
};
const racer = (name,laps,totalMs,lastMs,bestMs=lastMs) =>
    ({name,laps,totalMs,lastMs,bestMs,recent:laps>2?[lastMs,lastMs,lastMs]:[]});
const prior = (laps,place,bestMs,lastMs=bestMs,fastestMs=bestMs,totalMs=0) =>
    ({laps,place,bestMs,lastMs,fastestMs,totalMs});

test("first laps never trigger a joke, but an established new best can call P1",()=>{
    const radio=prepare();
    const a=racer("A",1,12000,12000), b=racer("B",1,13000,13000);
    recordLap(radio,[a,b],a,12000,prior(0,2,null,null,13000));
    assert.equal(next(radio,[a,b],14000,300000,true,zero),null);
    Object.assign(a,racer("A",2,21300,9300));
    recordLap(radio,[a,b],a,21300,prior(1,1,12000,12000,12000));
    assert.equal(next(radio,[a,b],21300,300000,false,zero),null);
    const result=next(radio,[a,b],21310,300000,true,zero);
    assert.equal(result.type,"joke");
    assert.deepEqual(result.cues,["p1","fastest-0"]);
    assert.match(result.label,/^A, P1 · New fastest lap \(9.30s\): /);
    assert.equal(next(radio,[a,b],21320,300000,true,zero),null);
});

test("solo practice can get a measured personal best but not a field fastest",()=>{
    const radio=prepare();
    const a=racer("Solo",2,22600,10600);
    recordLap(radio,[a],a,22600,prior(1,1,12000));
    const result=next(radio,[a],22610,300000,true,zero);
    assert.deepEqual(result.cues,["p1","personal-0"]);
    assert.match(result.label,/Personal best/);
});

test("position changes use actual ranked rivals without claiming a physical pass",()=>{
    const a=racer("A",6,58000,10100,9700), b=racer("B",4,40500,10700,9200),
        c=racer("C",4,41300,10800,9300), d=racer("D",5,50000,10800,9100);
    const field=[a,b,c,d];
    const up=prepare(), down=prepare();
    recordLap(up,field,d,50000,prior(4,4,9100,10800,9000));
    recordLap(down,field,d,50000,prior(4,4,9100,10800,9000));
    const rise=next(up,field,50100,300000,true,zero);
    assert.deepEqual(rise.cues,["p2","up-0"]);
    assert.match(rise.label,/D, P2 · Moves up the order, P4 to P2/);
    // D just got a prior comment, so one of the actual displaced racers gets the mic.
    down.lastByTarget.set("D",45000);
    const drop=next(down,field,50100,300000,true,zero);
    assert.deepEqual(drop.cues,["p3","down-0"]);
    assert.match(drop.label,/B, P3 · Drops in the order, P2 to P3/);
    assert.doesNotMatch(drop.label,/passes|crashes/i);
});

test("only a meaningful recent slowdown earns a slow call, and a newer lap invalidates it",()=>{
    const fast=racer("A",5,48000,9700,9300), slow=racer("B",3,31800,11900,9200);
    const lose=prepare(), stale=prepare();
    recordLap(lose,[fast,slow],slow,31800,prior(2,2,9200,9050,9000));
    recordLap(stale,[fast,slow],slow,31800,prior(2,2,9200,9050,9000));
    assert.deepEqual(next(lose,[fast,slow],32000,300000,true,zero).cues,["p2","slow-0"]);
    Object.assign(slow,racer("B",4,41100,9300,9200));
    assert.equal(next(stale,[fast,slow],33000,300000,true,zero),null);
    const steady=prepare();
    const p=racer("B",3,31800,10200,9200);
    recordLap(steady,[fast,p],p,31800,prior(2,2,9200,10000,9000));
    assert.deepEqual(next(steady,[fast,p],32000,300000,true,zero).cues,["p2","steady-0"]);
});

test("stronger events beat idle steady calls, stale events are not recycled",()=>{
    const radio=prepare();
    const a=racer("A",5,44800,7900), b=racer("B",4,44000,10000,9500);
    recordLap(radio,[a,b],a,44800,prior(4,1,9000,9300,9000));
    recordLap(radio,[a,b],b,44000,prior(3,2,9500,10000,9000));
    assert.deepEqual(next(radio,[a,b],45000,300000,true,zero).cues,["p1","fastest-0"]);
    assert.equal(next(radio,[a,b],78000,300000,true,zero),null);

    const superseded=prepare();
    recordLap(superseded,[a,b],a,44800,prior(4,1,9000,9300,9000));
    // Another racer already set a faster benchmark by the time we play the old candidate.
    Object.assign(b,racer("B",5,51500,7500));
    assert.equal(next(superseded,[a,b],51500,300000,true,zero),null);
});

test("target cooldown and rotating line IDs avoid piling on the same racer",()=>{
    const radio=prepare();
    const fire = (name,stamp) => {
        const a=racer("A",5,stamp-400,8100,8100), b=racer("B",4,stamp,8400,8400);
        const target=name==="A"?a:b;
        recordLap(radio,[a,b],target,stamp,prior(target.laps-1,name==="A"?1:2,9800,9800,6500));
        return next(radio,[a,b],stamp+50,300000,true,zero);
    };
    assert.deepEqual(fire("A",20000).cues,["p1","personal-0"]);
    assert.equal(fire("B",26000),null);
    assert.equal(fire("A",45000),null);
    assert.deepEqual(fire("B",45500).cues,["p2","personal-1"]);
    assert.deepEqual(fire("A",74000).cues,["p1","personal-2"]);
    assert.equal(next(radio,[racer("A",4,110000,8000)],130000,300000,true,zero),null);
});

test("critical time warning consumes the slot before a fresh measured joke",()=>{
    const radio=prepare();
    const a=racer("A",3,59800,8900), b=racer("B",2,59100,10100,9800);
    recordLap(radio,[a,b],a,59800,prior(2,1,10100,11800,9800));
    const field=[a,b];
    assert.equal(next(radio,field,59900,120000,true,zero),null);
    assert.deepEqual(next(radio,field,60000,120000,true,zero).cues,["sixty"]);
    assert.equal(next(radio,field,61300,120000,true,zero),null);
    assert.deepEqual(next(radio,field,62500,120000,true,zero).cues,["p1","fastest-0"]);
});

test("climbing lap-time order is distinct from taking a race position",()=>{
    const radio=newRadio(()=>0);
    const field=[
        {name:"A",laps:4,totalMs:21000,bestMs:4200,lastMs:5000},
        {name:"B",laps:4,totalMs:22000,bestMs:4900,lastMs:5200},
        {name:"C",laps:3,totalMs:22500,bestMs:4550,lastMs:4550}
    ];
    const c=field[2];
    recordLap(radio,field,c,22500,{laps:2,bestMs:5800,lastMs:5800,totalMs:17950,place:3,bestRank:3,fastestMs:4200});
    const call=next(radio,field,22600,140000,true,()=>0);
    assert.match(call.label,/C, P3.*lap-time order, 3 to 2/);
    assert.deepEqual(call.cues,["p3","up-0"]);
});

test("the booth sometimes adds a matching reaction without changing the race event",()=>{
    const radio=newRadio(()=>0);
    const alex={name:"Alex",laps:3,totalMs:17000,bestMs:4000,lastMs:4000};
    const rival={name:"Sam",laps:2,totalMs:15000,bestMs:5200,lastMs:5500};
    recordLap(radio,[alex,rival],alex,17000,
        {laps:2,bestMs:6000,lastMs:6200,totalMs:13000,place:1,fastestMs:5200});
    const call=next(radio,[alex,rival],17150,130000,true,()=>.99);
    assert.match(call.label,/Alex, P1.*fastest lap.*No notes/);
    assert.deepEqual(call.cues,["p1","fastest-5","r4"]);
});
