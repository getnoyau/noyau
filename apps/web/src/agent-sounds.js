// SPDX-License-Identifier: AGPL-3.0-only
import { advanceAgentAlert } from "./agent-alert-transition.js";

// Agent alert sounds: one for "the agent needs you" (waiting), one for "the agent finished" (done).
// Synthesised with WebAudio: no asset to load, no delay on the first alert.

export const SOUND_KEY = "noyau:sound";
export const SOUND_KINDS = ["waiting", "done"];
const KIND_KEYS = { waiting: "noyau:sound:waiting", done: "noyau:sound:done" };

// Done keeps the rising two-note chime the founder was used to; waiting falls onto a soft major third.
export const ALERT_TONES = {
  done: { wave: "triangle", steps: [
    { frequency: 659.25, at: 0, duration: 0.13, gain: 0.075 },
    { frequency: 880, to: 987.77, at: 0.12, duration: 0.3, gain: 0.075 },
  ] },
  waiting: { wave: "sine", steps: [
    { frequency: 783.99, at: 0, duration: 0.18, gain: 0.05 },
    { frequency: 523.25, at: 0.13, duration: 0.6, gain: 0.05 },
    { frequency: 659.25, at: 0.13, duration: 0.6, gain: 0.035 },
  ] },
  voice: { wave: "sine", steps: [{ frequency: 1320, at: 0, duration: 0.07, gain: 0.045 }] },
};

const store = (storage) => storage ?? (typeof localStorage !== "undefined" ? localStorage : null);

export function soundMuted(storage) {
  try { return store(storage)?.getItem(SOUND_KEY) === "off"; } catch { return false; }
}

export function setSoundMuted(muted, storage) {
  try { store(storage)?.setItem(SOUND_KEY, muted ? "off" : "on"); } catch { /* optional storage */ }
}

export function soundKindEnabled(kind, storage) {
  try { return store(storage)?.getItem(KIND_KEYS[kind]) !== "off"; } catch { return true; }
}

export function setSoundKindEnabled(kind, enabled, storage) {
  if (!KIND_KEYS[kind]) return;
  try { store(storage)?.setItem(KIND_KEYS[kind], enabled ? "on" : "off"); } catch { /* optional storage */ }
}

export function createAlertMemory() {
  return { lastKind: null, lastAt: null, bySession: new Map() };
}

// From the alerts of one status poll: drop a repeat of the same alert for one agent (a state that flickers),
// then pick at most one sound, waiting first since it asks for an action.
export function pickAlertSound(alerts, memory, now, { enabled = () => true, sessionGapMs = 15_000, globalGapMs = 1_500 } = {}) {
  const notify = [];
  for (const alert of alerts) {
    if (!SOUND_KINDS.includes(alert.kind)) continue;
    const last = memory.bySession.get(alert.sessionId);
    if (last && last.kind === alert.kind && now - last.at < sessionGapMs) continue;
    memory.bySession.set(alert.sessionId, { kind: alert.kind, at: now });
    notify.push(alert);
  }
  const audible = notify.filter((alert) => enabled(alert.kind));
  let kind = audible.some((alert) => alert.kind === "waiting") ? "waiting" : audible.length ? "done" : null;
  // Two polls close together would overlap two chimes; a question after a done chime still gets through.
  if (kind && memory.lastAt != null && now - memory.lastAt < globalGapMs && !(kind === "waiting" && memory.lastKind === "done")) kind = null;
  if (kind) { memory.lastKind = kind; memory.lastAt = now; }
  if (memory.bySession.size > 2000) memory.bySession.delete(memory.bySession.keys().next().value);
  return { kind, notify };
}

// One poll of the agent list: which agents just started waiting, which settled into done.
export function collectAgentAlerts(sessions, states, now) {
  const alerts = [];
  for (const session of sessions) {
    const transition = advanceAgentAlert(states.get(session.id), session.agentStatus?.state || "available", now);
    // The end of a scheduled cycle is nobody's news: what it found, if anything, arrives in the inbox.
    const isCycleEnd = transition.alert === "done" && session.autonomous?.cycleRunning;
    if (transition.alert && !isCycleEnd) alerts.push({ sessionId: session.id, kind: transition.alert, session });
    states.set(session.id, transition);
  }
  return alerts;
}

let audioContext = null;
export function playTones(name, { storage, force = false } = {}) {
  const tone = ALERT_TONES[name];
  if (!tone || (!force && soundMuted(storage))) return false;
  // Lets tests and the native shell know which sound was asked for, whatever the audio stack does.
  try { window.dispatchEvent(new CustomEvent("noyau:alert-sound", { detail: { kind: name } })); } catch { /* no window */ }
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return true;
    audioContext = audioContext || new Context();
    if (audioContext.state === "suspended") audioContext.resume();
    const start = audioContext.currentTime;
    for (const { frequency, to, at, duration, gain } of tone.steps) {
      const oscillator = audioContext.createOscillator();
      const volume = audioContext.createGain();
      oscillator.type = tone.wave;
      oscillator.frequency.setValueAtTime(frequency, start + at);
      if (to) oscillator.frequency.exponentialRampToValueAtTime(to, start + at + duration * 0.8);
      volume.gain.setValueAtTime(0, start + at);
      volume.gain.linearRampToValueAtTime(gain, start + at + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + at + duration);
      oscillator.connect(volume).connect(audioContext.destination);
      oscillator.start(start + at);
      oscillator.stop(start + at + duration + 0.02);
    }
  } catch { /* audio unavailable */ }
  return true;
}

export function playAlertSound(kind, { storage } = {}) {
  if (!SOUND_KINDS.includes(kind) || !soundKindEnabled(kind, storage)) return false;
  return playTones(kind, { storage });
}

export const sounds = {
  agentWaiting: () => playAlertSound("waiting"),
  agentDone: () => playAlertSound("done"),
  voiceHeard: () => playTones("voice"),
};
