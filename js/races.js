// =====================================================
// Dust Bowl RC - Race Day Results
// Works with LapMonitor JSON files
// Example:
// raceday.html?file=2026-07-04.json
// JSON should be in:
// data/results/2026-07-04.json
// =====================================================

const DEFAULT_RACE_FILE = "2026-07-04.json";

let raceDayData = null, labelState = {details:{}}, readRaceEditor, knownLabels = {};
const categoryFilter = document.getElementById("categoryFilter");
const editorPanel = document.getElementById("race-details-panel");
const detailStatus = document.getElementById("race-details-status");
const saveDetails = document.getElementById("save-race-details");
const reloadDetails = document.getElementById("reload-race-details");

const classSelect = document.getElementById("classSelect");

const raceName = document.getElementById("raceName");
const raceDescription = document.getElementById("raceDescription");
const raceDayDate = document.getElementById("raceDayDate");

const firstPlace = document.getElementById("firstPlace");
const secondPlace = document.getElementById("secondPlace");
const thirdPlace = document.getElementById("thirdPlace");

const winner = document.getElementById("winner");
const driverCount = document.getElementById("driverCount");
const fastLap = document.getElementById("fastLap");
const fastDriver = document.getElementById("fastDriver");
const raceLength = document.getElementById("raceLength");

const leaderboardBody = document.querySelector("#heatTable tbody");
const lapTimes = document.getElementById("lapTimes");

const removePanel = document.getElementById("race-delete-panel");
const deleteRace = document.getElementById("delete-selected-race");
const deleteDay = document.getElementById("delete-race-day");
const removalStatus = document.getElementById("race-delete-status");
const removalDialog = document.getElementById("race-delete-dialog");
let removing = false;
let working = false;
let pendingRemoval = null;

async function loadRaceDay() {
    const fileName = getRaceFileName();
    try {
        if (!/^[A-Za-z0-9_-]+\.json$/.test(fileName)) throw new Error("Invalid race file.");
        const requestedClass = new URLSearchParams(location.search).get("class") || "";
        // Read labels and results together so an index never points at a different race.
        const result = await RaceDetails.request(fileName, null, true);
        raceDayData = result.raceData;
        if (!raceDayData?.races?.length) throw new Error("This day has no saved results.");
        labelState = {details:result.details, revision:result.revision};
        editorPanel.hidden = !result.canManage;
        removePanel.hidden = !result.canManage;
        const heatParam = new URLSearchParams(location.search).get("heat");
        const requestedHeat = /^\d{1,3}$/.test(heatParam || "") ? Number(heatParam) : Number(classSelect.value);
        refreshHeats(requestedClass, requestedHeat);
        updateEditor();
        detailStatus.textContent = "";
        if (new URLSearchParams(location.search).get("compare") === "1") {
            showTimeTrials(fileName, result, requestedClass);
        }
        knownLabels = await RaceDetails.available();
        if (!working && !removing && !editorPanel.open) updateEditor();
    } catch (error) {
        raceDayData = null;
        editorPanel.hidden = true;
        removePanel.hidden = true;
        raceName.textContent = "Results unavailable";
        raceDescription.textContent = error.message + " Choose another date from the race archive.";
        document.dispatchEvent(new CustomEvent("dustbowl:heat", {detail:null}));
    }
}

