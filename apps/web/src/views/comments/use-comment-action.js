// SPDX-License-Identifier: AGPL-3.0-only
// The comment being sent in the person's browser: a slow question while nothing can leave, then live as soon as one is claimed.
import { useCallback, useEffect, useState } from "react";
import { apiEventStream } from "../../app/api.js";

// A claim lasts longer than one question before anything is typed, so the live stream is open in time for the 3 seconds.
const WATCHFUL_MS = 3_000;
const QUIET_MS = 60_000;
const RECONNECT_MS = 2_000;
// A person may have just allowed answers in this very page: the slow question must not wait for its turn.
const SETTINGS_EVENT = "noyau:comment-settings";
export const tellCommentSettings = () => window.dispatchEvent(new Event(SETTINGS_EVENT));

export function useCommentAction(api, isEnabled) {
  const [active, setActive] = useState(null);
  const [mayComment, setMayComment] = useState(false);
  const [isVisible, setIsVisible] = useState(() => !document.hidden);
  const load = useCallback(() => api("/api/comment-actions").then((reply) => { setActive(reply?.active || null); setMayComment(reply?.mayComment === true); }).catch(() => {}), [api]);
  useEffect(() => {
    const update = () => setIsVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (!isEnabled) { setActive(null); return undefined; }
    if (!isVisible) return undefined;
    void load();
    const timer = setInterval(load, mayComment ? WATCHFUL_MS : QUIET_MS);
    window.addEventListener(SETTINGS_EVENT, load);
    return () => { clearInterval(timer); window.removeEventListener(SETTINGS_EVENT, load); };
  }, [isEnabled, isVisible, mayComment, load]);
  const isLive = Boolean(active) && isEnabled && isVisible;
  useEffect(() => {
    if (!isLive) return undefined;
    const controller = new AbortController();
    let timer = null;
    const connect = () => {
      const again = () => { if (!controller.signal.aborted) timer = setTimeout(connect, RECONNECT_MS); };
      apiEventStream("/api/comment-actions/stream", { signal: controller.signal, onEvent: (event, payload) => { if (event === "state") setActive(payload.active || null); } }).then(again, again);
    };
    connect();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [isLive]);
  return { active, load };
}
