# Android LapMonitor Bluetooth check

Open the signed-in Dust Bowl RC site directly in Android Chrome, then go to **Race Control → Bluetooth check**. Use a practice session only. This page does not score or publish.

1. Turn on the phone's Bluetooth and power on the club's LapMonitor. Stand near it, disconnect the regular LapMonitor app if it has the connection, and leave any live scorer alone.
2. Tap **Open Bluetooth picker**. Grant Chrome nearby-device access if Android requests it. Pick only the club's timer. The browser may list unrelated devices; the site does not filter by an unverified service identifier.
3. Tap **Test connection**. If the browser opens a link, note that the result was connected, then tap **Disconnect** and reopen the normal LapMonitor app. Do not share nearby devices' names or IDs. One success demonstrates this browser can open a Bluetooth link to the device you selected, not that the website can identify a LapMonitor or read timing.
4. If the timer is not selectable, check Android Bluetooth and app permissions, and confirm the official app can see the unit. Try the site once more in Chrome during practice, with the official app disconnected. If it still fails, keep using the official app's JSON export and [the existing import workflow](../../LAPMONITOR-SHARING.md).

The test stores no Bluetooth state between page visits and sends the site no device identifiers, results, or connection logs. The browser may retain its own device permission; use Chrome's site settings to clear it if desired. The test uses no characteristic reads, writes, or notifications.

## Why this does not display live laps

LapMonitor documents a supported [Windows LapGw gateway](https://lapmonitor.com/store/en/content/16-lapmonitor-pc-connection-user-guide) that outputs an AMB P3-compatible feed over local TCP. This does not document the timer's direct Bluetooth service UUID, characteristics, or lap notification format. Neither the club page nor the probe guesses these. The [Windows practice runbook](README.md) remains the independently documented route to test timing candidates. [Chrome's Web Bluetooth guide](https://developer.chrome.com/docs/capabilities/bluetooth) describes secure contexts, explicit device selection, and GATT connection behavior. The standard iPhone Safari browser does not provide the Web Bluetooth picker used here.
