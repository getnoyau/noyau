// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

// PR proposées après « # » : ouvertes par défaut, toutes dès qu'une recherche est tapée.
export function usePrMentions({ api, sessionId, active, query }) {
  const [prs, setPrs] = useState([]);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const base = `/api/sessions/${encodeURIComponent(sessionId)}/git`;
    const timer = setTimeout(() => {
      api(`${base}/prs?state=${query ? "all" : "open"}&q=${encodeURIComponent(query)}`)
        .then((value) => { if (alive) setPrs((value.prs || []).slice(0, 8)); })
        .catch(() => { if (alive) setPrs([]); });
    }, query ? 200 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [api, sessionId, active, query]);
  return active ? prs : [];
}
