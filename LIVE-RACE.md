# Dust Bowl RC: Trackside race console

## Run a practice heat
On an Android phone or tablet, sign in to the club in Chrome (or open the installed Dust Bowl RC shortcut). Open **Live**, then **Race Console**. Use the audio check before the heat and keep the controller open and in the foreground. A device's mute and speaker settings still apply.

Enter the heat name, class and drivers. **Manual** means an operator taps the
crossing buttons. **Demo** creates simulated passes. Time heats or race to a
lap count. Expand **Timing setup, pace & ghost** for the countdown, last-lap
grace, minimum lap, track length, speed units, pace targets and setup notes.

- **Race:** everyone's clock starts at GO. Tap only completed laps, not the launch crossing.
- **Qualifying:** the heat starts at GO; each driver starts timing on their first pass.
  Watch the shared time limit, then count the next crossing within the grace period.
- **Practice:** the heat stays Ready until the first pass. Each driver's first pass
  starts their own clock. Practice standings use fastest lap, not most laps.
- **Lap target:** reaching the target opens the checkered window. Drivers who are
  still running get one final crossing within the grace period. Neither the ghost
  nor a pace forecast ever changes the actual results.

Expand **Lap details & pit timer** under a driver for their splits, elapsed time,
best three consecutive laps, fastest five/ten averages, consistency and standard
deviation, estimated finish, average speed (if track length is set) and a stopwatch
for pit stops. The consistency percent is 100 × (1 − lap standard deviation ÷ mean),
floored at zero. The estimated finish uses the last three laps or fewer until
three exist; a target forecast is calculated separately using the selected target.
Enable **Spoken timing calls** for times and driver names, best laps with an
optional threshold, lead changes, periodic top-three standings, or the gap to
a target/ghost. Dynamic speech needs an available browser voice on the device.

The console keeps up to 24 finished heats in this browser's **Session history**.
Search by name, class, driver, track or notes; expand a heat to see splits, reuse its
setup, or save a CSV/JSON copy. History is device-local; clearing browser data
removes it, and these files do not enter the official archive. Turn off **Share
this heat** to run locally without claiming the board. If a live connection drops
after a start, the on-screen clock and lap buttons keep working.

For a **ghost**, choose a driver from matching local history or load a LapMonitor
or Dust Bowl JSON export. Import is local to your device. The console shows the
time difference at the same completed lap, with a distinct ghost-pass tone against
the heat clock. Use **Pacemaker** to speak that gap (or the target-pace gap if no
matched ghost split exists). Playback is for practice and doesn't enter standings.
A vendor file uses the same launch-pass exclusion as the club archive.

On an iPhone or any other phone, sign in and open **Live Standings**. It refreshes automatically while open. The iPhone does not need Bluetooth or a separate app. Both devices need internet access for the updates to reach spectators. Audio only runs on the controller.

Only one controller can publish at a time. If its updates stop for about 45 seconds, the viewer shows an interrupted heat. A restarted server can lose a live heat. The live board is temporary and never modifies or publishes official results; continue to upload LapMonitor JSON separately.

## What matches LapMonitor

Based on the [official Android settings guide](https://lapmonitor.com/store/en/content/21-lapmonitor-android-guide-application)
and the [iOS release notes](https://apps.apple.com/us/app/lapmonitor/id1210499975).
The console implements analogous race, qualifying and practice timing,
time/lap limits, finish grace, ranking and split analysis, pace/ghost aids, local
searchable history, exports, shareable club-only live standings, and sound controls.
It's not a copy of the vendor UI or an identical scoring engine. The vendor's native
Bluetooth lap capture, automatic transponder-based driver identification, hardware
status and official scoring still require the vendor app. Club audio and private
live standings continue to use Dust Bowl's existing implementation.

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
