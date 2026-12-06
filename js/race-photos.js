(() => {
  const race = new URLSearchParams(location.search).get("file") || "2026-07-04.json";
  const status = document.getElementById("photo-status");
  const grid = document.getElementById("photo-grid");
  const files = document.getElementById("photo-files");
  const picker = document.getElementById("photo-pick");
  const dialog = document.getElementById("photo-view");
  const full = document.getElementById("photo-full");
  const url = (path, params = {}) => path + "?" + new URLSearchParams({race, ...params});
  async function request(params, options) {
    const response = await fetch(url("/api/race-photos", params), options);
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || "Unable to use the gallery.");
      error.code = data.code;
      throw error;
    }
    return data;
  }
  function render(photos) {
    grid.replaceChildren();
    photos.forEach((id, i) => {
      const src = url("/api/race-photo", {id});
      const tile = document.createElement("div");
      tile.className = "photo-tile";
      const open = document.createElement("button");
      open.className = "photo-open";
      open.type = "button";
      open.setAttribute("aria-label", "Open race-day photo " + (i + 1));
      const image = document.createElement("img");
      image.src = src; image.alt = "Race-day photo " + (i + 1); image.loading = "lazy";
      open.append(image);
      open.addEventListener("click", () => { full.src = src; dialog.showModal(); });
      const actions = document.createElement("div");
      actions.className = "photo-actions";
      const remove = document.createElement("button");
      remove.className = "quiet"; remove.type = "button"; remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove race-day photo " + (i + 1));
      remove.addEventListener("click", async () => {
        if (!confirm("Remove this photo from the gallery? Copies or GitHub history may still exist.")) return;
        remove.disabled = true;
        try {
          await request({action:"remove", id}, {method:"POST", headers:{"X-DustBowl-Photo":"1"}});
          await refresh("Photo removed. ");
        } catch (error) { status.textContent = error.message; remove.disabled = false; }
      });
      actions.append(remove); tile.append(open, actions); grid.append(tile);
    });
  }
  async function refresh(prefix = "") {
    try {
      const {photos, limit} = await request();
      render(photos);
      picker.hidden = false;
      status.textContent = prefix + (photos.length ? photos.length + " of " + limit + " photos" : "No photos yet. Add the first one.");
    } catch(error) {
      picker.hidden = true;
      status.textContent = error.code === "photo_storage_unconfigured"
        ? "Photo uploads will open once GitHub storage is connected." : error.message;
    }
  }
  async function compressed(file) {
    if (file.size > 25 * 1024 * 1024) throw new Error("Choose a photo under 25 MB.");
    const src = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = src;
      try { await image.decode(); }
      catch { throw new Error("This photo could not be opened. Try a JPG, PNG, or WebP."); }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      for (const [long, quality] of [[1600,.82],[1400,.72],[1200,.65],[900,.58]]) {
        const ratio = Math.min(1, long / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
        ctx.fillStyle = "#fff"; ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.type === "image/jpeg" && blob.size <= 400 * 1024) return blob;
      }
      throw new Error("Couldn't compress this image enough. Crop it and try again.");
    } finally { URL.revokeObjectURL(src); }
  }
  dialog.addEventListener("close", () => full.removeAttribute("src"));
  files.addEventListener("change", async () => {
    const selected = Array.from(files.files); if (!selected.length) return;
    files.disabled = true;
    try {
      const batch = selected.slice(0,4); let uploaded = 0; const failures = [];
      for (let i = 0; i < batch.length; i++) {
        status.textContent = "Uploading " + (i+1) + " of " + batch.length + "…";
        try {
          const blob = await compressed(batch[i]);
          const result = await request({}, {method:"POST",headers:{"Content-Type":"image/jpeg","X-DustBowl-Photo":"1"},body:blob});
          if (!result.duplicate) uploaded++;
        } catch (error) { failures.push(batch[i].name + ": " + error.message); }
      }
      await refresh(uploaded + " added. " + (selected.length > 4 ? "Four photos per batch. " : "") + failures.join(" ") + (failures.length ? " " : ""));
    } finally { files.value = ""; files.disabled = false; }
  });
  refresh();
})();