async function showTimeTrials(file, initial, selectedClass) {
    const panel = document.getElementById("time-trials");
    const status = document.getElementById("time-trials-status");
    const board = document.getElementById("time-trials-board");
    panel.hidden = false;
    status.textContent = "Comparing saved solo runs…";
    try {
        const response = await fetch("/data/races.json", {cache:"no-store"});
        if (!response.ok) throw new Error("The race archive couldn’t be loaded.");
        const archive = await response.json();
        const query = new URLSearchParams(location.search);
        const selection = TimeTrials.selectUploads(archive, file, query.getAll("with"));
        if (!selection) throw new Error("This result is no longer in the archive.");
        const {onDate, selected:chosen} = selection;
        const picker = document.getElementById("time-trials-picker");
        const form = document.getElementById("time-trials-form");
        const options = document.getElementById("time-trials-options");
        options.replaceChildren();
        const selected = new Set(chosen.map(row => row.file));
        for (const entry of onDate) {
            const label = document.createElement("label");
            const box = document.createElement("input");
            box.type = "checkbox"; box.name = "with"; box.value = entry.file; box.checked = selected.has(entry.file);
            const text = [...(entry.heatNames || []), ...(entry.classes || [])].filter(Boolean);
            label.append(box, document.createTextNode(entry.title + (text.length ? " · " + text.join(" · ") : "")));
            options.append(label);
        }
        form.onsubmit = event => {
            event.preventDefault();
            const picked = new FormData(form).getAll("with");
            if (picked.length < 2 || picked.length > 32) {
                status.textContent = "Choose between 2 and 32 uploads.";
                return;
            }
            const params = new URLSearchParams({file:picked[0], compare:"1"});
            if (selectedClass) params.set("class", selectedClass);
            picked.forEach(name => params.append("with", name));
            location.href = "/raceday.html?" + params;
        };
        if (chosen.length < 2 || chosen.length > 32) {
            picker.open = true;
            status.textContent = chosen.length < 2 ? "Pick the runs you want to score together." : "Choose up to 32 uploads to compare.";
            return;
        }
        const sources = selected.has(file) ? [{file, ...initial}] : [];
        const others = chosen.filter(row => row.file !== file);
        for (let start = 0; start < others.length; start += 4) {
            sources.push(...await Promise.all(others.slice(start,start+4).map(async row => ({
                file:row.file, ...await RaceDetails.request(row.file, null, true)
            }))));
        }
        const groups = TimeTrials.rank(sources, selectedClass).filter(g => g.files > 1);
        board.replaceChildren();
        if (!groups.length) {
            status.textContent = "No matching solo runs with recorded laps in the same class across these uploads.";
            return;
        }
        status.textContent = `Compared ${sources.length} saved uploads. Select a driver to open their fastest run.`;
        for (const group of groups) {
            const top = group.standings.filter(row => row.rank === 1);
            const heading = document.createElement("h3");
            heading.textContent = group.label;
            const summary = document.createElement("p");
            summary.textContent = group.standings.length < 2 ? "Only one driver recorded a time." :
                (top.length > 1 ? "Tied for first: " : "Winner: ") + top.map(row => row.name).join(", ") + " · " + (top[0].best / 1000).toFixed(3) + " s";
            const wrap = document.createElement("div");
            wrap.className = "table-scroll";
            const table = document.createElement("table");
            table.setAttribute("aria-label", group.label + " time trials");
            const head = table.createTHead().insertRow();
            ["Pos","Driver","Best lap","Runs"].forEach(value => {
                const th = document.createElement("th"); th.scope = "col"; th.textContent = value; head.append(th);
            });
            const body = table.createTBody();
            for (const result of group.standings) {
                const row = body.insertRow();
                row.insertCell().textContent = String(result.rank);
                const link = document.createElement("a");
                link.textContent = result.name;
                link.href = "/raceday.html?" + new URLSearchParams({file:result.file, heat:String(result.heatIndex)});
                row.insertCell().append(link);
                row.insertCell().textContent = formatTime(result.best);
                row.insertCell().textContent = String(result.attempts);
            }
            wrap.append(table); board.append(heading,summary,wrap);
        }
    } catch {
        board.replaceChildren();
        status.textContent = "Couldn’t compare every saved upload. Reload this page to try again.";
    }
}

function blockDeletion() {
    deleteRace.disabled = removing || working || classSelect.value === "";
    deleteDay.disabled = removing || working;
}

