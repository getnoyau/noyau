// SPDX-License-Identifier: AGPL-3.0-only
// What the agent on the screen does, as it happens: its 3-second Stop would be over before a poll shows it.
import { useEffect, useState } from "react";
import { apiEventStream } from "../app/api.js";

const RECONNECT_DELAY_MS = 2000;

// The state of this agent's screen, or null while the stream is away: the caller then falls back on its poll.
export function useScreenEvents(sessionId, onClosed) {
  const [live, setLive] = useState(null);
  const [isVisible, setIsVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const update = () => setIsVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (!sessionId || !isVisible) return undefined;
    const controller = new AbortController();
    let timer = null;
    const connect = () => {
      const again = () => {
        if (controller.signal.aborted) return;
        setLive(null);
        timer = setTimeout(connect, RECONNECT_DELAY_MS);
      };
      apiEventStream(`/api/sessions/${encodeURIComponent(sessionId)}/screen/stream?frames=0`, {
        signal: controller.signal,
        onEvent: (event, payload) => {
          if (event === "state") setLive({ sessionId, state: payload });
          else if (event === "closed") onClosed();
        },
      }).then(again, again);
    };
    connect();
    return () => { clearTimeout(timer); controller.abort(); setLive(null); };
  }, [sessionId, isVisible, onClosed]);
  return live && live.sessionId === sessionId ? live.state : null;
}
