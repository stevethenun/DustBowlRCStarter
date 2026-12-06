"use strict";

(() => {
    const details = document.getElementById("control-archive");
    const player = document.getElementById("control-archive-player");
    const status = document.getElementById("control-archive-status");
    const form = document.getElementById("control-form");
    const files = new Map([
        ["can-do-it","/audio/archive-schwarzenegger-we-can-do-it.mp3"],
        ["stop-whining","/audio/archive-schwarzenegger-stop-whining.mp3"]
    ]);
    let serial = 0;
    function stop() {
        serial++;
        player.pause();
        status.textContent = "";
    }
    details.addEventListener("click",async event=>{
        const button = event.target.closest("button[data-archive-clip]");
        const file = files.get(button?.dataset.archiveClip);
        if (!file) return;
        stop();
        window.dispatchEvent(new Event("dustbowl:archive-preview"));
        const play = serial;
        player.src = file;
        try {
            await player.play();
            if (play === serial && !player.ended) status.textContent = "Playing: " + button.textContent;
        } catch {
            if (play === serial) status.textContent = "Couldn’t play this archive clip.";
        }
    });
    player.addEventListener("ended",()=>{ status.textContent = ""; });
    details.addEventListener("toggle",()=>{ if (!details.open) stop(); });
    document.getElementById("control-test-sound").addEventListener("click",stop,true);
    document.getElementById("control-sample-banter")?.addEventListener("click",stop,true);
    form.addEventListener("submit",stop,true);
    window.addEventListener("pagehide",stop);
})();