async function confirmRemoval(scope) {
    if (removing || working || !raceDayData) return;
    const index = Number(classSelect.value);
    if (scope === "race" && (classSelect.value === "" || !raceDayData.races[index])) return;
    removing = true;
    blockDeletion();
    removalStatus.textContent = scope === "day" ? "Checking saved results for this date…" : "";
    try {
        const plan = scope === "day" ? await RaceDetails.removal(getRaceFileName()) : null;
        const name = scope === "day" ? plan.date : heatTitle(index);
        document.getElementById("race-delete-title").textContent = scope === "day" ? "Delete whole day?" : "Delete this race?";
        document.getElementById("race-delete-description").textContent = scope === "day" ?
            `Remove all results from ${plan.entries} saved ${plan.entries === 1 ? "entry" : "entries"} grouped under ${name}. Photos and scheduled events will stay.` :
            `Remove “${name}” from the archive. Other races on this date will stay.`;
        document.getElementById("race-delete-confirm").textContent = scope === "day" ? "Delete whole day" : "Delete race";
        pendingRemoval = scope === "day" ? {scope, revision:plan.revision, date:plan.date} : {scope, index, revision:labelState.revision};
        removalStatus.textContent = "";
        removalDialog.returnValue = "cancel";
        removalDialog.showModal();
    } catch(error) {
        pendingRemoval = null;
        removing = false;
        blockDeletion();
        removalStatus.textContent = error.message;
    }
}
deleteRace.addEventListener("click", () => confirmRemoval("race"));
deleteDay.addEventListener("click", () => confirmRemoval("day"));
removalDialog.addEventListener("close", async () => {
    const pending = pendingRemoval;
    pendingRemoval = null;
    if (!pending || removalDialog.returnValue !== "delete") {
        removing = false; blockDeletion(); return;
    }
    removalStatus.textContent = "Removing results…";
    try {
        const result = await RaceDetails.removal(getRaceFileName(), pending);
        if (result.entryDeleted) {
            location.href = "/?removed=" + (pending.scope === "day" ? "day" : "race") + "#race-picker";
            return;
        }
        await loadRaceDay();
        removalStatus.textContent = raceDayData ? "Race removed. Other results are unchanged." : "Race removed. Return to the archive to reopen the results.";
    } catch(error) {
        removalStatus.textContent = error.message;
    } finally {
        removing = false;
        blockDeletion();
    }
});

function getRaceFileName() {
    const params = new URLSearchParams(window.location.search);
    return params.get("file") || DEFAULT_RACE_FILE;
}

function categoryAt(index) {
    return labelState.details.heats?.[index]?.category || "";
}

function heatTitle(index) {
    return labelState.details.heats?.[index]?.name || raceDayData.races[index].name || `Heat ${index + 1}`;
}

function refreshHeats(requestedClass = categoryFilter.value, selected = Number(classSelect.value)) {
    const byClass = new Map();
    raceDayData.races.forEach((_, i) => {
        const category = categoryAt(i);
        const id = category ? "class:" + RaceDetails.key(category) : "none";
        if (!byClass.has(id)) byClass.set(id, {label:category || "Uncategorized", heats:[]});
        byClass.get(id).heats.push(i);
    });
    const groups = [...byClass].sort(([a,x],[b,y]) => a === "none" ? 1 : b === "none" ? -1 : x.label.localeCompare(y.label));
    categoryFilter.replaceChildren(new Option("All classes", ""));
    groups.forEach(([id, group]) => categoryFilter.add(new Option(group.label, id)));
    categoryFilter.value = byClass.has(requestedClass) ? requestedClass : "";
    const active = categoryFilter.value;
    classSelect.replaceChildren();
    for (const [id, group] of groups) {
        if (active && id !== active) continue;
        const options = group.heats.map(i => new Option(heatTitle(i), String(i)));
        if (!active && groups.length > 1) {
            const optgroup = document.createElement("optgroup");
            optgroup.label=group.label;optgroup.append(...options);classSelect.append(optgroup);
        } else classSelect.append(...options);
    }
    if ([...classSelect.options].some(o => o.value === String(selected))) classSelect.value = String(selected);
    if (classSelect.value !== "") renderRace(Number(classSelect.value));
    blockDeletion();
}

function updateEditor() {
    readRaceEditor = RaceDetails.editor(document.getElementById("race-details-editor"), raceDayData.races, labelState.details, knownLabels);
    saveDetails.disabled = false;
}

