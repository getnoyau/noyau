// SPDX-License-Identifier: AGPL-3.0-only
// What a person is told of a cut link. Only words and colour: reconnecting, sending and resending never wait for this.
import { useEffect, useState } from "react";

export const QUIET_MS = 10_000;
// By then the page-wide check (server-link.js) has given its verdict too: 10 s between questions, then 12 s and 3 failures.
export const ALARM_AFTER_MS = 30_000;
const TICK_MS = 500;
// A tick this late means the page was frozen or in the background: that time says nothing about the link.
const FROZEN_MS = 4_000;

/** Counts only the time a cut lasted under the eyes of the person. tick() returns "", "waiting" or "lost". */
export function createLinkNotice({ downSinceMs, now = Date.now, isHidden = () => document.hidden }) {
  let startMs = downSinceMs;
  let tickedAtMs = now();
  return {
    tick() {
      const atMs = now();
      if (isHidden() || atMs - tickedAtMs > FROZEN_MS) startMs = atMs;
      tickedAtMs = atMs;
      const downForMs = atMs - startMs;
      if (downForMs < QUIET_MS) return "";
      return downForMs < ALARM_AFTER_MS ? "waiting" : "lost";
    },
  };
}

/** downSinceMs: null while the link is open. hasUnsent: something the person sent cannot leave, so the calm word is not enough. */
export function useLinkNotice(downSinceMs, hasUnsent = false) {
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!downSinceMs) return undefined;
    const link = createLinkNotice({ downSinceMs });
    const look = () => setNotice(link.tick());
    look();
    const timer = setInterval(look, TICK_MS);
    return () => { clearInterval(timer); setNotice(""); };
  }, [downSinceMs]);
  if (!downSinceMs || !notice) return "";
  return hasUnsent ? "lost" : notice;
}
