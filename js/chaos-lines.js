"use strict";

(() => {
    // Keep the JSON bounds intact: the offline renderer reads this exact script
    // so the recorded jokes always match the captions and event IDs.
    const bank = /* BEGIN BANter JSON */ {
        "fastest": [
            "New fastest lap. The stopwatch is calling its lawyer.",
            "New fastest lap. Physics would like a word with you.",
            "Whoa. Who put rocket fuel in the family car?",
            "Fastest lap! The rest of the field can stop looking for excuses.",
            "You just made the timing tower check its batteries.",
            "The clock is fine. Everybody else is the problem."
        ],
        "personal": [
            "New personal best. Who took the parking brake off?",
            "You beat your own time. Your past self is filing a complaint.",
            "Personal best! Turns out that red thing is the throttle.",
            "Look at you making the last lap look like a school zone.",
            "That's your best lap yet. Quick, act like it was on purpose.",
            "You just outran yourself. Science is getting uncomfortable."
        ],
        "up": [
            "You moved up! Somebody update the seating chart.",
            "Up the order. The pit crew is pretending they planned that.",
            "You took a spot. No turn signal, no paperwork.",
            "You're climbing the board like it owes you money.",
            "You gained a place. Look at that, competitive dirt.",
            "Hey, save some of that throttle for the rest of the class."
        ],
        "down": [
            "You lost a spot. That position had a return policy.",
            "Down the order. The comeback montage starts whenever you're ready.",
            "You dropped a place. Please check the lost and found.",
            "That was your spot. Now it's an exciting memory.",
            "You lost a place. Call it a strategic donation.",
            "The leaderboard scooted you down. Scoot it right back."
        ],
        "slow": [
            "That lap took longer. The dirt is charging you rent.",
            "Slower lap. Did the track put in a school crossing?",
            "That lap was a scenic route with sponsorship.",
            "The clock says you took the deluxe tour this time.",
            "That lap got the extended director's cut.",
            "You slowed down. The stopwatch had time to make a sandwich."
        ],
        "steady": [
            "Holding your pace. The chaos department is furious.",
            "Same pace again. Your car is starting to look like it pays taxes.",
            "You're annoyingly consistent. It’s making the rest of us look bad.",
            "Another steady lap. The clock says you did your homework.",
            "That rhythm looks intentional. We won't tell anybody.",
            "Another steady lap. The dirt is impressed but refuses to clap."
        ]
    } /* END BANter JSON */;
    if (typeof module !== "undefined") module.exports = bank;
    else window.DustBowlChaosLines = bank;
})();
