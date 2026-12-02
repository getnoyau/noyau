// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AnsiText } from "./ansi-text.jsx";
import { AppIcon } from "./app-icon.jsx";
import { openDiff } from "./open-diff.js";
import { tr } from "./i18n.js";
import { DISPLAY_LEVELS, summarizeGroup } from "../shared/tool-feed.js";
import "./tool-activity.css";

const LEVEL_KEY = "noyau:conversation-level";
const LEVEL_LABELS = { all: "Tout", failed: "Masquer les réussis", zen: "Zen" };
const LEVEL_HINTS = {
  all: "Afficher chaque commande, lecture et modification de l'agent",
  failed: "Afficher seulement les outils en cours ou en échec",
  zen: "Afficher seulement tes demandes et les réponses finales",
};
const KIND_ICONS = { command: "terminal", edit: "edit", write: "file", read: "file", search: "search", web: "external", browser: "external", agent: "robot", mcp: "code", todo: "list", other: "code" };
const KIND_COUNTS = {
  command: ["{0} commande", "{0} commandes"],
  edit: ["{0} fichier modifié", "{0} fichiers modifiés"],
  read: ["{0} lecture", "{0} lectures"],
  search: ["{0} recherche", "{0} recherches"],
  web: ["{0} recherche web", "{0} recherches web"],
  browser: ["{0} action navigateur", "{0} actions navigateur"],
  agent: ["{0} sous-agent", "{0} sous-agents"],
  mcp: ["{0} outil externe", "{0} outils externes"],
  todo: ["{0} liste de tâches", "{0} listes de tâches"],
  other: ["{0} autre outil", "{0} autres outils"],
};

export const summaryParts = (summary) => summary.parts.map((part) => tr(KIND_COUNTS[part.kind]?.[part.count > 1 ? 1 : 0] || "{0} outils", part.count));

// Niveau d'affichage propre à chaque appareil (un téléphone peut rester en Zen, l'ordinateur en Tout).
export function useDisplayLevel() {
  const [level, setLevel] = useState(() => { try { const saved = localStorage.getItem(LEVEL_KEY); return DISPLAY_LEVELS.includes(saved) ? saved : "all"; } catch { return "all"; } });
  const change = (next) => { setLevel(next); try { localStorage.setItem(LEVEL_KEY, next); } catch { /* stockage indisponible : réglage de la session */ } };
  return [level, change];
}

export function DisplayLevelPicker({ level, onChange }) {
  return <div className="tool-level" role="radiogroup" aria-label={tr("Niveau de détail du fil")}>
    {DISPLAY_LEVELS.map((value) => <button key={value} type="button" role="radio" aria-checked={level === value} className={level === value ? "on" : ""} title={tr(LEVEL_HINTS[value])} onClick={() => onChange(value)}>{tr(LEVEL_LABELS[value])}</button>)}
  </div>;
}

