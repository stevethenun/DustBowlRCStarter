"use strict";

(() => {
    const $ = id => document.getElementById(id);
    const form = $("schedule-form");
    const editor = $("schedule-editor");
    const save = $("schedule-save");
    const reload = $("schedule-reload");
    const reset = $("schedule-reset");
    const editorStatus = $("schedule-status");
    const CENTRAL = "America/Chicago";
    const UTC = "UTC";
    const formatter = options => new Intl.DateTimeFormat("en-US", options);
    const fullDate = formatter({timeZone:UTC, weekday:"long", month:"long", day:"numeric", year:"numeric"});
    const monthName = formatter({timeZone:UTC, month:"long", year:"numeric"});
    const compactDate = formatter({timeZone:UTC, weekday:"short", month:"short", day:"numeric"});
    const clock = formatter({timeZone:UTC, hour:"numeric", minute:"2-digit"});
    const todayParts = Object.fromEntries(formatter({timeZone:CENTRAL,year:"numeric",month:"2-digit",day:"2-digit"})
        .formatToParts(new Date()).filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));
    const today = [todayParts.year,todayParts.month,todayParts.day].join("-");
    const dateInUTC = day => new Date(day + "T00:00:00Z");
    const dayKey = date => date.toISOString().slice(0,10);
    const validDay = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(dateInUTC(d).getTime()) && dayKey(dateInUTC(d)) === d;
    const query = new URLSearchParams(location.search);
    let day = validDay(query.get("day")) ? query.get("day") : today;
    let month = day.slice(0,7) + "-01";
    let results = new Map(), scheduled = new Map(), events = [];
    let revision, editId="", saving=false;
    const errors = new Set();
    const sortedEvents = entries => [...entries].sort((a,b) =>
        a.date.localeCompare(b.date) || (a.time || "99:99").localeCompare(b.time || "99:99") || a.title.localeCompare(b.title));
    const statusLabel = value => ({scheduled:"Scheduled", rainout:"Rained out", cancelled:"Canceled"})[value] || "Scheduled";
    const append = (parent, tag, value, cls) => {
        const child = document.createElement(tag);
        if (value) child.textContent = value;
        if (cls) child.className = cls;
        parent.append(child);
        return child;
    };
    const combineLabel = e => [e.time ? clock.format(new Date(e.date + "T" + e.time + ":00Z")) + " CT" : "Time TBD", e.location]
        .filter(Boolean).join(" · ");
    const children = (map, key) => map.get(key) || [];
    const group = (records, valid) => {
        const map = new Map();
        for (const r of records) {
            if (!r || !validDay(r.date) || !valid(r)) continue;
            if (!map.has(r.date)) map.set(r.date, []);
            map.get(r.date).push(r);
        }
        return map;
    };

    function eventLink(event) {
        const url = new URL("https://calendar.google.com/calendar/render");
        url.search = new URLSearchParams({action:"TEMPLATE", text:event.title, ctz:CENTRAL}).toString();
        if (event.location) url.searchParams.set("location",event.location);
        if (event.note) url.searchParams.set("details",event.note);
        const compact = value => value.replaceAll("-","").replaceAll(":","");
        if (event.time) {
            const start = event.date + "T" + event.time + ":00";
            const end = new Date(Date.parse(start+"Z") + 2*60*60*1000).toISOString().slice(0,19);
            url.searchParams.set("dates", compact(start) + "/" + compact(end));
        } else {
            const following = new Date(dateInUTC(event.date).getTime()+86400000);
            url.searchParams.set("dates", compact(event.date) + "/" + compact(dayKey(following)));
        }
        return url.href;
    }

    function showNext() {
        const host = $("next-race");
        host.replaceChildren();
        const centralTime=formatter({timeZone:CENTRAL,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());
        const next = events.find(e=>e.status==="scheduled" &&
            (e.date>today || (e.date===today && (!e.time || e.time>=centralTime))));
        if (!next) {
            append(host,"p",errors.has("schedule") ?
                "The schedule couldn’t load. Try refreshing." :
                revision === undefined ? "Checking the schedule…" : "Nothing is on the grid yet.");
            return;
        }
        append(host,"p",compactDate.format(dateInUTC(next.date)),"next-date");
        const a = append(host,"a",next.title,"next-name");
        a.href = "/calendar.html?day="+encodeURIComponent(next.date);
        a.addEventListener("click",e=>{e.preventDefault();choose(next.date);$("agenda-heading").scrollIntoView({block:"start"});});
        append(host,"p",combineLabel(next));
        if (next.classes?.length) append(host,"p",next.classes.join(" · "));
    }

    function showAgenda() {
        const dated = dateInUTC(day);
        $("agenda-heading").textContent=fullDate.format(dated);
        const host=$("day-agenda");
        host.replaceChildren();
        for (const event of children(scheduled,day)) {
            const card=append(host,"article",null,"agenda-entry");
            append(card,"p",statusLabel(event.status),"agenda-kind "+(event.status==="scheduled" ? "scheduled" : "changed"));
            append(card,"h3",event.title);
            append(card,"p",combineLabel(event));
            if (event.classes?.length) append(card,"p",event.classes.join(" · "));
            if (event.note) append(card,"p",event.note,"agenda-note");
            const actions=append(card,"div",null,"agenda-actions");
            const canAdd=event.status==="scheduled" && event.date>=today;
            if (canAdd) {
                const calendar=append(actions,"a","Add to Google Calendar","button outline");
                calendar.href=eventLink(event);
                calendar.target="_blank";
                calendar.rel="noopener noreferrer";
                calendar.title="Open an event draft. Confirm the end time and calendar before saving.";
            }
            const edit=append(actions,"button","Edit event","button outline");
            edit.type="button";
            edit.addEventListener("click",()=>openForm(event));
            if(canAdd)append(card,"p","Google opens a draft. Pick the shared club calendar, confirm the timing, and save. Edits here don’t sync.","google-draft-note");
        }
        for (const entry of children(results,day)) {
            const card=append(host,"article",null,"agenda-entry");
            append(card,"p","Results posted","agenda-kind");
            const heading=append(card,"h3");
            const link=append(heading,"a",entry.title || "Race results");
            link.href="/raceday.html?file="+encodeURIComponent(entry.file);
            if (entry.classes?.length) append(card,"p",entry.classes.join(" · "));
            const actions=append(card,"div",null,"agenda-actions");
            const details=append(actions,"a","Results & photos","button outline");details.href=link.href;
        }
        if (!host.children.length) append(host,"p",errors.size ? "Some race information isn’t available right now." : "No events or results on this date.");
        $("new-event").disabled=revision===undefined;
    }

    function showMonth() {
        const start=dateInUTC(month);
        const numberOfDays=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
        const first=start.getUTCDay();
        const rows=Math.ceil((first+numberOfDays)/7);
        $("calendar-month").textContent=monthName.format(start);
        const body=$("cal-grid");
        body.replaceChildren();
        for (let row=0;row<rows;row++){
            const tr=append(body,"tr");
            for(let column=0;column<7;column++){
                const td=append(tr,"td");
                const value=row*7+column-first+1;
                if(value<1||value>numberOfDays)continue;
                const key=month.slice(0,8)+String(value).padStart(2,"0");
                const onDay=children(scheduled,key);
                const flags=[
                    [onDay.some(e=>e.status==="scheduled"),"upcoming","scheduled"],
                    [results.has(key),"results","results posted"],
                    [onDay.some(e=>e.status!=="scheduled"),"changed","schedule changed"]
                ].filter(([show])=>show);
                const button=append(td,"button");
                button.type="button";
                button.dataset.calDay=key;
                button.tabIndex=day===key ? 0 : -1;
                button.setAttribute("aria-label",[fullDate.format(dateInUTC(key)),...flags.map(x=>x[2])].join(", "));
                button.setAttribute("aria-pressed",String(day===key));
                if(key===today)button.setAttribute("aria-current","date");
                append(button,"span",String(value),"day-number");
                const markers=append(button,"span",null,"cal-markers");markers.setAttribute("aria-hidden","true");
                flags.forEach(f=>append(markers,"span",null,"cal-dot "+f[1]));
                button.addEventListener("click",()=>choose(key,true));
            }
        }
    }

    function choose(value, focus=false) {
        if(!validDay(value))return;
        day=value;
        month=day.slice(0,7)+"-01";
        showMonth();showAgenda();
        if(focus)$("cal-grid").querySelector('[data-cal-day="'+day+'"]')?.focus();
    }

    function moveMonth(delta) {
        const next=dateInUTC(month);
        next.setUTCMonth(next.getUTCMonth()+delta);
        const target=dayKey(next);
        choose(today.startsWith(target.slice(0,7)) ? today : target);
    }
    $("cal-prev").addEventListener("click",()=>moveMonth(-1));
    $("cal-next").addEventListener("click",()=>moveMonth(1));
    $("cal-today").addEventListener("click",()=>choose(today));
    $("cal-grid").addEventListener("keydown",e=>{
        const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
        const key=e.target.dataset.calDay;
        if(!delta||!key)return;
        e.preventDefault();
        choose(dayKey(new Date(dateInUTC(key).getTime()+delta*86400000)),true);
    });

    function renderAll() {
        showNext();showMonth();showAgenda();
        $("cal-status").textContent=[errors.has("results")?"Race results couldn’t load.":null,
            errors.has("schedule")?"Upcoming events couldn’t load.":null].filter(Boolean).join(" ");
    }

    function openForm(existing) {
        if(saving||revision===undefined)return;
        editId=existing?.id||"";
        form.reset();
        for(const key of ["title","date","time","location","status","note"]){
            const val=existing?.[key] || (key==="date" ? (day>=today?day:today) : key==="status" ? "scheduled" : "");
            form.elements.namedItem(key).value=val;
        }
        form.elements.namedItem("classes").value=(existing?.classes||[]).join(", ");
        reset.hidden=!editId;
        editorStatus.textContent="";
        editor.open=true;
        editor.scrollIntoView({block:"nearest"});
        form.elements.namedItem("title").focus();
    }

    $("new-event").addEventListener("click",()=>openForm());
    reset.addEventListener("click",()=>openForm());

    async function loadJSON(path, options) {
        const response=await fetch(path,{cache:"no-store",...options});
        if(response.status===401)throw new Error("Sign in to the clubhouse again.");
        let body;
        try{body=await response.json();}catch{throw new Error("The clubhouse couldn’t load this information.");}
        if(!response.ok){const error=new Error(body.error||"Couldn’t save the schedule.");error.status=response.status;throw error;}
        return body;
    }

    function updateSchedule(data) {
        if(!data || !Array.isArray(data.events) || typeof data.revision!=="string")throw new Error("Unexpected schedule response.");
        revision=data.revision;
        events=sortedEvents(data.events.filter(e=>e && validDay(e.date) && typeof e.id==="string" && typeof e.title==="string"));
        scheduled=group(events,()=>true);
        errors.delete("schedule");
        save.disabled=false;
        reload.hidden=true;
    }

    async function reloadSchedule() {
        try{updateSchedule(await loadJSON("/api/club-schedule"));return true;}
        catch(error){errors.add("schedule");editorStatus.textContent=error.message;save.disabled=true;reload.hidden=false;return false;}
        finally{renderAll();}
    }

    reload.addEventListener("click",async()=>{
        if(saving)return;
        reload.disabled=true;
        const loaded=await reloadSchedule();
        reload.disabled=false;
        if(loaded){
            editorStatus.textContent="Schedule reloaded. Review your event before saving again.";
            // An open edit stays in the browser for reference but must be reopened
            // to avoid accidentally undoing another editor’s changes.
            if(editId){const current=events.find(event=>event.id===editId);openForm(current);editorStatus.textContent="Latest version loaded. Reapply any changes you still want.";}
        }
    });

    form.addEventListener("submit",async e=>{
        e.preventDefault();
        if(saving||revision===undefined)return;
        const values=Object.fromEntries(new FormData(form));
        const classes=[...new Map(values.classes.split(",").map(s=>s.trim()).filter(Boolean)
            .map(s=>[s.toLowerCase(),s])).values()];
        if(classes.length>12 || classes.some(c=>c.length>48)){editorStatus.textContent="Enter at most 12 classes, up to 48 characters each.";return;}
        const event={
            ...(editId?{id:editId}:{}), title:values.title.trim(), date:values.date,
            time:values.time, location:values.location.trim(), classes,
            note:values.note.trim(), status:values.status
        };
        if(!event.title||!validDay(event.date)){editorStatus.textContent="Enter an event name and a valid date.";return;}
        saving=true;save.disabled=true;editorStatus.textContent="Saving event…";
        let conflict=false;
        try{
            const data=await loadJSON("/api/club-schedule",{
                method:"POST",headers:{"Content-Type":"application/json","X-DustBowl-Schedule":"1"},
                body:JSON.stringify({revision,event})
            });
            updateSchedule(data);
            editId="";form.reset();reset.hidden=true;
            form.elements.namedItem("date").value=event.date;
            choose(event.date);showNext();
            editorStatus.textContent="Event saved.";
        }catch(error){
            editorStatus.textContent=error.message;
            if(error.status===409){conflict=true;reload.hidden=false;}
        }finally{saving=false;save.disabled=conflict;}
    });

    form.elements.namedItem("date").value=day>=today?day:today;
    renderAll();
    reloadSchedule();
    loadJSON("/data/races.json").then(data=>{
        if(!Array.isArray(data))throw new Error();
        results=group(data,r=>typeof r.file==="string" && /^[A-Za-z0-9_-]+\.json$/.test(r.file));
    }).catch(()=>errors.add("results")).finally(renderAll);
})();
