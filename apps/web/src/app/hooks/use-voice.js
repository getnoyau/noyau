// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { noyauAlert } from "../../dialog-host.jsx";
import { setSoundMuted, soundMuted, sounds } from "../../agent-sounds.js";
import { tr } from "../../i18n.js";
import { api } from "../api.js";
import { voiceEventsOverSocket, voiceCapture } from "../voice-capture.js";
import { describeVoiceAction } from "../voice-overlay.jsx";

const MAX_VOICE_EVENTS = 5;
const REFRESH_AFTER_SEND_MS = 1200;

// Voice control and sound mute: the mic drives the app through a stream of events.
export function useVoice({ auth, activeIdRef, setActiveId, setView, refresh, registerAgentInteraction }) {
  const [voice, setVoice] = useState({ enabled: false, listening: false, installed: false });
  const [voiceFeed, setVoiceFeed] = useState({ partial: "", events: [] });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const [muted, setMuted] = useState(soundMuted);

  // The view follows the voice through pushed events, never a polling loop.
  useEffect(() => {
    if (!auth) return undefined;
    const handle = (payload) => {
      if (!payload || typeof payload !== "object") return;
      if (payload.type === "hello" || payload.type === "state") { setVoice((current) => ({ ...current, ...payload.state })); return; }
      if (payload.type === "partial") { setVoiceFeed((current) => ({ ...current, partial: payload.partial?.text || "" })); return; }
      if (payload.type !== "action") return;
      const action = payload.action;
      setVoiceFeed((current) => ({ partial: "", events: [{ key: `${Date.now()}-${current.events.length}`, label: describeVoiceAction(action), sent: Boolean(action.send) }, ...current.events].slice(0, MAX_VOICE_EVENTS) }));
      // No beep per dictated sentence: on iOS a second audio context during capture can stall the mic.
      if (action.action !== "dictate") sounds.voiceHeard();
      if (action.action === "open-agent") { setActiveId(action.id); setView("dashboard"); }
      else if (action.action === "open-project") setView("projects");
      else if (action.action === "view") { setActiveId(null); setView(action.view); }
      else if (action.action === "mute") { setSoundMuted(true); setMuted(true); }
      else if (action.action === "unmute") { setSoundMuted(false); setMuted(false); }
      else if (action.action === "stop-listening") setVoice((current) => ({ ...current, enabled: false, listening: false }));
      // "Cancel its task" without an agent name means the agent on screen.
      else if (action.action === "interrupt" && !action.id && activeIdRef.current) api(`/api/sessions/${activeIdRef.current}/interrupt`, { method: "POST" }).catch(() => {});
      else if (action.action === "send-agent") {
        if (action.id) registerAgentInteraction(action.id);
        setTimeout(() => refresh(), REFRESH_AFTER_SEND_MS);
      }
      else if (action.action === "dictate") {
        const targetId = action.sessionId || voiceRef.current.dictation || activeIdRef.current;
        if (targetId) registerAgentInteraction(targetId);
        if (action.text || action.send) {
          window.dispatchEvent(new CustomEvent("noyau:dictate", { detail: { text: action.text || "", send: Boolean(action.send), sessionId: action.sessionId || null } }));
        }
      }
    };
    if (voiceEventsOverSocket()) return voiceCapture.onEvent(handle);
    let source = null;
    try {
      source = new EventSource("/api/voice/events");
    } catch {
      return undefined;
    }
    source.onmessage = (event) => {
      let payload = null;
      try { payload = JSON.parse(event.data); } catch { return; }
      handle(payload);
    };
    source.onerror = () => { /* the browser reconnects on its own */ };
    return () => source.close();
  }, [auth]);

  useEffect(() => {
    if (!auth) return;
    api("/api/voice").then(setVoice).catch(() => {});
  }, [auth]);

  // The mic link could not come back: say so plainly rather than leave a panel that no longer hears anything.
  useEffect(() => voiceCapture.onStatus((status) => {
    if (status !== "lost") return;
    api("/api/voice/stop", { method: "POST" }).then(setVoice).catch(() => setVoice((current) => ({ ...current, listening: false, dictation: null })));
    noyauAlert(tr("app.micLostDictationStoppedStart"));
  }), []);

  async function toggleVoice(next) {
    try {
      if (!next) {
        voiceCapture.stop();
        setVoice(await api("/api/voice/stop", { method: "POST" }));
        return;
      }
      // The browser's mic first: it belongs to the person speaking, the server's does not.
      try {
        await voiceCapture.start();
        setVoice((current) => ({ ...current, enabled: true, listening: true, source: "browser" }));
      } catch {
        setVoice(await api("/api/voice/start", { method: "POST" }));
      }
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  function toggleMuted(next) {
    setSoundMuted(next);
    setMuted(next);
    if (!next) sounds.agentDone();
  }

  return { voice, setVoice, voiceFeed, muted, toggleVoice, toggleMuted };
}
