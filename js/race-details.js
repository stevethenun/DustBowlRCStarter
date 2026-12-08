"use strict";

const RaceDetails = (() => {
    const starter = ["2WD Brushed", "Open"];
    const key = value => String(value || "").trim().toLowerCase();
    const unique = values => [...new Map(values.filter(Boolean).map(value => [key(value), value])).values()]
        .sort((a, b) => a.localeCompare(b));
    async function request(file, body, includeResults = false) {
        const options = body ? {method:"POST", headers:{"Content-Type":"application/json", "X-DustBowl-Details":"1"}, body:JSON.stringify(body)} : {};
        const response = await fetch("/api/race-details?file=" + encodeURIComponent(file) + (includeResults && !body ? "&results=1" : ""), {...options, cache:"no-store"});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn’t open the race details.");
        return result;
    }
    async function removal(file, body) {
        const request = body ? {method:"POST", headers:{"Content-Type":"application/json","X-DustBowl-Delete":"1"}, body:JSON.stringify(body)} : {};
        const response = await fetch("/api/race-delete?file=" + encodeURIComponent(file), {...request, cache:"no-store"});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn’t remove the results.");
        return result;
    }
    async function available() {
        try {
            const r = await fetch("/data/races.json", {cache:"no-store", signal:AbortSignal.timeout(6500)});
            const days = await r.json();
            return starter.concat(Array.isArray(days) ? days.flatMap(day => day.classes || []) : []);
        } catch {
            return starter;
        }
    }
    function control(labelText, hint, length, value = "") {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "text";
        input.maxLength = length;
        input.placeholder = hint;
        input.value = value;
        label.append(input);
        return {label, input};
    }
    function classPicker(classes, value) {
        const wrapper = document.createElement("div");
        const label = document.createElement("label");
        label.textContent = "Class";
        const select = document.createElement("select");
        const options = unique([...classes, value]);
        select.add(new Option("Uncategorized", "none"));
        for (const item of options) select.add(new Option(item, "class:" + item));
        select.add(new Option("New class…", "custom"));
        select.value = value ? "class:" + options.find(item => key(item) === key(value)) : "none";
        label.append(select);
        const add = control("New class name", "e.g. Stadium Truck", 48);
        add.label.hidden = true;
        select.addEventListener("change", () => {
            add.label.hidden = select.value !== "custom";
            if (!add.label.hidden) add.input.focus();
        });
        wrapper.append(label, add.label);
        return {
            wrapper,
            read: () => select.value === "custom" ? add.input.value.trim() :
                select.value === "none" ? "" : select.value.slice(6),
            set: value => {
                const match = [...select.options].find(o => o.value.startsWith("class:") && key(o.value.slice(6)) === key(value));
                if (value && !match) select.add(new Option(value, "class:" + value), select.options.length - 1);
                select.value = value ? (match?.value || "class:" + value) : "none";
                add.label.hidden = true;
            }
        };
    }
    function editor(container, races, details = {}, classes = []) {
        container.replaceChildren();
        classes = unique([...starter, ...classes, ...Object.values(details.heats || {}).map(h => h.category)]);
        const title = control("Race day title", races[0]?.name || "Keep the LapMonitor title", 100, details.title || "");
        container.append(title.label);
        const list = document.createElement("div");
        list.className = "heat-edits";
        const rows = races.map((heat, i) => {
            const original = heat?.name || `Heat ${i + 1}`;
            const current = details.heats?.[i] || {};
            const group = document.createElement("fieldset");
            group.className = "heat-edit";
            const legend = document.createElement("legend");
            legend.textContent = `${i + 1}. ${original}`;
            const name = control("Heat name", original, 100, current.name || "");
            const cls = classPicker(classes, current.category || "");
            group.append(legend, name.label, cls.wrapper);
            list.append(group);
            return {name, cls};
        });
        if (rows.length > 1) {
            const batch = document.createElement("div");
            batch.className = "batch-class";
            const cls = classPicker(classes, "");
            cls.wrapper.querySelector("label").firstChild.textContent = "Class for all heats";
            const button = document.createElement("button");
            button.type = "button";
            button.className = "button outline";
            button.textContent = "Apply to all heats";
            const notice = document.createElement("small");
            notice.setAttribute("role", "status");
            button.addEventListener("click", () => {
                const value = cls.read();
                if (!value && cls.wrapper.querySelector("select").value === "custom") {
                    notice.textContent = "Enter a class name first.";
                    return;
                }
                rows.forEach(row => row.cls.set(value));
                notice.textContent = `Applied ${value || "Uncategorized"} to ${rows.length} heats. Review before saving.`;
            });
            batch.append(cls.wrapper, button, notice);
            container.append(batch);
        }
        container.append(list);
        return () => {
            const result = {title:title.input.value.trim(), heats:{}};
            rows.forEach((row, i) => {
                const entry = {name:row.name.input.value.trim(), category:row.cls.read()};
                if (entry.name || entry.category) result.heats[i] = entry;
            });
            return result;
        };
    }
    return {request, removal, available, editor, unique, key};
})();
