"use strict";

(() => {
    const jokes = [
        "The throttle is on the right.",
        "That curb is not your teammate.",
        "The track is not a sightseeing tour.",
        "You can stop inspecting the dirt.",
        "That racing line needs a map.",
        "Somebody wake up the motor.",
        "The finish line is the other way.",
        "The cones are not checkpoints."
    ];
    const warnings = [
        [10000,15000,"ten","Ten seconds left"],
        [30000,35000,"thirty","Thirty seconds left"],
        [60000,63500,"sixty","One minute left"]
    ];
    const order = drivers => [...drivers].sort((a,b)=>b.laps-a.laps || a.totalMs-b.totalMs);
    const randomBetween = (from,to,rng) => from + (to-from)*rng();
    const newRadio = (rng = Math.random) => ({
        leader:null, leaderSince:0, lastCalledLeader:null, quietUntil:0,
        sent:new Set(), lastLap:false, jokes:0, lastJoke:null, lastTarget:null,
        nextJoke:randomBetween(14000,32500,rng)
    });

    function next(radio,drivers,ran,duration,banter,rng = Math.random) {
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
        const sorted = order(drivers);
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
        const warningSoon = warnings.some(([limit,minimum,cue])=>
            duration > minimum && !radio.sent.has(cue) && left > limit && left-limit < 4200);
        if (ran < 1500 || ran < radio.quietUntil || left <= 3900 || warningSoon) return null;

        // A timed race has no fixed last lap. Only estimate on the leader's
        // crossing using the median of three recent lap times, not a fixed guess.
        if (!radio.lastLap && leader?.recent?.length === 3 && ran - leader.totalMs <= 3500) {
            const median = [...leader.recent].sort((a,b)=>a-b)[1];
            if (duration - leader.totalMs <= median * .9) {
                radio.lastLap = true;
                reserve(3300);
                return {type:"lastlap",cues:["lastlap"],label:"Likely final lap for " + leader.name};
            }
        }
        if (leader && leader.name !== radio.lastCalledLeader && ran-radio.leaderSince >= 750) {
            radio.lastCalledLeader = leader.name;
            reserve(5100);
            return {type:"lead",cues:["lead"],label:"New leader: " + leader.name};
        }
        if (!banter || left <= 12000 || ran < radio.nextJoke || radio.jokes >= 3) return null;
        const candidates = sorted.map((driver,index)=>({driver,place:index+1}))
            .filter(({driver,place})=>place>1 && driver.laps>0);
        if (!candidates.length) return null;
        const pool = candidates.length>1 ? candidates.filter(t=>t.driver.name!==radio.lastTarget) : candidates;
        const target = pool[Math.floor(rng()*pool.length)];
        const lines = jokes.map((_,index)=>index).filter(index=>index!==radio.lastJoke);
        const line = lines[Math.floor(rng()*lines.length)];
        radio.lastTarget = target.driver.name;
        radio.lastJoke = line;
        radio.jokes++;
        radio.nextJoke = ran + randomBetween(30000,70000,rng);
        reserve(4900);
        return {type:"joke",cues:["p"+target.place,"j"+line],label:target.driver.name + ", P" + target.place + ": " + jokes[line]};
    }

    const calls = {order,newRadio,next};
    if (typeof module !== "undefined") module.exports = calls;
    else window.DustBowlCalls = calls;
})();
