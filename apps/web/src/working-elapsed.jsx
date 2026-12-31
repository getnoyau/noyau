// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { formatElapsed, turnStart } from "../../../packages/shared/elapsed.js";
import { currentLanguage } from "./i18n.js";

// Live timer for the current turn; resets to zero on each new work turn. Without the server nobody knows whether the agent
// still works: the timer stops on what it showed, and is right again as soon as the link is.
export function WorkingElapsed({ working, lastPromptAt, isLinkLost = false }) {
  const seen = useRef(null);
  const [now, setNow] = useState(Date.now);
  if (working && !seen.current) seen.current = Date.now();
  if (!working) seen.current = null;
  useEffect(() => {
    if (!working || isLinkLost) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [working, isLinkLost]);
  if (!working) return null;
  const since = turnStart(lastPromptAt, seen.current, now);
  return <span className="ny-working-elapsed" role="timer">{formatElapsed(now - since, currentLanguage())}</span>;
}
