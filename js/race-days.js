"use strict";
const raceDaySelect = document.getElementById("raceDaySelect");
const viewRaceBtn = document.getElementById("viewRaceBtn");
const raceStatus = document.getElementById("raceStatus");
const archiveClass = document.getElementById("archive-class");
let days = [];

function showDays() {
    const prev = raceDaySelect.value;
    const chosen = archiveClass.value;
    const filtered = days.filter(day => !chosen ||
        (day.classes || []).some(c => "class:" + RaceDetails.key(c) === chosen));
    raceDaySelect.replaceChildren();
    if (!filtered.length) raceDaySelect.add(new Option("No race days in this class", ""));
    for (const day of filtered) {
        const listed = (day.classes || []).join(" / ");
        raceDaySelect.add(new Option(`${day.date} · ${day.title}${listed ? " · " + listed : ""}`, day.file));
    }
    if (filtered.some(day => day.file === prev)) raceDaySelect.value = prev;
    viewRaceBtn.disabled = !raceDaySelect.value;
    raceStatus.textContent = `${filtered.length} race ${filtered.length === 1 ? "entry" : "entries"} available.`;
}

async function loadRaceDays() {
    try {
        const response = await fetch("/data/races.json", {cache:"no-store"});
        if (!response.ok) throw new Error(`Race archive is unavailable (HTTP ${response.status}).`);
        days = await response.json();
        if (!Array.isArray(days) || !days.length) throw new Error("No race days found.");
        const classes = RaceDetails.unique(days.flatMap(day => day.classes || []));
        classes.forEach(c => archiveClass.add(new Option(c, "class:" + RaceDetails.key(c))));
        document.getElementById("archive-filter").hidden = classes.length === 0;
        showDays();
    } catch (error) {
        raceDaySelect.replaceChildren(new Option("No race days found", ""));
        raceStatus.textContent = error.message;
        viewRaceBtn.disabled = true;
    }
}
archiveClass.addEventListener("change", showDays);
raceDaySelect.addEventListener("change", () => { viewRaceBtn.disabled = !raceDaySelect.value; });
viewRaceBtn.addEventListener("click", () => {
    if (!raceDaySelect.value) return;
    const params = new URLSearchParams({file:raceDaySelect.value});
    if (archiveClass.value) params.set("class", archiveClass.value);
    location.href = "/raceday.html?" + params.toString();
});
loadRaceDays();