categoryFilter.addEventListener("change", () => raceDayData && refreshHeats());
classSelect.addEventListener("change", () => {
    if (raceDayData && classSelect.value !== "") renderRace(Number(classSelect.value));
});

saveDetails.addEventListener("click", async () => {
    if (!readRaceEditor || working || removing) return;
    let update;
    try { update = readRaceEditor(); }
    catch (error) { detailStatus.textContent = error.message; return; }
    working = true; blockDeletion();
    saveDetails.disabled = true;reloadDetails.disabled = true;
    detailStatus.textContent = "Saving race details…";
    try {
        labelState = await RaceDetails.request(getRaceFileName(), {...update, revision:labelState.revision});
        refreshHeats();updateEditor();
        detailStatus.textContent = "Race details saved.";
    } catch (error) {
        detailStatus.textContent = error.message;
    } finally {
        working = false; blockDeletion();
        saveDetails.disabled = false;reloadDetails.disabled = false;
    }
});

reloadDetails.addEventListener("click", async () => {
    if (working || removing) return;
    working = true; blockDeletion();
    reloadDetails.disabled = true;saveDetails.disabled = true;
    detailStatus.textContent = "Reloading saved details…";
    try {
        const result = await RaceDetails.request(getRaceFileName(), null, true);
        raceDayData = result.raceData;
        labelState = {details:result.details, revision:result.revision};
        refreshHeats();updateEditor();
        detailStatus.textContent = "Loaded the latest saved details.";
    } catch(error){
        detailStatus.textContent = error.message;
    } finally {
        working = false; blockDeletion();
        reloadDetails.disabled = false;saveDetails.disabled = !readRaceEditor;
    }
});

function renderRace(index) {
    const race = raceDayData.races[index];
    const standings = buildStandings(race);

    raceName.innerText = labelState.details.title || heatTitle(index);
    raceDayDate.innerText = formatDate(race.date);

    raceDescription.innerText =
        `${labelState.details.track ? labelState.details.track + " • " : ""}${labelState.details.title ? heatTitle(index) + " • " : ""}${categoryAt(index) ? categoryAt(index) + " • " : ""}${race.duration || "--"} ${race.durationType || "laps"} race • ${standings.length} drivers`;

    raceLength.innerText =
        `${race.duration || "--"} ${race.durationType || ""}`;

    renderPodium(standings);
    renderStats(standings);
    renderLeaderboard(standings);
    renderLapTimes(standings);
    document.dispatchEvent(new CustomEvent("dustbowl:heat", {detail:{
        race:getRaceFileName(), heat:index, title:heatTitle(index), revision:labelState.revision,
        canManage:!editorPanel.hidden
    }}));
}

function buildStandings(race) {

    const standings = [];

    (race.drivers || []).forEach(driver => {

        const laps = [...driver.laps]
            .sort((a, b) => a.endTimestamp - b.endTimestamp);

        const displayLaps = [];
        const validLapTimes = [];

        for (let i = 0; i < laps.length; i++) {

            const current = laps[i];

            const previousTime =
                i === 0 ? 0 : laps[i - 1].endTimestamp;

            const lapTime =
                current.endTimestamp - previousTime;

            displayLaps.push({
                lapNumber: i + 1,
                endTimestamp: current.endTimestamp,
                lapTime: lapTime,
                kind: current.kind
            });

            // Ignore the launch lap
            if (i > 0) {
                validLapTimes.push(lapTime);
            }

        }

        const bestLap =
            validLapTimes.length
                ? Math.min(...validLapTimes)
                : null;

        const averageLap =
            validLapTimes.length
                ? validLapTimes.reduce((a, b) => a + b, 0) / validLapTimes.length
                : null;

        standings.push({

            name: cleanName(driver.name),

            transponderId: driver.transponderId,

            lapCount: validLapTimes.length,

            totalTime:
                laps.length
                    ? laps[laps.length - 1].endTimestamp
                    : 0,

            bestLap: bestLap,

            averageLap: averageLap,

            laps: displayLaps

        });

    });

    standings.sort((a, b) => {

        if (b.lapCount !== a.lapCount)
            return b.lapCount - a.lapCount;

        return a.totalTime - b.totalTime;

    });

    return standings;

}

