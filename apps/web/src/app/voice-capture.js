// SPDX-License-Identifier: AGPL-3.0-only
import { closedBySignOut } from "../signed-out.js";
import { isNative, nativeSocketUrl, openAppSocket } from "../native-mobile.js";
import { COMMAND_LANGUAGE, dictationLanguages } from "../dictation-language.js";
import { tr } from "../i18n.js";

// Identifies this tab for as long as it lives: voice belongs to the client that started it. Kept in memory only,
// because a duplicated tab copies sessionStorage.
export const voiceClient = globalThis.crypto?.randomUUID?.() || `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
// The server gave the voice to another tab or device of the same person (realtime-sockets.js).
const VOICE_MOVED_CLOSE_CODE = 4410;
const OPEN_TIMEOUT_MS = 10_000;

// In the native app the page origin is local (capacitor://, https://localhost): a relative EventSource never reaches Noyau.
export const voiceEventsOverSocket = () => isNative || (typeof window !== "undefined" && window.__noyauVoiceOverSocket === true);

// On a phone the words come from the phone: the computer's microphone never stands in for it.
export const onPhone = () => isNative || Boolean(globalThis.matchMedia?.("(pointer: coarse)").matches);

// Browser microphone: the controlling device sends its audio to Noyau, which transcribes it locally.
// Otherwise, driving from another computer would listen to the host machine's microphone.
export const voiceCapture = (() => {
  let socket = null;
  let context = null;
  let stream = null;
  let processor = null;
  let source = null;
  let mute = null;
  let held = false;
  let wanted = false;
  let reconnecting = null;
  // Agent the words go to; sent again with a reopened link, since a restarted server forgot it.
  let dictation = null;
  const levelListeners = new Set();
  const statusListeners = new Set();
  const eventListeners = new Set();
  const emitLevel = (value) => { for (const listener of levelListeners) listener(value); };
  // "live" | "reconnecting" | "lost" | "moved" (to another window): the overlay tells the person when their mic link wavers.
  const emitStatus = (value) => { for (const listener of statusListeners) listener(value); };

  function releaseMicrophone() {
    try { processor?.disconnect(); } catch { /* deja detache */ }
    try { source?.disconnect(); } catch { /* deja detache */ }
    try { mute?.disconnect(); } catch { /* deja detache */ }
    for (const track of stream?.getTracks() || []) track.stop();
    try { context?.close(); } catch { /* deja ferme */ }
    context = null; stream = null; processor = null; source = null; mute = null;
    emitLevel(0);
  }

  function release() {
    wanted = false;
    clearTimeout(reconnecting);
    reconnecting = null;
    releaseMicrophone();
    const previous = socket;
    socket = null;
    try { previous?.close(); } catch { /* deja ferme */ }
  }

  async function openSocket() {
    const query = new URLSearchParams({ lang: dictation ? dictationLanguages() : COMMAND_LANGUAGE, client: voiceClient });
    if (dictation) query.set("session", dictation);
    // The app's WebView cannot open the server's voice SSE stream: what was heard comes back on this socket.
    if (voiceEventsOverSocket()) query.set("events", "1");
    const next = openAppSocket(await nativeSocketUrl("/ws/voice", query.toString()), { binary: true });
    next.binaryType = "arraybuffer";
    next.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let payload = null;
      try { payload = JSON.parse(event.data); } catch { return; }
      for (const listener of eventListeners) listener(payload);
    });
    await new Promise((resolve, reject) => {
      // An app whose socket does not trust this computer's certificate may only close, or say nothing.
      const refuse = () => { clearTimeout(timer); next.close(); reject(new Error(tr(isNative ? "app.phoneMicCannotReachNoyau" : "app.microphoneLinkRefused"))); };
      const timer = setTimeout(refuse, OPEN_TIMEOUT_MS);
      const opened = () => { clearTimeout(timer); next.removeEventListener("error", refuse); next.removeEventListener("close", refuse); resolve(); };
      next.addEventListener("open", opened, { once: true });
      next.addEventListener("error", refuse, { once: true });
      next.addEventListener("close", refuse, { once: true });
    });
    // A dropped link (network switch, app in the background) is reopened: the mic itself stays on.
    next.addEventListener("close", (event) => {
      if (socket !== next || !wanted) return;
      if (event.code === VOICE_MOVED_CLOSE_CODE) { dictation = null; release(); emitStatus("moved"); }
      else if (closedBySignOut(event)) { dictation = null; release(); emitStatus("lost"); }
      else reconnect(0);
    });
    socket = next;
    emitStatus("live");
    return next;
  }

  function reconnect(attempt) {
    socket = null;
    emitStatus("reconnecting");
    clearTimeout(reconnecting);
    // The server keeps the dictation 15 s for us: 1 s, 2 s, 4 s, 6 s fits inside it.
    reconnecting = setTimeout(() => {
      reconnecting = null;
      if (!wanted) return;
      openSocket().catch(() => {
        if (!wanted) return;
        if (attempt < 3) reconnect(attempt + 1);
        else { dictation = null; release(); emitStatus("lost"); }
      });
    }, [1000, 2000, 4000, 6000][attempt] || 6000);
  }

  // iOS pauses the audio session for a call, Siri or the app going to the background: resume it when allowed.
  function keepAudioAlive() {
    if (!wanted || !context || context.state === "running" || context.state === "closed") return;
    context.resume().catch(() => {});
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") keepAudioAlive(); });

  return {
    get active() { return Boolean(wanted && socket?.readyState === WebSocket.OPEN); },
    get on() { return wanted; },
    onLevel(listener) { levelListeners.add(listener); return () => levelListeners.delete(listener); },
    onStatus(listener) { statusListeners.add(listener); return () => statusListeners.delete(listener); },
    onEvent(listener) { eventListeners.add(listener); return () => eventListeners.delete(listener); },
    get dictation() { return dictation; },
    dictateTo(sessionId) { dictation = sessionId || null; },
    async start() {
      if (this.active) return true;
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) throw new Error(tr("app.browserMicrophoneUnavailableHere"));
      release();
      wanted = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        // The device's own rate: forcing 16 kHz makes iOS resample badly or stall the input when another sound plays.
        context = new (window.AudioContext || window.webkitAudioContext)();
        context.onstatechange = keepAudioAlive;
        await context.resume();
        await openSocket();
      } catch (error) {
        release();
        throw error;
      }
      for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => { if (wanted) { dictation = null; release(); emitStatus("lost"); } });
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(4096, 1, 1);
      const ratio = context.sampleRate / 16000;
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        let energy = 0;
        for (let index = 0; index < input.length; index += 4) energy += input[index] * input[index];
        emitLevel(Math.min(1, Math.sqrt(energy / (input.length / 4)) * 6));
        // The device is reading an answer aloud: its own voice must not come back as a sentence.
        if (held || socket?.readyState !== WebSocket.OPEN) return;
        // Averaging each window down to 16 kHz keeps quiet speech readable for the recogniser.
        const length = Math.floor(input.length / ratio);
        const pcm = new Int16Array(length);
        for (let index = 0; index < length; index += 1) {
          const from = Math.floor(index * ratio);
          const to = Math.max(from + 1, Math.min(input.length, Math.floor((index + 1) * ratio)));
          let sum = 0;
          for (let at = from; at < to; at += 1) sum += input[at];
          const sample = Math.max(-1, Math.min(1, sum / (to - from)));
          pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        }
        socket.send(pcm.buffer);
      };
      // A zero gain keeps processing alive without sending the voice back to the speakers.
      mute = context.createGain();
      mute.gain.value = 0;
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      return true;
    },
    hold(isHeld) { held = Boolean(isHeld); },
    // Stops hearing without closing the link, which still brings back the last words in the native app.
    mute() {
      wanted = false;
      clearTimeout(reconnecting);
      reconnecting = null;
      releaseMicrophone();
    },
    stop() {
      dictation = null;
      release();
    },
  };
})();
