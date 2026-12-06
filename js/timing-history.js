"use strict";

(() => {
    const key = "dustbowl.timing-history.v1";
    const valid = row => row && typeof row.title === "string" && Array.isArray(row.drivers) &&
        ["race","qualifying","practice"].includes(row.session);
    function read() {
        try { return JSON.parse(localStorage.getItem(key) || "[]").filter(valid).slice(0,24); } catch { return []; }
    }
    function save(row) {
        try {
            localStorage.setItem(key, JSON.stringify([row,...read().filter(r=>r.id!==row.id)].slice(0,24)));
            return true;
        } catch { return false; }
    }
    function capture(heat) {
        return {format:"dustbowl-timing-v1",id:heat.id || crypto.randomUUID(),date:new Date().toISOString(),title:heat.title,
            category:heat.category,track:heat.track,notes:heat.notes,session:heat.session,mode:heat.mode,
            lapTarget:heat.lapTarget,durationMs:heat.durationMs,elapsedMs:heat.stoppedAt,minLap:heat.minLap,graceMs:heat.graceMs,
            countdownMs:heat.countdownMs,trackLength:heat.trackLength,targetMs:heat.targetMs,threshold:heat.threshold,units:heat.units,
            drivers:window.DustBowlTiming.order(heat.drivers,heat.session).map(d=>({name:d.name,totalMs:d.totalMs,
                laps:d.laps,lastMs:d.lastMs,bestMs:d.bestMs,splits:[...d.splits]}))};
    }
    function exportFile(row,csv) {
        const quote = v => {
            let value = String(v ?? "");
            if (/^[\s\x00-\x1f]*[=+\-@]|^[\t\r\n]/u.test(value)) value = "'" + value;
            return '"' + value.replace(/"/g,'""') + '"';
        };
        const table = [["Heat","Class","Session","Source","Date UTC","Track","Notes","Position","Driver","Lap","Lap seconds","Driver elapsed seconds"]];
        row.drivers.forEach((d,i)=>{
            let total = 0;
            (d.splits.length ? d.splits : [null]).forEach((ms,n)=>{
                if (ms !== null) total += ms;
                table.push([row.title,row.category,row.session,row.mode,row.date,row.track,row.notes,i+1,d.name,
                    ms===null ? "" : n+1,ms===null ? "" : (ms/1000).toFixed(3),ms===null ? "" : (total/1000).toFixed(3)]);
            });
        });
        const content = csv ? "\uFEFF"+table.map(line=>line.map(quote).join(",")).join("\r\n") :
            JSON.stringify(row,null,2);
        const url = URL.createObjectURL(new Blob([content],{type:csv?"text/csv;charset=utf-8":"application/json"}));
        const a = document.createElement("a");
        a.href = url;a.download = (row.title.replace(/[^a-z\d _-]+/gi,"").trim().slice(0,64) || "dust-bowl-heat") + (csv?".csv":".json");
        document.body.append(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),1500);
    }
    function ghostsFrom(data) {
        const max = 18*3600*1000;
        const list = data?.documentType === "com.gyfx.LapMonitor.raceJsonData" ? data.races :
            data?.format === "dustbowl-timing-v1" && data.mode !== "demo" ? [data] : [];
        if (!Array.isArray(list)) return [];
        const found = [];
        for (const race of list.slice(0,48)) {
            const local = race?.format === "dustbowl-timing-v1";
            if (!race || !Array.isArray(race.drivers)) continue;
            const session = local ? race.session : race.kind === "qualification" ? "qualifying" :
                race.kind === "training" ? "practice" : race.kind;
            if (!["race","practice","qualifying"].includes(session)) continue;
            const byLaps = local ? Boolean(race.lapTarget) : race.durationType === "laps";
            for (const d of race.drivers.slice(0,16)) {
                if (!d || typeof d.name !== "string" || !d.name.trim() || found.length >= 200) continue;
                let splits;
                if (local) splits=d.splits;
                else {
                    if (!Array.isArray(d.laps)) continue;
                    const times = [...new Set(d.laps.slice(0,1001).map(l=>l?.endTimestamp)
                        .filter(t=>Number.isInteger(t) && t>=0 && t<=max))].sort((a,b)=>a-b);
                    // Same launch-pass convention as the club's archived LapMonitor viewer.
                    splits = times.slice(1).map((stamp,i)=>stamp-times[i]);
                }
                if (!Array.isArray(splits) || !splits.length || splits.length>1000 ||
                    !splits.every(ms=>Number.isInteger(ms)&&ms>0&&ms<=max) ||
                    splits.reduce((total,ms)=>total+ms,0)>max) continue;
                found.push({session,byLaps,name:d.name.trim().slice(0,80),
                    title:String((local?race.title:race.name) || "Imported heat").slice(0,100),splits});
            }
        }
        return found;
    }
    const history = {read,save,capture,exportFile,ghostsFrom};
    if (typeof module !== "undefined") module.exports = history;
    else window.DustBowlHistory = history;
})();
