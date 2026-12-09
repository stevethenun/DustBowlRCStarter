"use strict";
const PAGE_SIZE = 20;
const fold = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const monthLabel = new Intl.DateTimeFormat("en-US", {month:"long", year:"numeric", timeZone:"UTC"});
const dayLabel = new Intl.DateTimeFormat("en-US", {weekday:"short", month:"short", day:"numeric", year:"numeric", timeZone:"UTC"});
const stamp = day => new Date(day + "T12:00:00Z");
const trackKey = value => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

function filterArchive(entries, {query="", year="", month="", category="", track=""}={}) {
    const terms = fold(query).split(/\s+/).filter(Boolean);
    return entries.filter(row => {
        if ((year && !row.date.startsWith(year + "-")) || (month && !row.date.startsWith(month + "-"))) return false;
        if (category && !(row.classes || []).some(c => fold(c) === category)) return false;
        if (track === "unassigned" && row.track) return false;
        if (track.startsWith("track:") && trackKey(row.track) !== track.slice(6)) return false;
        if (!terms.length) return true;
        const day = stamp(row.date);
        const haystack = fold([row.date, Number.isFinite(+day) ? dayLabel.format(day) : "",
            row.track, row.title, ...(row.classes || []), ...(row.heatNames || [])].join(" "));
        return terms.every(term => haystack.includes(term));
    });
}

