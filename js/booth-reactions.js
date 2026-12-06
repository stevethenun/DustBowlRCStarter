"use strict";
(() => {
    // Pulled into the offline renderer as text, and into Pit Radio as captions.
    const lines = /* BEGIN REACTIONS */ [
        "Oof. Roll that back.",
        "Yeah, that happened.",
        "Put that on the replay.",
        "And now, back to the dirt.",
        "No notes. Absolutely no notes.",
        "The booth rests its case."
    ] /* END REACTIONS */;
    if (typeof module !== "undefined") module.exports = lines;
    else window.DustBowlBoothReactions = lines;
})();
