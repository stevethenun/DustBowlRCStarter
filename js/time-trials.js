"use strict";

const TimeTrials = (() => {
    const key = value => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
    const groupKey = row => row.date + "\u001f" + key(row.title);
    const groupArchive = entries => {
        const groups = new Map();
        for (const row of entries) {
            const id = groupKey(row);
            if (!groups.has(id)) groups.set(id, []);
            if (!groups.get(id).some(existing => existing.file === row.file)) groups.get(id).push(row);
        }
        return groups;
    };

    function selectUploads(entries, anchor, requested = []) {
        const current = entries.find(row => row.file === anchor);
        if (!current) return null;
        const onDate = entries.filter(row => row.date === current.date);
        const chosen = new Set(requested);
        const match = groupArchive(onDate).get(groupKey(current)) || [];
        return {onDate, selected:chosen.size ? onDate.filter(row => chosen.has(row.file)) : match};
    }

    function rank(sources, selectedClass = "") {
        const classes = new Map();
        for (const {file, raceData, details} of sources) {
            (raceData?.races || []).forEach((heat, heatIndex) => {
                const timed = (Array.isArray(heat.drivers) ? heat.drivers : []).flatMap(driver => {
                    const name = String(driver?.name ?? "").trim();
                    const marks = (Array.isArray(driver?.laps) ? driver.laps : [])
                        .map(lap => lap?.endTimestamp).filter(n => Number.isSafeInteger(n) && n >= 0)
                        .sort((a,b) => a-b);
                    const best = marks.slice(1).reduce((minimum, mark, i) => {
                        const split = mark - marks[i];
                        return split > 0 ? Math.min(minimum, split) : minimum;
                    }, Infinity);
                    return Number.isFinite(best) ? [{name,best}] : [];
                });
                // LapMonitor can include other transponders with only a launch crossing.
                // They didn't record a timed lap and don't make this a multi-driver race.
                if (timed.length !== 1 || !timed[0].name) return;
                const {name,best} = timed[0];
                const actualClass = details?.heats?.[heatIndex]?.category || "";
                const classKey = key(actualClass);
                if (selectedClass && "class:" + classKey !== selectedClass) return;
                if (!classes.has(classKey)) classes.set(classKey, {label:actualClass || "Uncategorized", drivers:new Map(), files:new Set()});
                const group = classes.get(classKey);
                group.files.add(file);
                const previous = group.drivers.get(key(name));
                const run = {file, heatIndex, name, best, attempts:(previous?.attempts || 0) + 1};
                if (!previous || best < previous.best) group.drivers.set(key(name), run);
                else previous.attempts++;
            });
        }
        return [...classes.values()].sort((a,b) => a.label.localeCompare(b.label)).map(group => ({
            label:group.label,
            files:group.files.size,
            standings:[...group.drivers.values()].sort((a,b) => a.best-b.best || a.name.localeCompare(b.name))
                .map((row,i,rows) => ({...row, rank:rows.findIndex(other => other.best === row.best)+1}))
        }));
    }
    return {groupArchive, groupKey, selectUploads, rank};
})();
if (typeof module !== "undefined") module.exports = TimeTrials;
