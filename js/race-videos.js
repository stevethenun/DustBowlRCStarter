(() => {
  const byId = id => document.getElementById(id);
  const el = (tag, label, css) => {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    if (css) node.className = css;
    return node;
  };
  const panel = byId("race-videos");
  const heatLabel = byId("race-video-heat");
  const sections = byId("race-video-sections");
  const status = byId("race-video-status");
  const retry = byId("race-video-retry");
  const clips = byId("race-video-clips");
  const picker = byId("race-video-pick");
  const files = byId("race-video-files");
  const ytDisplay = byId("race-youtube-display");
  const ytForm = byId("race-youtube-form");
  const ytInput = byId("race-youtube-url");
  const ytSave = ytForm.querySelector("button");
  const youtubeId = /^[\w-]{11}$/;
  const clipId = /^[a-f0-9]{64}$/;
  let current = null;

  const active = ctx => current === ctx;
  function url(ctx, path, args = {}) {
    const query = {race:ctx.race, heat:ctx.heat, ...args};
    if (ctx.revision) query.revision = ctx.revision;
    return path + "?" + new URLSearchParams(query);
  }
  async function request(ctx, args, options = {}) {
    const response = await fetch(url(ctx, "/api/race-videos", args), options);
    let data;
    try { data = await response.json(); }
    catch { throw new Error("The clubhouse couldn’t read the video response. Try again."); }
    if (!response.ok) throw new Error(data.error || "Couldn’t update the race videos.");
    return data;
  }
  function action(ctx, action, id, body, type) {
    const headers = {"X-DustBowl-Video":"1"};
    if (type) headers["Content-Type"] = type;
    return request(ctx, id ? {action,id} : {action}, {method:"POST", headers, body});
  }
  function button(title, fn) {
    const b = el("button", title, "button outline");
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  function toggleBusy(ctx, busy) {
    ctx.busy = busy;
    if (!active(ctx)) return;
    files.disabled = busy;
    picker.setAttribute("aria-disabled", String(busy));
    ytSave.disabled = ytInput.disabled = busy;
    sections.querySelectorAll("[data-video-remove]").forEach(b => b.disabled = busy);
  }
  async function mutate(ctx, busyText, change) {
    if (ctx.busy || !active(ctx)) return;
    toggleBusy(ctx, true);
    status.textContent = busyText;
    try {
      const note = await change();
      if (active(ctx)) await refresh(ctx, note);
    } catch (error) {
      if (active(ctx)) status.textContent = error.message;
    } finally { toggleBusy(ctx, false); }
  }
  function removeButton(ctx, title, prompt, verb, id, note) {
    const b = button(title, () => {
      if (!active(ctx) || ctx.busy || !confirm(prompt)) return;
      mutate(ctx, "Removing…", async () => { await action(ctx, verb, id); return note; });
    });
    b.dataset.videoRemove = "";
    b.disabled = !!ctx.busy;
    return b;
  }
  function renderYouTube(ctx, id, editable) {
    ytDisplay.replaceChildren();
    ytForm.hidden = !editable || !!id;
    if (!id) {
      if (!editable) ytDisplay.append(el("p", "No YouTube replay yet."));
      return;
    }
    ytInput.value = "";
    const frameBox = el("div", null, "race-video-player");
    const play = button("▶ Play YouTube replay", () => {
      const player = el("iframe");
      player.title = "YouTube replay for " + ctx.title;
      player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      player.allowFullscreen = true;
      player.referrerPolicy = "strict-origin-when-cross-origin";
      player.src = "https://www.youtube-nocookie.com/embed/" + id +
        "?autoplay=1&playsinline=1&origin=" + encodeURIComponent(location.origin);
      play.replaceWith(player);
      player.focus();
    });
    frameBox.append(play);
    const actions = el("div", null, "race-video-actions");
    const link = el("a", "Open on YouTube");
    link.href = "https://www.youtube.com/watch?v=" + id;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    actions.append(link);
    if (editable) actions.append(removeButton(ctx, "Remove replay",
      "Remove this replay from the race? The original YouTube video won’t be deleted.",
      "remove-youtube", id, "YouTube replay removed. You can add another."));
    ytDisplay.append(frameBox, actions);
  }
  function renderClips(ctx, ids, editable) {
    clips.replaceChildren();
    if (!ids.length) clips.append(el("p", "No trackside clips yet."));
    ids.forEach((id, i) => {
      const tile = el("article", null, "race-video-tile");
      const clip = el("video");
      clip.controls = true;
      clip.playsInline = true;
      clip.preload = "none";
      clip.src = url(ctx, "/api/race-video", {id});
      clip.setAttribute("aria-label", "Trackside clip " + (i + 1));
      const actions = el("div", null, "race-video-actions");
      actions.append(el("span", "Clip " + (i + 1)));
      if (editable) {
        const remove = removeButton(ctx, "Remove", "Remove this trackside clip from the race?", "remove", id, "Clip removed.");
        remove.setAttribute("aria-label", "Remove trackside clip " + (i + 1));
        actions.append(remove);
      }
      tile.append(clip, actions);
      clips.append(tile);
    });
  }
  async function refresh(ctx, note) {
    if (!active(ctx)) return;
    retry.hidden = true;
    try {
      const data = await request(ctx);
      if (!active(ctx)) return;
      ctx.ids = Array.isArray(data.clips) ? data.clips.filter(id => clipId.test(id)) : [];
      ctx.youtube = typeof data.youtube === "string" && youtubeId.test(data.youtube) ? data.youtube : null;
      ctx.limit = data.limit || 3;
      ctx.maxBytes = data.maxBytes || 33554432;
      const editable = ctx.canManage && data.canManage !== false;
      renderYouTube(ctx, ctx.youtube, editable);
      renderClips(ctx, ctx.ids, editable);
      picker.hidden = !editable || ctx.ids.length >= ctx.limit;
      sections.hidden = false;
      status.textContent = [note, ctx.ids.length + " of " + ctx.limit + " trackside clips"].filter(Boolean).join(" ");
    } catch(error) {
      if (!active(ctx)) return;
      sections.hidden = true;
      retry.hidden = false;
      status.textContent = error.message;
    }
  }
  ytForm.addEventListener("submit", event => {
    event.preventDefault();
    const ctx = current;
    if (!ctx || ctx.youtube || ytForm.hidden) return;
    const value = ytInput.value.trim();
    mutate(ctx, "Saving the YouTube replay…", async () => {
      try {
        await action(ctx, "youtube", null, JSON.stringify({url:value}), "application/json");
      } catch(error) {
        await refresh(ctx);
        throw error;
      }
      if (active(ctx)) ytInput.value = "";
      return "YouTube replay saved.";
    });
  });
  files.addEventListener("change", () => {
    const ctx = current;
    const selection = Array.from(files.files);
    files.value = "";
    if (!ctx || !selection.length || picker.hidden) return;
    mutate(ctx, "Preparing clips…", async () => {
      let added = 0;
      const errors = [];
      const available = ctx.limit - ctx.ids.length;
      for (const [i, file] of selection.slice(0, available).entries()) {
        if (!active(ctx)) break;
        const type = /\.mov$/i.test(file.name) ? "video/quicktime" :
          (/\.mp4$/i.test(file.name) ? "video/mp4" : file.type);
        if (!["video/mp4", "video/quicktime"].includes(type) || !file.size || file.size > ctx.maxBytes) {
          errors.push(file.name + ": Choose an MP4 or MOV under 32 MB.");
          continue;
        }
        status.textContent = "Uploading and processing clip " + (i + 1) + "… Keep this page open.";
        try {
          const result = await action(ctx, "upload", null, file, type);
          if (!result.duplicate) added++;
        } catch (error) { errors.push(file.name + ": " + error.message); }
      }
      return [added + (added === 1 ? " clip added." : " clips added."),
        selection.length > available ? "No space for the remaining clips." : "", ...errors].filter(Boolean).join(" ");
    });
  });
  retry.addEventListener("click", () => {
    if (!current) return;
    status.textContent = "Loading videos…";
    refresh(current);
  });
  document.addEventListener("dustbowl:heat", ({detail}) => {
    if (!detail) { current = null; panel.hidden = true; return; }
    if (current && current.race === detail.race && current.heat === detail.heat && current.revision === detail.revision
        && current.canManage === detail.canManage) return;
    current = {...detail};
    panel.hidden = false;
    sections.hidden = true;
    retry.hidden = true;
    ytInput.value = "";
    ytDisplay.replaceChildren();
    clips.replaceChildren();
    heatLabel.textContent = "Selected race: " + detail.title;
    status.textContent = "Loading videos…";
    toggleBusy(current, false);
    refresh(current);
  });
})();
