# Dust Bowl RC: Calendar and Pit Board

## Race calendar
Open **Calendar** after signing in. LapMonitor uploads automatically appear on the day recorded in the JSON. Select the date to open the results and photo gallery, including races that were uploaded before the calendar existed.

Use **Add event** to schedule a race or practice. Add a date, Central start time, venue, classes, and a note for the crew. An event can be edited, marked **Rained out**, or marked **Canceled**. The **Next Race** card only shows a scheduled event, not a cancellation. The site does not create any events automatically.

**Add to Google Calendar** opens a draft only. In Google Calendar, select the shared **Dust Bowl RC** calendar if your club has one, review the details and save. A time not supplied on the site is exported as all day; a timed draft defaults to two hours and can be adjusted. This is not an automatic sync: edits and cancellations made on the site do not change events you've already saved in Google. No Google credentials or calendar sharing settings are needed for the button.

## Pit Board
On **Pit board**, post the current heat, the next heat and an optional note. It's a manual race-day notice board, not an official lap counter. The page also links to the latest uploaded race result and periodically refreshes while visible. Use **Big screen mode** on a monitor in the pits.

Race details, calendar events and pit notices stay behind the existing club login. Anyone with that shared login can edit the schedule and pit board. Writes go to the existing private GitHub race archive, not to the public photo repository. Two editors cannot silently overwrite each other's changes.

## Trying LapMonitor directly
The [LapGw hardware check](tools/lapgw/README.md) uses LapMonitor's Windows gateway for a practice-only test. It is not connected to the hosted Pit Board or official scoring. Keep sharing the actual LapMonitor JSON exports until hardware comparisons pass.
