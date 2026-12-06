"use strict";

(() => {
    const bank = typeof module !== "undefined" ? require("./chaos-lines.js") : window.DustBowlChaosLines;
    const reactions = typeof module !== "undefined" ? require("./booth-reactions.js") : window.DustBowlBoothReactions;
    const reactionFor = {fastest:[2,4],personal:[2,4],up:[2,5],down:[0,1],slow:[0,1],steady:[3,5]};
    const EVENT = {
        fastest:{score:100,ttl:10500}, personal:{score:80,ttl:9000},
        up:{score:66,ttl:6800}, down:{score:57,ttl:6200},
        slow:{score:46,ttl:7800}, steady:{score:20,ttl:7200}
    };
    const TARGET_COOLDOWN = 52000;
    const EVENT_CAP = 10;
    const validTime = value => Number.isFinite(value) && value > 0;
    const formatLap = ms => (ms / 1000).toFixed(2) + "s";
    const warnings = [
        [10000,15000,"ten","Ten seconds left"],
        [30000,35000,"thirty","Thirty seconds left"],
        [60000,63500,"sixty","One minute left"]
    ];
    const order = drivers => [...drivers].sort((a,b)=>b.laps-a.laps || a.totalMs-b.totalMs);
    const randomBetween = (from,to,rng) => from + (to-from)*rng();
    const newRadio = (rng = Math.random) => ({
        leader:null, leaderSince:0, lastCalledLeader:null, quietUntil:0,
        sent:new Set(), lastLap:false, jokes:0, lastTarget:null, lastEvent:null, lastReaction:null,
        nextJoke:randomBetween(13000,19500,rng), events:new Map(),
        lastByTarget:new Map(), usedByEvent:new Map()
    });

    function queue(radio,event,driver,stamp,reason,extras = {}) {
        if (!driver || !driver.name) return;
        let window = radio.events.get(driver.name);
        if (!window) radio.events.set(driver.name,window = new Map());
        window.set(event,{event,name:driver.name,stamp,reason,...extras});
    }

    function recordLap(radio,drivers,driver,stamp,prior,rank = order) {
        // Runs after a lap has been scored; the old data is captured by the
        // controller before incrementing or changing the order for this crossing.
        if (!prior || !driver || !validTime(driver.lastMs) || !Number.isFinite(stamp) ||
            !Number.isInteger(prior.laps) || prior.laps < 1 || driver.laps !== prior.laps + 1) return;
        const sorted = rank(drivers);
        const place = sorted.findIndex(row=>row.name===driver.name) + 1;
        if (!place) return;
        const active = sorted.filter(row=>row.laps > 0).length;
        const ms = driver.lastMs;
        if (active >= 2 && validTime(prior.fastestMs) && prior.fastestMs - ms >= 20) {
            queue(radio,"fastest",driver,stamp,"New fastest lap (" + formatLap(ms) + ")",{ms});
        } else if (validTime(prior.bestMs) && prior.bestMs - ms >= Math.max(100,prior.bestMs*.018)) {
            queue(radio,"personal",driver,stamp,"Personal best (" + formatLap(ms) + ")");
        }
        if (active >= 2 && Number.isInteger(prior.place) && prior.place > place && prior.place <= sorted.length) {
            queue(radio,"up",driver,stamp,"Moves up the order, P" + prior.place + " to P" + place,{place});
            // The rows directly after the mover and up to their old slot each
            // lost one *position in the standings*, not necessarily a physical pass.
            for (let to = place + 1; to <= prior.place; to++) {
                const displaced = sorted[to-1];
                if (displaced.laps >= 2) {
                    queue(radio,"down",displaced,stamp,"Drops in the order, P" + (to-1) + " to P" + to,{place:to});
                }
            }
        } else if (active >= 2 && Number.isInteger(prior.bestRank) && validTime(prior.bestMs) && prior.bestMs - ms >= 20) {
            const lapRank = 1 + sorted.filter(d=>validTime(d.bestMs) && d.bestMs < ms).length;
            if (lapRank < prior.bestRank && lapRank > 1) {
                queue(radio,"up",driver,stamp,"Moves up the lap-time order, " + prior.bestRank + " to " + lapRank +
                    " (" + formatLap(ms) + ")",{lapRank,score:86,lapBest:ms});
            }
        }
        if (prior.laps >= 2 && validTime(prior.lastMs) && validTime(prior.bestMs)) {
            const baseline = Math.max(prior.lastMs,prior.bestMs);
            if (ms - baseline >= Math.max(750,baseline*.28)) {
                queue(radio,"slow",driver,stamp,"Slower than recent pace (" + formatLap(ms) + ")",{lap:driver.laps});
            } else if (Math.abs(ms - prior.lastMs) <= Math.max(150,prior.lastMs*.095)) {
                queue(radio,"steady",driver,stamp,"Matching recent pace (" + formatLap(ms) + ")",{lap:driver.laps});
            }
        }
    }

    function eventCall(radio,sorted,ran,rng) {
        const fieldBest = Math.min(...sorted.map(driver=>validTime(driver.bestMs) ? driver.bestMs : Infinity));
        const position = new Map(sorted.map((driver,index)=>[driver.name,{driver,place:index+1}]));
        const candidates = [];
        for (const [name,window] of radio.events) {
            const row = position.get(name);
            for (const [event,entry] of window) {
                const rules = EVENT[event];
                const age = ran - entry.stamp;
                if (!row?.driver?.laps || age > rules.ttl ||
                    (entry.place !== undefined && entry.place !== row.place) ||
                    (entry.lap !== undefined && entry.lap !== row.driver.laps) ||
                    (event === "fastest" && entry.ms !== fieldBest) ||
                    (entry.lapRank !== undefined && (row.driver.bestMs !== entry.lapBest ||
                        1 + sorted.filter(d=>validTime(d.bestMs) && d.bestMs < entry.lapBest).length !== entry.lapRank))) {
                    window.delete(event);continue;
                }
                if (age < 0 || ran-(radio.lastByTarget.get(name) ?? -Infinity) < TARGET_COOLDOWN) continue;
                const lines = bank?.[event];
                if (!Array.isArray(lines) || lines.length !== 6) continue;
                // Fresh, unambiguous events win; in similar cases favor variety.
                const score = (entry.score ?? rules.score) - 9 * age / rules.ttl -
                    (radio.lastTarget===name ? 14 : 0) - (radio.lastEvent===event ? 8 : 0);
                candidates.push({...entry,place:row.place,score,lines});
            }
            if (!window.size) radio.events.delete(name);
        }
        if (!candidates.length) return null;
        candidates.sort((a,b)=>b.score-a.score || b.stamp-a.stamp || a.place-b.place);
        const chosen=candidates[0];
        let used = radio.usedByEvent.get(chosen.event);
        if (!used) {
            used = {indices:new Set(),last:null};
            radio.usedByEvent.set(chosen.event,used);
        }
        if (used.indices.size === chosen.lines.length) used.indices.clear();
        const free = chosen.lines.map((_,index)=>index).filter(index=>!used.indices.has(index) && index!==used.last);
        const ix = free[Math.min(free.length-1,Math.max(0,Math.floor(rng()*free.length)))];
        used.indices.add(ix);
        used.last=ix;
        radio.events.delete(chosen.name);
        radio.lastByTarget.set(chosen.name,ran);
        radio.lastTarget=chosen.name;
        radio.lastEvent=chosen.event;
        radio.jokes++;
        radio.nextJoke=ran+randomBetween(24500,39500,rng);
        const cues = ["p"+chosen.place,chosen.event+"-"+ix];
        let label = chosen.name + ", P" + chosen.place + " · " + chosen.reason + ": " + chosen.lines[ix];
        if (reactions?.length && rng() > .64) {
            const pool = reactionFor[chosen.event].filter(i=>i!==radio.lastReaction);
            const extra = pool[Math.min(pool.length - 1,Math.floor(rng()*pool.length))];
            radio.lastReaction = extra;
            cues.push("r"+extra);
            label += " " + reactions[extra];
        }
        radio.quietUntil=ran+(cues.length > 2 ? 7200 : 5600);
        return {type:"joke",cues,label};
    }

    function next(radio,drivers,ran,duration,banter,rng = Math.random, options = {}) {
        const left = duration - ran;
        if (left <= 0) return null;
        // Consume older thresholds if a background tab jumped past them. Don't fire
        // obsolete calls or shout the initial time over the start cue.
        let warning = null;
        for (const [limit,minimum,cue,label] of warnings) {
            if (duration > minimum && left <= limit && !radio.sent.has(cue)) {
                radio.sent.add(cue);
                warning ??= {type:"warning",cues:[cue],label};
            }
        }
        const sorted = (options.order ?? order)(drivers);
        const leader = sorted[0]?.laps > 0 ? sorted[0] : null;
        if (leader && leader.name !== radio.leader) {
            radio.leader = leader.name;
            radio.leaderSince = ran;
            radio.lastCalledLeader ??= leader.name; // First established leader is not a lead change.
        }
        const reserve = ms => { radio.quietUntil = ran + ms; };
        if (warning) {
            reserve(2300);
            return warning;
        }
        const lapLeader = [...drivers].sort((a,b)=>b.laps-a.laps || a.totalMs-b.totalMs)[0];
        if (!radio.lastLap && options.lapTarget > 1 && lapLeader?.laps === options.lapTarget-1) {
            radio.lastLap = true;
            reserve(3300);
            return {type:"lastlap",cues:["lastlap"],label:"Final lap for " + lapLeader.name};
        }
        const warningSoon = warnings.some(([limit,minimum,cue])=>
            duration > minimum && !radio.sent.has(cue) && left > limit && left-limit < 4200);
        if (ran < 1500 || ran < radio.quietUntil || left <= 3900 || warningSoon) return null;

        // A timed race has no fixed last lap. Only estimate on the leader's
        // crossing using the median of three recent lap times, not a fixed guess.
        if (!radio.lastLap && leader?.recent?.length === 3 && ran - (leader.lastCross ?? leader.totalMs) <= 3500) {
            const median = [...leader.recent].sort((a,b)=>a-b)[1];
            if (duration - (leader.lastCross ?? leader.totalMs) <= median * .9) {
                radio.lastLap = true;
                reserve(3300);
                return {type:"lastlap",cues:["lastlap"],label:"Likely final lap for " + leader.name};
            }
        }
        if (options.leaderCalls !== false && leader && leader.name !== radio.lastCalledLeader && ran-radio.leaderSince >= 750) {
            radio.lastCalledLeader = leader.name;
            reserve(5100);
            return {type:"lead",cues:["lead"],label:"New leader: " + leader.name};
        }
        if (!banter || left <= 12000 || ran < radio.nextJoke || radio.jokes >= EVENT_CAP) return null;
        return eventCall(radio,sorted,ran,rng);
    }

    const calls = {order,newRadio,recordLap,next};
    if (typeof module !== "undefined") module.exports = calls;
    else window.DustBowlCalls = calls;
})();
