"use strict";

(() => {
    const el = (id) => document.getElementById(id);
    const edit = el("pit-edit"), form = el("pit-form"), save = el("pit-save");
    const status = el("pit-board-status"), formStatus = el("pit-form-status");
    const fields = {now:el("pit-edit-current"), next:el("pit-edit-next"), note:el("pit-edit-note")};
    const display = el("pit-display");
    const result = el("pit-result-name"), resultLink = el("pit-result-link");
    let revision, loading = false, saving = false, dirty = false, boardLoaded = false, raceLoaded = false;
    let lastResultCheck = 0;

    function showBoard(state, replaceDraft) {
        if (!state.board || typeof state.revision !== "string") throw new Error("The board reply was incomplete.");
        const board = state.board;
        revision = state.revision;
        boardLoaded = true;
        el("pit-current").textContent = board.now || "No heat posted";
        el("pit-next").textContent = board.next || "Nothing queued";
        const note = el("pit-note");
        note.textContent = board.note || "";
        note.hidden = !board.note;
        const updated = new Date(board.updated);
        el("pit-updated").textContent = !board.updated || Number.isNaN(+updated)
            ? "No updates posted yet"
            : "Updated " + updated.toLocaleString("en-US", {
                timeZone:"America/Chicago", month:"short", day:"numeric", hour:"numeric", minute:"2-digit", timeZoneName:"short"
            });
        if (replaceDraft) {
            for (const [key, input] of Object.entries(fields)) input.value = board[key] || "";
            dirty = false;
        }
        save.disabled = saving || !boardLoaded;
    }

    async function api(url, options) {
        const response = await fetch(url, {cache:"no-store", ...options});
        if (response.status === 401) throw new Error("Your session expired. Sign in again in a new tab to keep your draft.");
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "Couldn’t reach Pit Board.");
        return value;
    }

    async function loadBoard(explicit = false, initial = false) {
        if (loading || saving || (edit.open && !explicit)) return;
        loading = true;
        try {
            const state = await api("/api/pit-board");
            // Do not overwrite a draft if the editor opened during a background fetch.
            if (!edit.open || explicit || !dirty) showBoard(state, explicit || !dirty);
            status.textContent = "";
            if (explicit && !initial) formStatus.textContent = "Latest board loaded.";
        } catch (error) {
            status.textContent = error.message;
            if (!boardLoaded) {
                el("pit-current").textContent = "Board unavailable";
                el("pit-next").textContent = "Board unavailable";
                el("pit-updated").textContent = "Update time unavailable";
            }
        } finally { loading = false; }
    }

    async function loadLatestResult() {
        if (Date.now() - lastResultCheck < 120_000) return;
        lastResultCheck = Date.now();
        try {
            const rows = await api("/data/races.json");
            const official = rows.filter(row =>
                typeof row.title === "string" &&
                /^[a-zA-Z0-9_-]+\.json$/.test(row.file) && !/^test(?:[\s_-]|$)/i.test(row.title) &&
                !/(?:^|--)test[_-]/i.test(row.file));
            official.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
            const latest = official[0];
            resultLink.hidden = !latest;
            raceLoaded = true;
            if (!latest) { result.textContent = "No race results posted yet."; return; }
            const labels = [latest.title, latest.date, ...(Array.isArray(latest.classes) ? latest.classes : [])].filter(Boolean);
            result.textContent = labels.join(" · ");
            resultLink.href = "/raceday.html?file=" + encodeURIComponent(latest.file);
        } catch {
            // A temporary outage should not wipe out an already displayed result.
            if (!raceLoaded) result.textContent = "Race archive unavailable. Try again shortly.";
        }
    }

    form.addEventListener("input", () => { dirty = true; });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!boardLoaded || saving) return;
        saving = true;
        save.disabled = true;
        el("pit-reload").disabled = true;
        formStatus.textContent = "Posting update…";
        const board = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value]));
        try {
            const state = await api("/api/pit-board", {
                method:"POST", headers:{"Content-Type":"application/json", "X-DustBowl-Pit":"1"},
                body:JSON.stringify({revision, board})
            });
            const unchangedSinceSubmit = Object.entries(fields).every(([key, input]) => input.value === board[key]);
            showBoard(state, unchangedSinceSubmit);
            status.textContent = "";
            formStatus.textContent = unchangedSinceSubmit ? "Board update posted." : "Board update posted. New edits haven’t been saved.";
        } catch (error) { formStatus.textContent = error.message; }
        finally { saving = false; save.disabled = !boardLoaded; el("pit-reload").disabled = false; }
    });
    el("pit-reload").addEventListener("click", () => {
        if (!dirty || window.confirm("Discard your unsaved changes and reload the latest board?")) loadBoard(true);
    });

    display.addEventListener("click", () => {
        const active = document.body.classList.toggle("pit-big");
        display.textContent = active ? "Exit big screen mode" : "Big screen mode";
        display.setAttribute("aria-pressed", active);
    });

    function refresh() {
        if (!document.hidden && !edit.open) {
            loadBoard();
            loadLatestResult();
        }
    }

    // Fetch once even if a browser restores the open editor on reload.
    loadBoard(true, true);
    loadLatestResult();
    document.addEventListener("visibilitychange", refresh);
    setInterval(refresh, 45_000);
})();
