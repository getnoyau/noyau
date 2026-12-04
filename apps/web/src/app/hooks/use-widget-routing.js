// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { noyauAlert } from "../../dialog-host.jsx";
import { tr, currentLanguage } from "../../i18n.js";
import { api } from "../api.js";
import { voiceCapture } from "../voice-capture.js";

const COMPOSER_FOCUS_DELAY_MS = 450;
const CHOOSE_AGENT_DELAY_MS = 120;

// Home-screen widget and Live Activity links (noyau://…), queued by native-mobile.js until the signed-in app can route them.
export function useWidgetRouting({ auth, offlineMode, sessions, lastAgentId, createFrom, openAgent, setActiveId, setView, requestUsage, setVoice }) {
  const latestRef = useRef({});
  latestRef.current = { sessions, lastAgentId, createFrom, openAgent };
  const isSessionsReady = sessions.length > 0;
  useEffect(() => {
    if (!auth || offlineMode) return;
    const focusComposer = () => setTimeout(() => document.querySelector('form[data-tour="composer"] textarea')?.focus(), COMPOSER_FOCUS_DELAY_MS);
    const openHome = () => { setActiveId(null); setView("dashboard"); };
    // Returns false to keep the action queued until the agent list is loaded.
    const route = (action) => {
      const { sessions: list, lastAgentId: last, createFrom: create, openAgent: open } = latestRef.current;
      const isKnown = (id) => list.some((session) => session.id === id);
      const target = [action.session, list.find((session) => session.agentStatus?.state === "waiting" || session.agentStatus?.blocked)?.id, last, list[0]?.id].find((id) => id && isKnown(id));
      if (action.action === "agent") { if (!isKnown(action.session)) return isSessionsReady; open(action.session); focusComposer(); }
      else if (action.action === "todo") window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: action.todo } }));
      else if (action.action === "todos") { setActiveId(null); setView("todos"); }
      else if (action.action === "new-agent") void create("agent");
      else if (action.action === "quotas") requestUsage();
      else if (action.action === "message") {
        if (action.session && !isSessionsReady) return false;
        if (action.session && isKnown(action.session)) { open(action.session); focusComposer(); }
        else { openHome(); setTimeout(() => window.dispatchEvent(new Event("noyau:choose-agent")), CHOOSE_AGENT_DELAY_MS); }
      } else if (action.action === "dictate") {
        if (!target) return isSessionsReady;
        open(target);
        void (async () => {
          try {
            if (!voiceCapture.active) await voiceCapture.start();
            const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: target, enabled: true, language: currentLanguage() }) });
            setVoice((current) => ({ ...current, ...state }));
            if (!state.listening) noyauAlert(state.error || tr("common.microphoneUnavailable"));
          } catch (error) { noyauAlert(error.message); }
        })();
      } else openHome();
      return true;
    };
    const drain = () => {
      const queue = window.__noyauWidgetActions || [];
      window.__noyauWidgetActions = queue.filter((action) => route(action) === false);
    };
    drain();
    window.addEventListener("noyau:widget-action", drain);
    return () => window.removeEventListener("noyau:widget-action", drain);
  }, [auth, offlineMode, isSessionsReady]);
}
