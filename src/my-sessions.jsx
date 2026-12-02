// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { compactRelativeTime } from "./shell/relative-time.js";

// Mes appareils connectés : chaque compte voit et ferme ses propres sessions, jamais celles des autres.
const ago = (value) => (value ? compactRelativeTime(value, Date.now(), LOCALE, { now: tr("à l'instant"), minute: tr("min"), hour: tr("h"), day: tr("j") }) : "");

export function MySessions({ api }) {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState("");
  const [armed, setArmed] = useState("");
  const load = useCallback(async () => {
    try { setSessions((await api("/api/auth/sessions"))?.sessions || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  const act = async (key, work) => {
    if (armed !== key) { setArmed(key); return; }
    setArmed(""); setError("");
    try { await work(); await load(); } catch (failure) { setError(failure.message); }
  };
  if (!sessions) return error ? <p className="form-error" role="alert">{error}</p> : null;
  const others = sessions.filter((session) => !session.current);
  return <>
    <article className="nymy-head"><span className="setting-symbol" aria-hidden="true">⌂</span><div><strong>{tr("Appareils connectés")}</strong><small>{others.length === 0 ? tr("Aucun autre appareil n'est connecté à ton compte.") : others.length === 1 ? tr("1 autre appareil est connecté à ton compte.") : tr("{0} autres appareils sont connectés à ton compte.", others.length)}</small></div>
      {others.length > 0 && <button type="button" className={`ghost${armed === "all" ? " danger" : ""}`} onBlur={() => setArmed("")} onClick={() => act("all", () => api("/api/auth/sessions/sign-out-others", { method: "POST" }))}>{armed === "all" ? tr("Confirmer") : tr("Déconnecter les autres")}</button>}
    </article>
    <article className="nymy-row"><ul className="nymy-list">
      {sessions.map((session) => <li key={session.id}>
        <span><strong>{session.device}{session.current && <em>{tr("cet appareil")}</em>}</strong><small>{[session.address, tr("active {0}", ago(session.lastSeenAt)), session.remember ? tr("mémorisée 30 jours") : tr("12 heures")].filter(Boolean).join(" · ")}</small></span>
        {!session.current && <button type="button" className={`ghost${armed === session.id ? " danger" : ""}`} onBlur={() => setArmed("")} onClick={() => act(session.id, () => api(`/api/auth/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" }))}>{armed === session.id ? tr("Fermer ?") : tr("Fermer")}</button>}
      </li>)}
    </ul>
    {error && <p className="form-error" role="alert">{error}</p>}</article>
  </>;
}
