"use strict";

(() => {
    const MAX = 18 * 3600 * 1000;
    const LAP_LIMIT = 1000;
    const order = (drivers, type) => [...drivers].sort((a,b) =>
        type === "practice" ? (a.bestMs ?? Infinity) - (b.bestMs ?? Infinity) || b.laps - a.laps || a.totalMs - b.totalMs :
            b.laps - a.laps || a.totalMs - b.totalMs);
    function racer(name, nextDemo) {
        return {name,nextDemo,laps:0,lastMs:null,bestMs:null,totalMs:0,lastCross:0,
            startMs:null,done:false,recent:[],splits:[]};
    }
    const cutoff = (heat,d) => heat.lapTarget ?
        heat.flagAt ?? MAX : heat.session === "practice" && d.startMs !== null ?
            Math.min(MAX,d.startMs + heat.durationMs) : heat.durationMs;
    function accepts(heat,d,stamp) {
        if (!Number.isFinite(stamp) || stamp < 0 || stamp > MAX || d.done || d.laps >= LAP_LIMIT) return false;
        if (d.startMs === null && heat.session !== "race") return stamp < cutoff(heat,d);
        const limit = cutoff(heat,d);
        return stamp - d.lastCross >= heat.minLap && (stamp <= limit || stamp <= Math.min(MAX,limit + heat.graceMs));
    }
    function cross(heat,d,stamp) {
        if (!accepts(heat,d,stamp)) return null;
        if (d.startMs === null && heat.session !== "race") {
            d.startMs = stamp;
            d.lastCross = stamp;
            return "start";
        }
        d.startMs ??= 0;
        d.lastMs = stamp - d.lastCross;
        d.splits.push(d.lastMs);
        d.lastCross = stamp;
        d.totalMs = stamp - d.startMs;
        d.laps++;
        d.bestMs = Math.min(d.lastMs,d.bestMs ?? Infinity);
        d.recent.push(d.lastMs);
        if (d.recent.length > 3) d.recent.shift();
        if (heat.lapTarget && heat.flagAt === null && d.laps === heat.lapTarget) heat.flagAt = stamp;
        if (stamp >= cutoff(heat,d) || d.laps >= LAP_LIMIT) d.done = true;
        return "lap";
    }
    function flagDue(heat,stamp) {
        if (heat.lapTarget) return heat.flagAt !== null;
        if (stamp < heat.durationMs) return false;
        return heat.session !== "practice" || heat.drivers.every(d=>d.startMs === null || d.done || stamp >= cutoff(heat,d));
    }
    function isComplete(heat,stamp) {
        return stamp >= MAX || heat.drivers.every(d => d.done ||
            stamp >= cutoff(heat,d) + (d.startMs !== null || heat.session === "race" ? heat.graceMs : 0));
    }
    function stats(splits) {
        if (!splits.length) return null;
        const average = values => values.reduce((sum,v)=>sum+v,0) / values.length;
        const sorted = [...splits].sort((a,b)=>a-b);
        let three = Infinity;
        for (let i=2;i<splits.length;i++) three = Math.min(three,splits[i]+splits[i-1]+splits[i-2]);
        const mean = average(sorted);
        const sigma = Math.sqrt(average(sorted.map(v=>(v-mean)**2)));
        return {mean,sigma,consistency:Math.max(0,100*(1-sigma/mean)),
            three:Number.isFinite(three) ? three : null,
            top5:splits.length >= 5 ? average(sorted.slice(0,5)) : null,
            top10:splits.length >= 10 ? average(sorted.slice(0,10)) : null};
    }
    const sum = values => values.reduce((a,b)=>a+b,0);
    function ghostDelta(splits,ghost) {
        const n = splits.length;
        return n && ghost?.length >= n ? sum(splits)-sum(ghost.slice(0,n)) : null;
    }
    function forecast(heat,d) {
        if (!d.laps) return null;
        const pace = sum(d.recent)/d.recent.length;
        if (heat.lapTarget) return {laps:heat.lapTarget,ms:d.totalMs + Math.max(0,heat.lapTarget-d.laps)*pace};
        const max = heat.session === "qualifying" ? heat.durationMs-d.startMs : heat.durationMs;
        const laps = d.laps + Math.max(0,Math.floor((max - d.totalMs)/pace));
        return {laps,ms:d.totalMs+(laps-d.laps)*pace};
    }
    const timing = {MAX,LAP_LIMIT,order,racer,accepts,cross,cutoff,flagDue,isComplete,stats,ghostDelta,forecast};
    if (typeof module !== "undefined") module.exports = timing;
    else window.DustBowlTiming = timing;
})();
