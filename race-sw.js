importScripts("/js/race-inbox.js");
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname !== "/share-race" || event.request.method !== "POST") return;
  event.respondWith(receive(event.request));
});
async function receive(request) {
  const at = suffix => new URL("/upload.html?" + suffix, self.location.origin).href;
  try {
    const form = await request.formData();
    let file = form.get("raceFile");
    if (!(file instanceof Blob) || !file.size) {
      const text = form.get("raceText");
      if (typeof text !== "string" || !text.trim()) return Response.redirect(at("share-failed=1"),303);
      file = new File([text],"lapmonitor-share.json",{type:"application/json"});
    }
    if (file.size > 8*1024*1024) return Response.redirect(at("share-failed=2"),303);
    const id = crypto.randomUUID();
    await raceInbox.prune();
    await raceInbox.save(id,file);
    return Response.redirect(at("shared=" + id),303);
  } catch {
    return Response.redirect(at("share-failed=1"),303);
  }
}