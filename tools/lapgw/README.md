# LapMonitor trackside timing proof of concept

This is an **optional Windows practice test**, not a live site feature. The existing phone app and JSON upload are still the official workflow. The [LapMonitor PC connection guide](https://lapmonitor.com/store/en/content/16-lapmonitor-pc-connection-user-guide) describes a supported gateway: LapGw pairs with the counter by Bluetooth and feeds PC scoring software on the same computer over local TCP (AMB P3, 127.0.0.1:5403).

The probe connects only to that loopback port and sends no application bytes. It prints receive totals and candidate transponder passings with raw decoder microseconds and the gap since that transponder’s previous candidate. It has no tracking server, credential, network listener, built-in log file, site upload or score changes. The optional raw preview flag prints up to 24 bytes per read if LapGw talks but the candidate parser does not recognize the stream. Avoid posting this output publicly; it may include transponder IDs.

## Try it with a Windows laptop and one car

1. On a Windows laptop with Bluetooth, install Python 3.10+ if necessary and use the **official LapGw download** linked from the manufacturer’s guide. Use a practice session, not a scored heat.
2. Open LapGw, scan for your club’s LapMonitor, connect, then start **Race Application Server**. Keep everything on the same laptop. No router, port forwarding or Render changes are needed. If another scorer already uses this gateway, don’t interrupt it for the test.
3. Open PowerShell in this repository checkout and run:

    py -3 .\tools\lapgw\probe.py --seconds 45

4. Use one known transponder and make a known number of clean crossings, spaced a few seconds apart. Check the candidate count, transponder ID, timestamp order and gaps. The first crossing has no gap and is not automatically a scored lap. Compare counts and lap intervals with the official race screen or export. If the phone app and gateway can’t connect at the same time, disconnect one before testing the other and repeat the same controlled pattern; use a stopwatch/video or another lap-count log to compare timing. Don’t assume the same absolute timestamp epoch across connections.
5. If it connects but prints no passings, confirm that LapGw shows a detection, then repeat once with the raw preview flag below. Some gateway/firmware combinations may not emit records until a scoring client starts a session; this receive-only tool does not try to start one. Record the LapGw version, whether it detects the transponder, and the totals. Keep the JSON workflow if timing doesn’t match or the client needs unsupported handshakes.

    py -3 .\tools\lapgw\probe.py --seconds 45 --raw-preview

Before any public scoreboard: repeat with two transponders at race pace, disconnect/reconnect safely during another practice, and compare the full lap sequence, including missing and duplicate detections, against the race export. Prefer local scoring with an optional display relay so a bad internet connection can’t lose a heat.

## Verified and not verified

Offline tests cover fragmented/coalesced TCP records, escape handling, malformed frames, boundary limits and a local simulated sender that confirms the probe sends no commands. The basic P3 format and field meanings were cross-checked against the original [datagutten AMB P3 parser and test data](https://github.com/datagutten/amb-p3-parser), implemented independently here rather than bundling that GPL project. The candidate parser checks lengths and field shape, **not** CRC, and does not infer scoring, deduplicate records or trim the launch crossing. No actual LapGw hardware, firmware or competing scorer was available to test.

To run the offline tests:

    Set-Location .\tools\lapgw
    py -3 -m unittest -v test_probe