function duration(call) {
  if (!call.at || !call.endedAt) return "";
  const seconds = Math.max(0, Math.round((call.endedAt - call.at) / 1000));
  if (seconds < 1) return "";
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60 ? `${seconds % 60} s` : ""}`.trim();
}

function StatusMark({ call }) {
  if (call.status === "running") return <span className="tool-status running" title={tr("En cours")}><i aria-hidden="true"/><span className="tool-sr">{tr("En cours")}</span></span>;
  if (call.status === "background") return <span className="tool-status background">{tr("en arrière-plan")}</span>;
  if (call.status === "interrupted") return <span className="tool-status error">{tr("interrompu")}</span>;
  if (call.status === "error") return <span className="tool-status error">{call.exitCode !== null && call.exitCode !== undefined ? tr("échec · code {0}", call.exitCode) : tr("échec")}</span>;
  return <span className="tool-status ok" title={call.exitCode !== null && call.exitCode !== undefined ? tr("Terminé · code {0}", call.exitCode) : tr("Terminé")}>{duration(call)}</span>;
}

export function DiffView({ diffs, sessionId }) {
  return <div className="tool-diff">
    {diffs.map((diff, index) => <figure key={`${diff.path}-${index}`}>
      <figcaption>{sessionId ? <button type="button" className="tool-open-git" title={tr("Ouvrir dans le panneau Git")} onClick={() => openDiff(sessionId, { path: diff.path })}>{diff.path}</button> : diff.path}</figcaption>
      <pre>{diff.lines.map((line, row) => <span key={row} className={line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : ""}>{line}{"\n"}</span>)}</pre>
      {diff.truncated && <small>{tr("Diff tronqué")}</small>}
    </figure>)}
  </div>;
}

function ToolRow({ call, api, sessionId, live }) {
  const [open, setOpen] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [detail, setDetail] = useState(null);
  const [failed, setFailed] = useState("");
  const loaded = useRef("");
  const version = `${call.id}|${call.status}|${call.endedAt || ""}`;
  useEffect(() => {
    if (!open || loaded.current === version) return undefined;
    let alive = true;
    loaded.current = version;
    api(`/api/sessions/${encodeURIComponent(sessionId)}/tool-call/${encodeURIComponent(call.id)}`)
      .then((result) => { if (alive) { setDetail(result); setFailed(""); } })
      .catch(() => { if (alive) { setFailed(tr("Détail indisponible")); loaded.current = ""; } });
    return () => { alive = false; };
  }, [open, version, api, sessionId, call.id]);
  const toggleDiff = (event) => { event.stopPropagation(); setOpen(true); setShowDiff((value) => !value); };
  const changes = call.changes || [];
  return <li className={`tool-row ${call.status}`}>
    <div className="tool-row-head">
      <button type="button" className="tool-row-main" aria-expanded={open} onClick={() => setOpen((value) => !value)} title={call.detail || call.title}>
        <AppIcon name={KIND_ICONS[call.kind] || "code"} size={13}/>
        <span className="tool-title">{call.kind === "command" ? <code>{call.title}</code> : call.title}</span>
        {changes.length > 0 && <span className="tool-changes">{changes.reduce((sum, item) => sum + item.added, 0) > 0 && <b className="add">+{changes.reduce((sum, item) => sum + item.added, 0)}</b>}{changes.reduce((sum, item) => sum + item.removed, 0) > 0 && <b className="del">−{changes.reduce((sum, item) => sum + item.removed, 0)}</b>}</span>}
        <StatusMark call={call}/>
      </button>
      {call.hasDiff && <button type="button" className={`tool-diff-btn${showDiff ? " on" : ""}`} onClick={toggleDiff}>{showDiff ? tr("Masquer le diff") : tr("Voir le diff")}</button>}
      {changes.length > 0 && <button type="button" className="tool-diff-btn tool-open-git-btn" aria-label={tr("Ouvrir dans le panneau Git")} title={tr("Ouvrir dans le panneau Git")} onClick={(event) => { event.stopPropagation(); openDiff(sessionId, { path: changes[0].path }); }}><AppIcon name="external" size={12}/></button>}
    </div>
    {call.steps?.length > 0 && <ul className="tool-steps">{call.steps.map((step, index) => <li key={index}><AppIcon name={KIND_ICONS[step.kind] || "code"} size={11}/><code>{step.title}</code></li>)}</ul>}
    {call.status === "running" && live && <pre className="tool-live" aria-label={tr("Sortie en direct")}><AnsiText text={live}/></pre>}
    {open && <div className="tool-detail">
      {failed && <p className="tool-error">{failed}</p>}
      {!detail && !failed && <p className="tool-muted">{tr("Chargement…")}</p>}
      {detail && <>
        {detail.command ? <pre className="tool-input"><span aria-hidden="true">$ </span>{detail.command}</pre> : detail.input && detail.input !== "{}" && <details className="tool-input-raw"><summary>{tr("Entrée")}</summary><pre>{detail.input}</pre></details>}
        {detail.detail && detail.kind !== "command" && !(showDiff && detail.diffs?.length) && <p className="tool-path">{detail.detail}</p>}
        {showDiff && detail.diffs?.length > 0 && <DiffView diffs={detail.diffs} sessionId={sessionId}/>}
        {detail.output ? <pre className={`tool-output${detail.status === "error" ? " error" : ""}`}><AnsiText text={detail.output}/></pre> : detail.status !== "running" && !detail.diffs?.length && <p className="tool-muted">{tr("Aucune sortie")}</p>}
        {detail.exitCode !== null && detail.exitCode !== undefined && detail.status !== "error" && <p className="tool-muted">{tr("Code de sortie {0}", detail.exitCode)}</p>}
      </>}
    </div>}
  </li>;
}

// Groupe d'appels consécutifs : une ligne de résumé, dépliable.
export function ToolGroup({ calls, api, sessionId, live, chatId, expanded }) {
  const summary = summarizeGroup(calls);
  const [openState, setOpen] = useState(() => summary.running > 0 || (summary.failed > 0 && calls.length <= 6));
  const open = expanded ?? openState;
  const last = calls[calls.length - 1];
  // Replié, le groupe montre quand même l'appel en cours.
  const shown = open ? calls : calls.filter((call) => call.status === "running").slice(-1);
  return <section className={`tool-group${summary.failed ? " has-error" : ""}${summary.running ? " is-running" : ""}`} data-chat-id={chatId} aria-label={tr("Activité de l'agent")}>
    <button type="button" className="tool-group-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span className="tool-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
      <span className="tool-summary">{summaryParts(summary).join(" · ")}</span>
      {summary.failed > 0 && <span className="tool-status error">{tr(summary.failed > 1 ? "{0} échecs" : "{0} échec", summary.failed)}</span>}
      {summary.running > 0 && <span className="tool-status running"><i aria-hidden="true"/></span>}
      {!open && !summary.running && last?.title && <span className="tool-last">{last.title}</span>}
    </button>
    {shown.length > 0 && <ul className="tool-rows">{shown.map((call) => <ToolRow key={call.id} call={call} api={api} sessionId={sessionId} live={call === last ? live : ""}/>)}</ul>}
  </section>;
}
