# Dust Bowl RC: Trackside race console

## Run a practice heat
On an Android phone or tablet, sign in to the club in Chrome (or open the installed Dust Bowl RC shortcut). Open **Live**, then **Race Console**. Use the audio check before the heat and keep the controller open and in the foreground. A device's mute and speaker settings still apply.

Enter the heat name, class, duration and drivers. Use **Manual practice** to tap a driver’s lap button at each completed lap, or **Demo** to generate practice data. The controller runs the starting countdown and finish signal locally, even if its network connection drops after starting. Manual lap timing is only as accurate as the person tapping it.

On an iPhone or any other phone, sign in and open **Live Standings**. It refreshes automatically while open. The iPhone does not need Bluetooth or a separate app. Both devices need internet access for the updates to reach spectators. Audio only runs on the controller.

Only one controller can publish at a time. If its updates stop for about 45 seconds, the viewer shows an interrupted heat. A restarted server can lose a live heat. The live board is temporary and never modifies or publishes official results; continue to upload LapMonitor JSON separately.

## Bluetooth check
Open **Bluetooth check** on the Android controller and use the browser's chooser with your own timer nearby. This checks whether Chrome can find or connect to the device. It does not read laps or change the timer. The BLE lap-message format and behavior have not been verified on this club's hardware, so automatic Bluetooth laps are not available yet. Keep the official app for scored races. The [Windows LapGw practice probe](tools/lapgw/README.md) is a separate way to validate device output.

### Pit Radio

Voice countdown is the default. Dirt Kart 16 plays three short pulses and a
longer GO pulse. The other sound packs are Stock Beeps, Galaxy Lawn Mower,
and Final Boss: The Curb. Pick Track Announcer, Big Rig, Pit Chief, Action Hero, or
Squeaky McThrottle with any pack; choose Off for effects alone with the non-voice packs. If the selected
voice is not ready, Voice countdown uses stock tones rather than missing a cue.

Preview plays the cues without claiming the controller or publishing a heat.
The pack and announcer preferences are local to that browser. The cues stay on
the controlling device and aren't sent to Live standings. All audio is original:
oscillator effects plus the original calls rendered offline with the Apache-2.0
[Kokoro-82M model](https://huggingface.co/hexgrad/Kokoro-82M). The site serves
only the audio files, with no voice API, keys or live service. See
`tools/build-race-voices.py` for reproducible generation.

### Live pit radio

With an announcer enabled, listen for lead changes, one minute remaining
(on longer heats), 30 and 10 seconds, and the checkered flag. Action Hero is
a deep, punchy announcer; Squeaky McThrottle is a high-pitched cartoon voice.
Both are original styles. The console displays the new leader's name;
the voice cue says “New race leader.” A likely final lap is an estimate from
the leader's last three laps, not a guarantee or a change to scoring.

Pit-lane banter is optional and stays on the controlling device. The radio
recognizes new fastest laps, personal bests, movement up and down the timing
order, pace drops, and consistent laps. Any position can be featured. A separate
Chaos Booth voice speaks the position; the console displays the driver's name
and the reason. It uses 36 original lines, with six optional follow-up reactions, and avoids repeats and pile-ons. Race
calls take priority. Select an announcer to hear it, or tap **Sample banter**
to preview without posting a heat. The Chaos Booth was remastered offline with [Resemble AI Chatterbox Nano](https://huggingface.co/ResembleAI/chatterbox-nano)
(MIT, built-in voice conditioning; no impersonation or sampled show audio).
`tools/render-chaos-studio.py` records the takes, including the delivery cues.
The site only loads the resulting sound files, with no paid voice service.

**Archive sound bites** contains manually playable, credited excerpts from a
Creative Commons interview. The soundboard clips do not go to the spectator page and stop if a preview or
race starts. The optional **Real Arnold at GO** setting plays the unmodified
words “We can do it” at green. It does not change the race clock, countdown,
or warnings. If the clip fails to load, the normal go cue still plays.
