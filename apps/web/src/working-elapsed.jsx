// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { formatElapsed, turnStart } from "../../../packages/shared/elapsed.js";
import { currentLanguage } from "./i18n.js";

// Minuteur vivant du tour en cours ; repart à zéro à chaque nouveau tour de travail.
export function WorkingElapsed({ working, lastPromptAt }) {
  const seen = useRef(null);
  const [now, setNow] = useState(Date.now);
  if (working && !seen.current) seen.current = Date.now();
  if (!working) seen.current = null;
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [working]);
  if (!working) return null;
  const since = turnStart(lastPromptAt, seen.current, now);
  return <span className="ny-working-elapsed" role="timer">{formatElapsed(now - since, currentLanguage())}</span>;
}
