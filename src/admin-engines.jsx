// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useCachedSync } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import "./admin-engines.css";
import { tr } from "./i18n.js";

// Administration > Moteurs : moteurs actifs pour toute l'instance. Ollama a son propre panneau (admin-ollama.jsx).
function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`ny-switch${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><span aria-hidden="true" /></button>;
}

function EngineRow({ engine, busy, onToggle }) {
  const hint = engine.enabled
    ? (engine.detected ? tr("Proposé à la création d'agents") : tr("Activé sans être détecté sur ce PC"))
    : (engine.detected ? tr("Détecté, mais caché partout") : tr("Non détecté"));
  return <article className={`nyeng-engine${engine.enabled ? "" : " off"}`}>
    <div><strong>{tr(engine.label)}</strong><small>{engine.vendor ? `${tr(engine.vendor)} · ` : ""}{hint}</small></div>
    <Switch checked={engine.enabled} disabled={busy} label={tr("Activer {0}", tr(engine.label))} onChange={(enabled) => onToggle(engine, enabled)} />
  </article>;
}

export default function EnginesPanel({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const load = useCallback(async () => {
    try { const next = await api("/api/admin/engines"); if (mounted.current) { setData(next); setError(""); } } catch (failure) { if (mounted.current) setError(failure.message); }
  }, [api]);
  useCachedSync("/api/admin/engines", (next) => { setData(next); setError(""); });
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; }; }, [load]);
  useEffect(() => { const sync = (event) => { if (event.detail?.from === "ollama") void load(); }; window.addEventListener("noyau:engines-changed", sync); return () => window.removeEventListener("noyau:engines-changed", sync); }, [load]);
  const toggle = async (engine, enabled) => {
    setBusy(true); setError("");
    try {
      await api(`/api/admin/engines/${encodeURIComponent(engine.id)}`, { method: "PUT", body: JSON.stringify({ enabled }) });
      await load();
      window.dispatchEvent(new CustomEvent("noyau:engines-changed"));
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <section className="panel nyadm-card nyeng" id="admin-moteurs" aria-label={tr("Moteurs")}>
    <header className="nyadm-head"><div><strong>{tr("Moteurs")}</strong><p>{tr("Moteurs proposés à tous les comptes de cette instance. Un moteur désactivé disparaît de la création d'agents, des sélecteurs et du guide ; ses agents existants restent lisibles.")}</p></div></header>
    {!data && (error ? <p className="nyadm-error" role="alert">{error}</p> : <AdminSkeleton kind="list" count={4} />)}
    {data && <>
      <div className="nyeng-engines">{(data.engines || []).map((engine) => <EngineRow key={engine.id} engine={engine} busy={busy} onToggle={toggle} />)}</div>
      {error && <p className="nyadm-error" role="alert">{error}</p>}
    </>}
  </section>;
}
