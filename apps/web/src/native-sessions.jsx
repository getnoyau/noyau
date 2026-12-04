// SPDX-License-Identifier: AGPL-3.0-only
// Réglages : conversations Claude Code, Codex et Pi ouvertes hors de Noyau, reprises dans un agent Noyau.
import React, { useMemo, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, LOCALE } from "./i18n.js";
import "./native-sessions.css";
import { InfoTip } from "./info-tip.jsx";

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
      setNote(tr("native.agentCreatedPicksUpConversation", session?.name || row.title));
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
    <strong>{tr("native.existingConversations")}<InfoTip>{tr("native.resumeCreatesAgentContinuesSame")}</InfoTip></strong>
    <p>{tr("native.claudeCodeCodexPiOpened")}</p>
    {!data && <button type="button" className="ghost" disabled={loading} onClick={load}>{loading ? tr("native.searching") : tr("native.findConversations")}</button>}
    {data && <>
      <div className="native-sessions-filters">
        <select aria-label={tr("common.engine")} value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="all">{tr("native.allEngines")}</option>
          {data.sources.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={tr("native.filterTextFolder")} aria-label={tr("native.filterTextFolder")} />
        <button type="button" className="ghost" disabled={loading} onClick={load}>{loading ? tr("native.searching") : tr("common.refresh")}</button>
      </div>
      {!rows.length && <small>{tr("native.noConversationResume")}</small>}
      <div className="engine-rows native-sessions-list">{rows.slice(0, SHOWN).map((row) => <div className="engine-row" key={`${row.source}:${row.id}`}>
        <div><b>{row.title || tr("native.untitled")}</b><small>{[labels[row.source], shortPath(row.cwd), when(row.updatedAt), trCount(row.messages, "native.message", "native.messages")].join(" · ")}</small></div>
        <div className="engine-row-actions">
          <button type="button" className="ghost" disabled={Boolean(busy) || !installed[row.source]} title={installed[row.source] ? "" : tr("common.isntInstalledPc", labels[row.source])} onClick={() => resume(row)}>{busy === `${row.source}:${row.id}` ? tr("common.creating") : tr("common.resume")}</button>
        </div>
      </div>)}</div>
      {rows.length > SHOWN && <small>{tr("native.moreNarrowFilter", rows.length - SHOWN)}</small>}
    </>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}
