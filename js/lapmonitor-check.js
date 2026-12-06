"use strict";

(() => {
  const pick = document.getElementById("lap-pick");
  const connect = document.getElementById("lap-connect");
  const disconnect = document.getElementById("lap-disconnect");
  const heading = document.getElementById("lap-check-state");
  const message = document.getElementById("lap-check-message");
  const readout = document.getElementById("lap-check-readout");
  if (!pick || !connect || !disconnect || !heading || !message || !readout) return;

  let device = null;
  let phase = "unavailable";
  let attempt = 0;

  function show(next, title, detail, tone = "neutral") {
    phase = next;
    heading.textContent = title;
    message.textContent = detail;
    readout.dataset.state = tone;
    pick.disabled = !["ready", "selected"].includes(phase);
    connect.disabled = phase !== "selected" || !device?.gatt;
    disconnect.disabled = !["connected", "connecting"].includes(phase);
  }

  function safelyDisconnect(target) {
    try {
      // Also ask GATT to cancel a pending connection where supported.
      target?.gatt?.disconnect();
    } catch {
      // A Bluetooth link may already have dropped.
    }
  }

  function selected(messageText = "A device is selected. Tap Test connection to open a Bluetooth link. No services or lap data will be read.") {
    if (!device?.gatt) {
      show("selected", "No GATT connection available", "This device or browser did not expose a connection. Choose your own LapMonitor again on Android Chrome.", "warn");
      return;
    }
    show("selected", "Bluetooth device selected", messageText);
  }

  function linkDropped(event) {
    if (event.target !== device || phase !== "connected") return;
    selected("The Bluetooth connection closed. You can test again or return to Race Control.");
  }

  function forget() {
    const previous = device;
    device = null;
    if (previous) previous.removeEventListener("gattserverdisconnected", linkDropped);
    safelyDisconnect(previous);
  }

  function pickerFailure(error) {
    switch (error?.name) {
      case "NotFoundError":
      case "AbortError":
        return ["No device selected", "The picker was closed or did not find a device. Check that the timer is powered and nearby, then try again."];
      case "NotAllowedError":
      case "SecurityError":
        return ["Bluetooth access blocked", "Allow nearby-device access if Android or Chrome asks. Open this page directly in Chrome, not in an in-app browser."];
      case "NotSupportedError":
        return ["Bluetooth is not available", "Check Android’s Bluetooth settings and open this page directly in Chrome."];
      default:
        return ["Couldn’t open the Bluetooth picker", "Check Bluetooth and the phone’s nearby-device permissions, then try again."];
    }
  }

  if (!window.isSecureContext) {
    show("unavailable", "Secure page required", "Open the club’s HTTPS site directly in Chrome on Android. Bluetooth isn’t available from an insecure page.", "warn");
    return;
  }

  const bluetooth = navigator.bluetooth;
  if (typeof bluetooth?.requestDevice !== "function") {
    show("unavailable", "This browser can’t open Bluetooth", "Use Chrome on an Android phone or tablet. This check does not work in standard iPhone Safari or other browsers without Web Bluetooth.", "warn");
    return;
  }

  show("ready", "Ready to open the picker", "The browser will ask you to select a nearby device. Choose only your own LapMonitor.");

  pick.addEventListener("click", async () => {
    if (!["ready", "selected"].includes(phase)) return;
    const tag = ++attempt;
    forget();
    show("picking", "Waiting for your selection…", "Select your own LapMonitor in Chrome’s Bluetooth picker.");
    try {
      // Call directly in this click handler; opening the picker needs a user gesture.
      // No optional services: the fixture is a connection-only check.
      const result = await bluetooth.requestDevice({acceptAllDevices: true});
      if (tag !== attempt) return;
      device = result;
      device.addEventListener("gattserverdisconnected", linkDropped);
      selected();
    } catch (error) {
      if (tag !== attempt) return;
      const [title, detail] = pickerFailure(error);
      show("ready", title, detail, "warn");
    }
  });

  connect.addEventListener("click", async () => {
    if (phase !== "selected" || !device?.gatt) return;
    const target = device, tag = ++attempt;
    show("connecting", "Opening a Bluetooth link…", "Keep the timer close and check that the LapMonitor app is disconnected. Tap Disconnect to cancel.");
    try {
      await target.gatt.connect();
      if (tag !== attempt || target !== device) {
        // Don't tear down a newer attempt to the same device.
        if (target !== device || phase !== "connecting") safelyDisconnect(target);
        return;
      }
      if (!target.gatt.connected) {
        selected("The link closed before the connection could be confirmed. Try again in practice.");
        return;
      }
      show("connected", "Bluetooth connection opened", "The selected device is reachable. Connectivity doesn’t prove lap data or identify the device. Tap Disconnect before using the regular LapMonitor app.", "good");
    } catch {
      if (tag !== attempt) return;
      show("selected", "Couldn’t open the connection", "The picker found a device, but the Bluetooth link didn’t open. Close the official app if it’s using the timer, move closer, and try again.", "warn");
    }
  });

  disconnect.addEventListener("click", () => {
    if (!["connected", "connecting"].includes(phase)) return;
    ++attempt;
    forget();
    show("ready", "Check ended", "The browser released the selected device. Open the picker to start a new check.");
  });

  window.addEventListener("pagehide", () => {
    ++attempt;
    forget();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) show("ready", "Ready to open the picker", "The browser released the device when you left this page.");
  });
})();
