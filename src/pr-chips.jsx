// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { ChecksDot } from "./git-pr.jsx";
import { openDiff } from "./open-diff.js";
import { tr } from "./i18n.js";

import "./pr-chips.css";

const STATE = { OPEN: "ouverte", MERGED: "fusionnée", CLOSED: "fermée" };

// PR liées au fil, à côté du sous-titre de l'en-tête : un clic ouvre l'onglet PR du panneau Git.
// The face carries the pill look so the button itself can grow into a 40 px touch target on phone.
export function PrChips({ api, sessionId }) {
  const [links, setLinks] = useState([]);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      api(`/api/sessions/${encodeURIComponent(sessionId)}/git/state`).then((value) => { if (alive) setLinks(Array.isArray(value?.links) ? value.links : []); }).catch(() => {});
    };
    setLinks([]);
    load();
    const timer = setInterval(load, 90_000);
    return () => { alive = false; clearInterval(timer); };
  }, [api, sessionId]);
  if (!links.length) return null;
  return <span className="ny-sub-prs">
    {links.slice(0, 3).map((link) => {
      const state = String(link.state || "OPEN").toUpperCase();
      return <button key={link.number} type="button" className={`ny-pr-chip ${state.toLowerCase()}`}
        title={tr("PR #{0} {1} : {2}", link.number, tr(STATE[state] || "ouverte"), link.title || "")}
        aria-label={tr("Ouvrir la PR #{0} dans le panneau Git", link.number)}
        onClick={() => openDiff(sessionId, { tab: "prs", pr: link.number })}>
        <span className="ny-pr-chip-face"><ChecksDot checks={link.snapshot?.checks}/>#{link.number}</span>
      </button>;
    })}
    {links.length > 3 && <small className="ny-pr-more">+{links.length - 3}</small>}
    {links.length > 1 && <small className="ny-pr-more-phone" aria-hidden="true">+{links.length - 1}</small>}
  </span>;
}
