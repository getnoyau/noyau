// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";

// Suggestion pour le compositeur vide après une réponse finale ; relance tant que le modèle local travaille.
export function useNextPrompt({ api, sessionId, answerKey, enabled, retryMs = 2500, maxTries = 10 }) {
  const [state, setState] = useState(null);
  const dismissed = useRef(new Set());
  useEffect(() => {
    setState(null);
    if (!enabled || !answerKey || dismissed.current.has(`${sessionId}:${answerKey}`)) return undefined;
    let alive = true; let timer = null; let tries = 0;
    const load = async () => {
      tries += 1;
      const result = await api(`/api/sessions/${encodeURIComponent(sessionId)}/next-prompt`).catch(() => null);
      if (!alive) return;
      if (result?.suggestion) setState({ key: answerKey, text: result.suggestion, source: result.source || "heuristic" });
      if (result?.pending && tries < maxTries) timer = setTimeout(load, retryMs);
    };
    timer = setTimeout(load, 400);
    return () => { alive = false; clearTimeout(timer); };
  }, [api, sessionId, answerKey, enabled, retryMs, maxTries]);
  const suggestion = enabled && state?.key === answerKey ? state : null;
  return {
    suggestion,
    dismiss: () => { if (answerKey) dismissed.current.add(`${sessionId}:${answerKey}`); setState(null); },
  };
}