function renderPodium(standings) {
    firstPlace.innerText = standings[0]?.name || "--";
    secondPlace.innerText = standings[1]?.name || "--";
    thirdPlace.innerText = standings[2]?.name || "--";
}

function renderStats(standings) {
    winner.innerText = standings[0]?.name || "--";
    driverCount.innerText = standings.length;

    const fastest = findFastestLap(standings);

    if (fastest) {
        fastLap.innerText = formatTime(fastest.lapTime);
        fastDriver.innerText = fastest.driverName;
    }
    else {
        fastLap.innerText = "--";
        fastDriver.innerText = "--";
    }
}

function renderLeaderboard(standings) {
    leaderboardBody.innerHTML = "";

    standings.forEach((driver, index) => {
        const row = document.createElement("tr");

        row.innerHTML = `
            <td>${getPositionText(index + 1)}</td>
            <td><button type="button" class="driver-select">${escapeHtml(driver.name)}</button></td>
            <td>${driver.lapCount}</td>
            <td>${formatTime(driver.bestLap)}</td>
            <td>${formatTime(driver.averageLap)}</td>
            <td>${formatTime(driver.totalTime)}</td>
        `;

        row.addEventListener("click", () => {
            renderSingleDriverLapTimes(driver);
            leaderboardBody.querySelectorAll(".driver-select[aria-current]").forEach(button => button.removeAttribute("aria-current"));
            row.querySelector(".driver-select").setAttribute("aria-current", "true");
        });
        if (index === 0) row.querySelector(".driver-select").setAttribute("aria-current", "true");

        leaderboardBody.appendChild(row);
    });
}

function renderLapTimes(standings) {

    if (!standings.length) {
        lapTimes.innerHTML = "No lap data found.";
        return;
    }

    renderSingleDriverLapTimes(standings[0]);

}

function renderSingleDriverLapTimes(driver) {

    const lapRows = driver.laps
        .filter(lap => lap.lapNumber > 1)
        .map(lap => {

            const isBestLap = lap.lapTime === driver.bestLap;

            return `
                <tr class="${isBestLap ? "best-lap-row" : ""}">
                    <td>${lap.lapNumber - 1}</td>
                    <td>${formatTime(lap.lapTime)}</td>
                    <td>${formatTime(lap.endTimestamp)}</td>
                    <td>${escapeHtml(lap.kind || "")}</td>
                </tr>
            `;
        })
        .join("");

    lapTimes.innerHTML = `
        <h3>${escapeHtml(driver.name)} Lap Times</h3>

        <table class="lapTable">
            <thead>
                <tr>
                    <th>Lap</th>
                    <th>Lap Time</th>
                    <th>Total Time</th>
                    <th>Type</th>
                </tr>
            </thead>
            <tbody>
                ${lapRows}
            </tbody>
        </table>
    `;

}

    function findFastestLap(standings) {
        let fastest = null;

        standings.forEach(driver => {
            driver.laps.forEach(lap => {

                if (lap.lapNumber === 1) {
                    return;
                }

                if (lap.lapTime <= 0) {
                    return;
                }

                if (!fastest || lap.lapTime < fastest.lapTime) {
                    fastest = {
                        driverName: driver.name,
                        lapTime: lap.lapTime
                    };
                }

            });
        });

        return fastest;
    }

function formatTime(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) {
        return "--";
    }

    const totalSeconds = ms / 1000;

    if (totalSeconds >= 60) {
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;

        return `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
    }

    return totalSeconds.toFixed(3);
}

function formatDate(dateText) {
    if (!dateText) {
        return "Unknown Date";
    }

    const date = new Date(dateText);

    if (Number.isNaN(date.getTime())) {
        return dateText;
    }

    return date.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric"
    });
}

function cleanName(name) {
    return String(name || "Unknown Driver").trim();
}

function getPositionText(position) {

    switch (position) {

        case 1:
            return "1st";

        case 2:
            return "2nd";

        case 3:
            return "3rd";

        default:
            return position;
    }

}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

loadRaceDay();
