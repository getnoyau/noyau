// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./jump-to-latest.css";

const AWAY_PX = 360;

// Pastille « Aller au dernier message » : visible quand on a remonté le fil, compte ce qui est arrivé depuis.
export function JumpToLatest({ feed, count, working, onJump }) {
  const [away, setAway] = useState(false);
  const seen = useRef(count);
  useEffect(() => {
    const el = feed.current;
    if (!el) return undefined;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setAway(el.scrollHeight - el.scrollTop - el.clientHeight > AWAY_PX));
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    return () => { cancelAnimationFrame(frame); el.removeEventListener("scroll", check); };
  }, [feed]);
  useEffect(() => { if (!away) seen.current = count; }, [away, count]);
  const fresh = away ? Math.max(0, count - seen.current) : 0;
  const label = fresh === 1 ? tr("1 nouveau message") : fresh > 1 ? tr("{0} nouveaux messages", fresh) : tr("Aller au dernier message");
  return <div className={`ny-jump-latest${away ? " shown" : ""}`} aria-hidden={!away}>
    <button type="button" tabIndex={away ? 0 : -1} onClick={onJump}>
      {working && <span className="ny-jump-latest-pulse" aria-hidden="true"/>}
      <span>{label}</span>
      <AppIcon name="arrowUp" size={13}/>
    </button>
  </div>;
}
