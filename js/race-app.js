if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/race-sw.js").catch(error => console.warn("Race share setup:", error.name));
}
let installEvent;
window.addEventListener("beforeinstallprompt", event => {
  const button = document.getElementById("install-race-app");
  if (!button) return;
  event.preventDefault();
  installEvent = event;
  button.hidden = false;
  button.onclick = async () => {
    const prompt = installEvent;
    if (!prompt) return;
    installEvent = null;
    try { await prompt.prompt(); await prompt.userChoice; }
    finally { button.hidden = true; }
  };
});