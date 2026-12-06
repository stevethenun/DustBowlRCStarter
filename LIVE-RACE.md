# Dust Bowl RC: Trackside race console

## Run a practice heat
On an Android phone or tablet, sign in to the club in Chrome (or open the installed Dust Bowl RC shortcut). Open **Live**, then **Race Console**. Use the audio check before the heat and keep the controller open and in the foreground. A device's mute and speaker settings still apply.

Enter the heat name, class, duration and drivers. Use **Manual practice** to tap a driver’s lap button at each completed lap, or **Demo** to generate practice data. The controller runs the starting countdown and finish signal locally, even if its network connection drops after starting. Manual lap timing is only as accurate as the person tapping it.

On an iPhone or any other phone, sign in and open **Live Standings**. It refreshes automatically while open. The iPhone does not need Bluetooth or a separate app. Both devices need internet access for the updates to reach spectators. Audio only runs on the controller.

Only one controller can publish at a time. If its updates stop for about 45 seconds, the viewer shows an interrupted heat. A restarted server can lose a live heat. The live board is temporary and never modifies or publishes official results; continue to upload LapMonitor JSON separately.

## Bluetooth check
Open **Bluetooth check** on the Android controller and use the browser's chooser with your own timer nearby. This checks whether Chrome can find or connect to the device. It does not read laps or change the timer. The BLE lap-message format and behavior have not been verified on this club's hardware, so automatic Bluetooth laps are not available yet. Keep the official app for scored races. The [Windows LapGw practice probe](tools/lapgw/README.md) is a separate way to validate device output.

### Pit Radio

In the Race Console, select Stock Beeps, Dirt Kart 16, Galaxy Lawn Mower,
or Final Boss: The Curb. Preview pack plays the countdown, go, warning,
and finish cues without claiming the controller or publishing a heat.
The selection is remembered in that browser. Spoken calls are separate,
and neither the cues nor the speech are sent to the standings page.
All four packs are original oscillator sequences; no game audio is used.
