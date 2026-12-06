"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {newRadio,next,order} = require("./js/race-calls.js");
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

test("banter selects a ranked non-leader, varies who and what, can be disabled, and has a cap",()=>{
    const radio=newRadio(zero);
    const field=[d("B",4,31500),d("C",3,31000),d("A",5,32300),d("D",0,0,[])];
    assert.equal(next(radio,field,33000,300000,false,zero),null);
    assert.deepEqual(next(radio,field,33000,300000,true,zero).cues,["p2","j0"]);
    assert.equal(next(radio,field,40000,300000,true,zero),null);
    assert.deepEqual(next(radio,field,63000,300000,true,zero).cues,["p3","j1"]);
    assert.deepEqual(next(radio,field,93000,300000,true,zero).cues,["p2","j0"]);
    assert.equal(next(radio,field,123000,300000,true,zero),null);
    assert.equal(next(newRadio(zero),[field[2]],40000,300000,true,zero),null);
});
