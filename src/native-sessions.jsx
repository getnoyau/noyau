// SPDX-License-Identifier: AGPL-3.0-only
// Réglages : conversations Claude Code, Codex et Pi ouvertes hors de Noyau, reprises dans un agent Noyau.
import React, { useMemo, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, LOCALE } from "./i18n.js";
import "./native-sessions.css";

const SHOWN = 40;
const when = (iso) => new Intl.DateTimeFormat(LOCALE, { dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
const shortPath = (cwd) => String(cwd).replace(/^\/home\/[^/]+/, "~");

export function NativeSessionsImport({ api }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [source, setSource] = useState("all");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  async function load() {
    setLoading(true); setNote("");
    try { setData(await api("/api/native-sessions")); }
    catch (reason) { setNote(reason.message); }
    finally { setLoading(false); }
  }
  async function resume(row) {
    setBusy(`${row.source}:${row.id}`); setNote("");
    try {
      const { session } = await api("/api/native-sessions/import", { method: "POST", body: JSON.stringify({ source: row.source, id: row.id }) });
      setData((current) => current && { ...current, sessions: current.sessions.filter((item) => item !== row) });
      setNote(tr("Agent « {0} » créé : il reprend la conversation.", session?.name || row.title));
      if (session?.id) window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: "dashboard", session: session.id } }));
    } catch (reason) { setNote(reason.message); }
    finally { setBusy(""); }
  }
  const installed = Object.fromEntries((data?.sources || []).map((item) => [item.id, item.installed]));
  const labels = Object.fromEntries((data?.sources || []).map((item) => [item.id, item.label]));
  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (data?.sessions || []).filter((row) => (source === "all" || row.source === source) && (!needle || `${row.title} ${row.cwd}`.toLowerCase().includes(needle)));
  }, [data, filter, source]);
  return <article className="setting-select-row module-settings engine-settings native-sessions"><span className="setting-symbol"><AppIcon name="archive"/></span><div>
    <strong>{tr("Conversations existantes")}</strong>
    <p>{tr("Conversations Claude Code, Codex et Pi des 30 derniers jours ouvertes hors de Noyau. « Reprendre » crée un agent qui continue la même conversation, dans son dossier d'origine.")}</p>
    {!data && <button type="button" className="ghost" disabled={loading} onClick={load}>{loading ? tr("Recherche…") : tr("Chercher les conversations")}</button>}
    {data && <>
      <div className="native-sessions-filters">
        <select aria-label={tr("Moteur")} value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="all">{tr("Tous les moteurs")}</option>
          {data.sources.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={tr("Filtrer par texte ou dossier")} aria-label={tr("Filtrer par texte ou dossier")} />
        <button type="button" className="ghost" disabled={loading} onClick={load}>{loading ? tr("Recherche…") : tr("Actualiser")}</button>
      </div>
      {!rows.length && <small>{tr("Aucune conversation à reprendre.")}</small>}
      <div className="engine-rows native-sessions-list">{rows.slice(0, SHOWN).map((row) => <div className="engine-row" key={`${row.source}:${row.id}`}>
        <div><b>{row.title || tr("(sans titre)")}</b><small>{[labels[row.source], shortPath(row.cwd), when(row.updatedAt), trCount(row.messages, "{0} message", "{0} messages")].join(" · ")}</small></div>
        <div className="engine-row-actions">
          <button type="button" className="ghost" disabled={Boolean(busy) || !installed[row.source]} title={installed[row.source] ? "" : tr("{0} n'est pas installé sur ce PC", labels[row.source])} onClick={() => resume(row)}>{busy === `${row.source}:${row.id}` ? tr("Création…") : tr("Reprendre")}</button>
        </div>
      </div>)}</div>
      {rows.length > SHOWN && <small>{tr("{0} autres : affine le filtre.", rows.length - SHOWN)}</small>}
    </>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}
