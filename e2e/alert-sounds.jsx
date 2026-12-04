// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { AlertSoundSettings } from "../apps/web/src/alert-sound-settings.jsx";
import { collectAgentAlerts, createAlertMemory, pickAlertSound, playAlertSound, soundKindEnabled } from "../apps/web/src/agent-sounds.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/settings.css";

// Audio stub: records every oscillator so the spec can tell which chime actually reached WebAudio.
window.audioLog = [];
window.AudioContext = class {
  constructor() { this.currentTime = 0; this.state = "running"; this.destination = {}; }
  resume() {}
  createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (next) => next }; }
  createOscillator() {
    const entry = { type: null, frequency: null };
    window.audioLog.push(entry);
    return { set type(value) { entry.type = value; }, frequency: { setValueAtTime(value) { entry.frequency ??= value; }, exponentialRampToValueAtTime() {} }, connect: (next) => next, start() {}, stop() {} };
  }
};
window.soundsRequested = [];
window.addEventListener("noyau:alert-sound", (event) => window.soundsRequested.push(event.detail.kind));

// Same pipeline as the app's status poll, driven by the spec with explicit states and clock.
const states = new Map();
const memory = createAlertMemory();
window.poll = (sessions, now) => {
  const { kind } = pickAlertSound(collectAgentAlerts(sessions.map(([id, state]) => ({ id, agentStatus: { state } })), states, now), memory, now, { enabled: soundKindEnabled });
  if (kind) playAlertSound(kind);
  return kind;
};

createRoot(document.getElementById("root")).render(<main className="settings-page"><div className="ny-settings-body"><section className="panel"><div className="settings-list"><AlertSoundSettings/></div></section></div></main>);
