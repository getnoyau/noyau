// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { noyauAlert } from "../../dialog-host.jsx";
import { stopAgentOrFail } from "../../stop-agent.js";
import { setSoundMuted, soundMuted, sounds } from "../../agent-sounds.js";
import { tr } from "../../i18n.js";
import { dictationLanguages } from "../../dictation-language.js";
import { api } from "../api.js";
import { onPhone, voiceClient, voiceEventsOverSocket, voiceCapture } from "../voice-capture.js";
import { readVoice, startVoice, stopVoice, voiceRequest } from "../voice-control.js";
import { updateVoiceFeed } from "../voice-feed.js";
import { describeVoiceAction } from "../voice-overlay.jsx";
import { answerText, clearVoiceAnswer, setVoiceAnswer } from "../voice-answer.js";
import { onSpeakingChange, speakAnswer } from "../voice-speech.js";
import { clearVoicePending, setVoicePending } from "../voice-pending.js";
import { proposalFor } from "../voice-proposals/index.js";
import { openFrameItem } from "../../plugins/frame-item.js";
import { openSettingsSection } from "../../shell/settings-sections.jsx";

const MAX_VOICE_EVENTS = 5;
const REFRESH_AFTER_SEND_MS = 1200;

// What a confirmed proposal does: the same calls as the screens that offer it (voice-proposals/<kind>.js).
async function runProposal(proposal) {
  const known = proposalFor(proposal.kind);
  if (!known) throw new Error(tr("voice.cannotDo"));
  const done = await known.run(proposal.values);
  // run() returns a label, or { label, openAgent: id } to land in the conversation it started.
  return typeof done === "string" ? { label: done } : { label: done?.label || "", openAgent: done?.openAgent || null };
}

function keepInDraft(drafts, sessionId, text) {
  const saved = drafts?.get(sessionId) || {};
  const draft = saved.draft || "";
  drafts?.set(sessionId, { ...saved, draft: `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${text} ` });
}

// Voice control and sound mute: the mic drives the app through a stream of events.
// followId: the agent whose message field is on screen, null when there is none.
// The microphone pauses while this device reads an answer aloud.
onSpeakingChange((isSpeaking) => voiceCapture.hold(isSpeaking));