if (typeof module !== "undefined") module.exports = {filterArchive, PAGE_SIZE};
if (typeof document !== "undefined") {
    const byId = id => document.getElementById(id);
    const select = byId("raceDaySelect"), view = byId("viewRaceBtn"), status = byId("raceStatus");
    const search = byId("archive-search"), year = byId("archive-year"), month = byId("archive-month"), category = byId("archive-class");
    const track = byId("archive-track");
    const recordBoard = byId("track-records-board"), recordStatus = byId("track-records-status");
    const recordResults = byId("track-records-results"), recordCache = new Map();
    let recordGeneration = 0;
    const table = byId("race-table-wrap").querySelector("table"), pager = byId("archive-pages");
    let entries = [], page = 0;
    const action = new URLSearchParams(location.search).get("removed");
    if (action === "day" || action === "race") byId("archive-action-status").textContent =
        action === "day" ? "Race results for that date were removed." : "Race removed.";
    function syncMonths() {
        const chosen = month.value;
        month.replaceChildren(new Option("All months",""));
        [...new Set(entries.map(r => r.date.slice(0,7)))].filter(m => !year.value || m.startsWith(year.value))
            .sort().reverse().forEach(m => month.add(new Option(monthLabel.format(stamp(m + "-01")),m)));
        month.value = [...month.options].some(o => o.value === chosen) ? chosen : "";
    }
    function href(file, compare = false) {
        let cls = [...category.options].find(o => o.value === category.value)?.text;
        const params = new URLSearchParams({file});
        if (compare) params.set("compare", "1");
        if (cls && category.value) params.set("class","class:" + RaceDetails.key(cls));
        return "/raceday.html?" + params;
    }
    function paint() {
        const filtered = filterArchive(entries, {query:search.value,year:year.value,month:month.value,category:category.value,track:track.value});
        const pages = Math.ceil(filtered.length / PAGE_SIZE);
        page = Math.max(0, Math.min(page, pages-1));
        const slice = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
        const previous = select.value;
        const groups = typeof TimeTrials === "undefined" ? new Map() : TimeTrials.groupArchive(entries);
        const shownComparisons = new Set();
        const countByDate = new Map();
        for (const entry of entries) countByDate.set(entry.date, (countByDate.get(entry.date) || 0) + 1);
        select.replaceChildren(new Option(slice.length ? "Choose results…" : "No matching results",""));
        for (const body of [...table.tBodies]) body.remove();
        let date, group, body;
        for (const row of slice) {
            if (date !== row.date) {
                date = row.date;
                group = document.createElement("optgroup"); group.label = dayLabel.format(stamp(date)); select.append(group);
                body = document.createElement("tbody");
                const heading = document.createElement("tr"), label = document.createElement("th");
                label.colSpan = 3; label.scope = "rowgroup"; label.textContent = group.label;
                heading.className = "archive-day"; heading.append(label); body.append(heading); table.append(body);
            }
            group.append(new Option(row.title,row.file));
            const tr = document.createElement("tr");
            const title = document.createElement("td"); title.textContent = row.title;
            if (row.track) {
                const location = document.createElement("small");
                location.className = "archive-track-label";
                location.textContent = row.track;
                title.append(location);
            }
            const classes = document.createElement("td"); classes.textContent = (row.classes || []).join(", ") || "—";
            const cell = document.createElement("td"), open = document.createElement("a");
            open.href = href(row.file); open.textContent = "View"; open.setAttribute("aria-label","View " + row.title + " on " + row.date);
            cell.append(open);
            const id = typeof TimeTrials === "undefined" ? "" : TimeTrials.groupKey(row);
            const compareKey = (groups.get(id)?.length || 0) > 1 ? id : row.date;
            if (countByDate.get(row.date) > 1 && !shownComparisons.has(compareKey)) {
                shownComparisons.add(compareKey);
                const compare = document.createElement("a");
                compare.href = href(row.file, true);
                compare.textContent = "Compare solo runs";
                compare.setAttribute("aria-label", "Compare solo runs for " + row.title + " on " + row.date);
                compare.className = "time-trial-link";
                title.append(document.createElement("br"),compare);
            }
            tr.append(title,classes,cell); body.append(tr);
        }
        if (slice.some(r => r.file === previous)) select.value = previous;
        view.disabled = !select.value;
        byId("race-table-wrap").hidden = !slice.length;
        pager.hidden = pages <= 1;
        byId("archive-prev").disabled = page === 0;
        byId("archive-next").disabled = page + 1 >= pages;
        byId("archive-page").textContent = `Page ${page+1} of ${pages}`;
        status.textContent = !entries.length ? "No race results have been saved yet." : !filtered.length ? "No results match these filters." :
            `Showing ${page*PAGE_SIZE+1}–${page*PAGE_SIZE+slice.length} of ${filtered.length} saved ${filtered.length === 1 ? "entry" : "entries"}.`;
    }
    async function paintRecords() {
        const generation = ++recordGeneration;
        recordResults.replaceChildren();
        if (!recordBoard.open) return;
        const selected = track.selectedOptions[0];
        if (!selected?.value.startsWith("track:")) {
            recordStatus.textContent = "Choose a named track in the race filters. To tag an older upload, open its results and use Edit race details.";
            return;
        }
        const name = selected.textContent;
        const categoryKey = category.value;
        recordStatus.textContent = "Loading lap records…";
        try {
            if (!recordCache.has(name)) {
                recordCache.set(name, fetch("/api/track-records?" + new URLSearchParams({track:name}), {cache:"no-store"})
                    .then(async response => {
                        const result = await response.json();
                        if (!response.ok) throw new Error(result.error || "Couldn’t load lap records.");
                        return result.classes;
                    }).catch(error => { recordCache.delete(name); throw error; }));
            }
            const groups = (await recordCache.get(name)).filter(group => !categoryKey || fold(group.category) === categoryKey);
            if (generation !== recordGeneration) return;
            recordStatus.textContent = groups.length ? name + " • All dates" : "No complete laps are saved for this track and class yet.";
            for (const group of groups) {
                const heading = document.createElement("h3");
                heading.textContent = group.category;
                const list = document.createElement("ul");
                list.className = "track-records-list";
                for (const row of group.standings) {
                    const li = document.createElement("li");
                    const result = document.createElement("strong");
                    const link = document.createElement("a");
                    result.textContent = `#${row.rank} ${row.name} · ${(row.milliseconds / 1000).toFixed(3)} s`;
                    link.href = "/raceday.html?" + new URLSearchParams({file:row.file,heat:row.heat});
                    link.textContent = dayLabel.format(stamp(row.date));
                    link.setAttribute("aria-label", "View " + row.name + "’s lap on " + link.textContent);
                    li.append(result, link);
                    list.append(li);
                }
                recordResults.append(heading, list);
            }
        } catch (error) {
            if (generation === recordGeneration) recordStatus.textContent = error.message;
        }
    }
    async function load() {
        try {
            const response = await fetch("/data/races.json", {cache:"no-store"});
            if (!response.ok) throw new Error(`Race archive is unavailable (HTTP ${response.status}).`);
            const data = await response.json();
            if (!Array.isArray(data)) throw new Error("Couldn’t read the race archive.");
            entries = data.filter(r => typeof r?.date === "string" && Number.isFinite(+stamp(r.date)) && r.file && r.title)
                .sort((a,b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
            [...new Set(entries.map(r => r.date.slice(0,4)))].sort().reverse().forEach(y => year.add(new Option(y,y)));
            for (const c of new Map(RaceDetails.unique(entries.flatMap(r => r.classes || [])).map(c => [fold(c),c])).values()) {
                category.add(new Option(c,fold(c)));
            }
            if (entries.some(row => !row.track)) track.add(new Option("Unassigned", "unassigned"));
            for (const name of new Map(RaceDetails.unique(entries.map(row => row.track)).map(t => [trackKey(t), t])).values()) {
                track.add(new Option(name,"track:" + trackKey(name)));
            }
            syncMonths();
            byId("archive-filters").hidden = !entries.length;
            paint();
        } catch(error) {
            select.replaceChildren(new Option("Race archive unavailable",""));
            status.textContent = error.message;
            view.disabled = true;
        }
    }
    const resetPage = () => { page=0; paint(); };
    year.addEventListener("change", () => { syncMonths(); resetPage(); });
    month.addEventListener("change", resetPage);
    category.addEventListener("change", () => { resetPage(); paintRecords(); });
    track.addEventListener("change", () => {
        resetPage();
        if (track.value.startsWith("track:")) recordBoard.open = true;
        paintRecords();
    });
    recordBoard.addEventListener("toggle", paintRecords);
    search.addEventListener("input", resetPage);
    byId("archive-clear").addEventListener("click", () => { search.value=year.value=category.value=track.value="";syncMonths();month.value="";resetPage();paintRecords(); });
    byId("archive-prev").addEventListener("click", () => {page--;paint();});
    byId("archive-next").addEventListener("click", () => {page++;paint();});
    select.addEventListener("change", () => {view.disabled = !select.value;});
    view.addEventListener("click", () => {if (select.value) location.href = href(select.value);});
    load();
}
