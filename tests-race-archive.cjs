const assert = require('node:assert/strict');
const {filterArchive,PAGE_SIZE} = require('./js/race-days.js');
const rows = [
 {date:"2026-12-05",title:"Saturday Dirt",track:"Kevin Track",classes:["2WD Brushed"],heatNames:["Québec Final"]},
 {date:"2026-12-06",title:"Sunday Dust",track:"KEVIN TRACK – Fall Layout",classes:["Open"]},
 {date:"2025-11-08",title:"Old Dirt",classes:[]}
];
assert.deepEqual(filterArchive(rows,{year:"2026",month:"2026-12",category:"2wd brushed",query:"quebec sat"}),[rows[0]]);
assert.deepEqual(filterArchive(rows,{query:"sunday open"}),[rows[1]]);
assert.deepEqual(filterArchive(rows,{query:"dirt",year:"2025"}),[rows[2]]);
assert.deepEqual(filterArchive(rows,{query:"no matches"}),[]);
assert.deepEqual(filterArchive(rows,{track:"track:kevin track"}),[rows[0]]);
assert.deepEqual(filterArchive(rows,{track:"unassigned"}),[rows[2]]);
assert.deepEqual(filterArchive(rows,{query:"fall layout",track:"track:kevin track – fall layout",category:"open"}),[rows[1]]);
assert.equal(PAGE_SIZE,20);
console.log('Archive filtering passed');