export function useVoice({ auth, activeIdRef, followId, drafts, setActiveId, setView, refresh, registerAgentInteraction, openProject, openProjectTasks, openNewAgent }) {
  // installed stays unknown until the server has answered: a failed first request must not read as "voice not installed".
  const [voice, setVoice] = useState({ enabled: false, listening: false, installed: null });
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const [muted, setMuted] = useState(soundMuted);

  // The view follows the voice through pushed events, never a polling loop.
  useEffect(() => {
    if (!auth) return undefined;
    const handle = (payload) => {
      if (!payload || typeof payload !== "object") return;
      // The server stopped on an error (the recogniser failed): this device stops too, and says why.
      if (payload.type === "state" && payload.state?.error && !payload.state.listening && (voiceCapture.on || voiceRef.current.listening)) { voiceCapture.stop(); noyauAlert(tr(payload.state.error)); }
      if (payload.type === "hello" || payload.type === "state") { if (!payload.state?.listening) updateVoiceFeed((current) => (current.partial ? { ...current, partial: "" } : current)); setVoice((current) => ({ ...current, ...payload.state })); return; }
      if (payload.type === "partial") { updateVoiceFeed((current) => ({ ...current, partial: payload.partial?.text || "" })); return; }
      if (payload.type !== "action") return;
      const action = payload.action;
      // Only the last misheard sentence is worth showing: older ones would push the commands that worked out of sight.
      const isMissed = action.action === "unknown";
      const isAssistantCard = action.action === "assistant-thinking" || action.action === "assistant-done" || action.action === "answer";
      if (!isAssistantCard) updateVoiceFeed((current) => ({ partial: "", events: [{ key: `${Date.now()}-${current.events.length}`, label: describeVoiceAction(action), sent: Boolean(action.send), isMissed, utteranceId: action.utteranceId || null }, ...current.events.filter((event) => !(isMissed && event.isMissed))].slice(0, MAX_VOICE_EVENTS) }));
      // No beep per dictated sentence: on iOS a second audio context during capture can stall the mic.
      if (action.action !== "dictate" && !action.isAside) sounds.voiceHeard();
      if (action.action === "open-agent") { setActiveId(action.id); setView("dashboard"); }
      else if (action.action === "open-project") { if (action.tasks && openProjectTasks) openProjectTasks(action.id); else if (openProject) openProject(action.id); else setView("projects"); }
      else if (action.action === "new-agent") openNewAgent?.(action.id);
      else if (action.action === "view") { setActiveId(null); if (action.section) openSettingsSection(action.section); setView(action.view); if (action.link) openFrameItem(action.view, null, action); }
      else if (action.action === "assistant-thinking") setVoiceAnswer({ id: action.id, state: "thinking", heard: action.heard });
      else if (action.action === "assistant-done") clearVoiceAnswer(action.id);
      else if (action.action === "answer") { setVoiceAnswer({ id: action.id, state: "answer", heard: action.heard, text: answerText(action), sources: action.sources || [], utteranceId: action.utteranceId || null }); speakAnswer(answerText(action)); }
      else if (action.action === "confirm-request") setVoicePending({ id: action.id, kind: "confirm", proposal: action.proposal, expiresAt: action.expiresAt, utteranceId: action.utteranceId || null });
      else if (action.action === "ask-which") setVoicePending({ id: action.id, kind: "choice", choices: action.choices, heard: action.heard, expiresAt: action.expiresAt, utteranceId: action.utteranceId || null });
      else if (action.action === "confirm-answer") {
        clearVoicePending(action.id);
        if (action.answer === "confirm" && action.proposal) runProposal(action.proposal).then(({ label, openAgent }) => { if (openAgent) { setActiveId(openAgent); setView("dashboard"); } updateVoiceFeed((current) => ({ ...current, events: [{ key: `${Date.now()}-done`, label, sent: false, isMissed: false }, ...current.events].slice(0, MAX_VOICE_EVENTS) })); refresh(); }).catch((error) => noyauAlert(error.message));
      }
      else if (action.action === "mute") { setSoundMuted(true); setMuted(true); }
      else if (action.action === "unmute") { setSoundMuted(false); setMuted(false); }
      else if (action.action === "stop-listening") {
        voiceCapture.stop();
        setVoice((current) => ({ ...current, enabled: false, listening: false }));
      }
      // "Cancel its task" without an agent name means the agent on screen.
      else if (action.action === "interrupt" && !action.id && activeIdRef.current) stopAgentOrFail(api, { id: activeIdRef.current, name: tr("common.agent") }).catch((error) => noyauAlert(error.message));
      else if (action.action === "send-agent") {
        if (action.id) registerAgentInteraction(action.id);
        setTimeout(() => refresh(), REFRESH_AFTER_SEND_MS);
      }
      else if (action.action === "dictate") {
        const targetId = action.sessionId || voiceRef.current.dictation || activeIdRef.current;
        if (targetId) registerAgentInteraction(targetId);
        if (action.text || action.send) {
          const detail = { text: action.text || "", send: Boolean(action.send), sessionId: action.sessionId || null };
          const isWritten = !window.dispatchEvent(new CustomEvent("noyau:dictate", { detail, cancelable: true }));
          // No message field for this agent on screen: the words wait in its draft instead of being lost.
          if (!isWritten && targetId && detail.text) keepInDraft(draftsRef.current, targetId, detail.text);
        }
      }
    };
    if (voiceEventsOverSocket()) return voiceCapture.onEvent(handle);
    let source = null;
    try {
      source = new EventSource(`/api/voice/events?client=${voiceClient}`);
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
    readVoice().then((state) => setVoice((current) => ({ ...current, ...state }))).catch(() => {});
  }, [auth]);

  // Dictation follows the message field the person is looking at.
  useEffect(() => {
    if (!followId || !voice.listening || !voice.dictation || voice.dictation === followId || !voiceCapture.dictation) return;
    const previous = voiceCapture.dictation;
    voiceCapture.dictateTo(followId);
    voiceRequest("dictation", { sessionId: followId, enabled: true, language: dictationLanguages(), microphone: voiceCapture.on ? "browser" : "host" })
      .then((state) => setVoice((current) => ({ ...current, ...state })))
      // Read-only agent: the dictation stays where it was.
      .catch(() => voiceCapture.dictateTo(previous));
  }, [followId, voice.listening, voice.dictation]);

  // The mic link could not come back: say so plainly rather than leave a panel that no longer hears anything.
  useEffect(() => voiceCapture.onStatus((status) => {
    // The answer to an earlier request may come after the news that the voice moved: the closed link has the last word.
    if (status === "moved") setVoice((current) => ({ ...current, enabled: false, listening: false, dictation: null }));
    if (status !== "lost") return;
    stopVoice().then((state) => setVoice((current) => ({ ...current, ...state }))).catch(() => setVoice((current) => ({ ...current, listening: false, dictation: null })));
    noyauAlert(tr("app.micLostDictationStoppedStart"));
  }), []);

  async function toggleVoice(next) {
    try {
      if (!next) {
        const state = await stopVoice();
        setVoice((current) => ({ ...current, ...state }));
        return;
      }
      // The browser's mic first: it belongs to the person speaking, the server's does not.
      try {
        await voiceCapture.start();
        setVoice((current) => ({ ...current, enabled: true, listening: true, source: "browser" }));
      } catch (error) {
        if (onPhone()) throw error;
        // The computer's recorder can fail just after this answer (none on macOS): ask again before saying it listens.
        const started = await startVoice();
        const state = started.listening ? await readVoice().catch(() => started) : started;
        setVoice((current) => ({ ...current, ...state }));
        if (!state.listening && state.error) noyauAlert(tr(state.error));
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

  return { voice, setVoice, muted, toggleVoice, toggleMuted };
}
