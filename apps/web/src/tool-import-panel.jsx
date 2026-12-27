// SPDX-License-Identifier: AGPL-3.0-only
import React, { useMemo, useState } from "react";
import { tr, trCount, trKey } from "./i18n.js";
import { openSettingsSection } from "./shell/settings-sections.jsx";
import { SkillRightsDialog, leftOutText } from "./skill-rights.jsx";
import "./tool-import-panel.css";

// "Import from another tool": scan this machine for Timon, T3 Code, Claude Code and Codex, check what to bring, import, summary.
// Used by the setup guide and by Settings. onOpenView(view) switches the main view for the summary links.

const KINDS = [
  ["projects", trKey("common.projects")],
  ["agents", trKey("common.agents")],
  ["mcpServers", trKey("toolImport.mcpServers")],
  ["skills", trKey("common.skills")],
  ["automations", trKey("common.automations")],
];
const STATUS = { new: trKey("toolImport.statusNew"), exists: trKey("toolImport.statusExists"), conflict: trKey("toolImport.statusConflict") };
const REASONS = {
  native: trKey("toolImport.reasonNative"), secret: trKey("toolImport.reasonSecret"), signIn: trKey("toolImport.reasonSignIn"),
  history: trKey("toolImport.reasonHistory"), noMatch: trKey("toolImport.reasonNoMatch"), webhook: trKey("toolImport.reasonWebhook"),
};

function openKind(kind, onOpenView) {
  if (kind === "projects") onOpenView?.("projects");
  else if (kind === "agents") onOpenView?.("dashboard");
  else if (kind === "skills") window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: "global" } }));
  else { openSettingsSection(kind === "automations" ? "automations" : "api"); onOpenView?.("settings"); }
}

function ToolCard({ tool }) {
  const counts = KINDS.filter(([kind]) => tool.counts[kind] > 0);
  return <article className="nyim-tool" data-testid={`tool-import-tool-${tool.tool}`}>
    <header><strong>{tool.label}</strong><small title={tool.root}>{tool.root}</small></header>
    <p className="nyim-counts">
      {counts.length ? counts.map(([kind, label]) => <span key={kind} className="nyim-chip">{tool.counts[kind]} {tr(label)}</span>) : <span className="nyim-muted">{tr("toolImport.nothingToImport")}</span>}
    </p>
    {(tool.reconnect.length > 0 || tool.notImported.length > 0) && <details className="nyim-left">
      <summary>{tr("toolImport.leftBehind", tool.reconnect.length, tool.notImported.length)}</summary>
      <ul>
        {tool.reconnect.map((item) => <li key={`r-${item.key}`}><b>{item.label}</b><small>{tr(REASONS[item.reason] || REASONS.secret)}</small></li>)}
        {tool.notImported.map((item) => <li key={`n-${item.key}`}><b>{item.label}</b><small>{tr(REASONS[item.reason] || REASONS.noMatch)}</small></li>)}
      </ul>
    </details>}
  </article>;
}

export default function ToolImportPanel({ api, onOpenView, autoScan = false }) {
  const [state, setState] = useState(autoScan ? "loading" : "idle");
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  async function scan() {
    setState("loading"); setError(""); setResult(null);
    try {
      const data = await api("/api/admin/import/tools");
      setPreview(data);
      setSelected(new Set(data.items.filter((item) => item.selected).map((item) => item.id)));
      setState("preview");
    } catch (failure) {
      setError(failure.message || tr("toolImport.scanFailed"));
      setState("idle");
    }
  }
  React.useEffect(() => { if (autoScan) void scan(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [rightsQuestion, setRightsQuestion] = useState(null);
  async function apply(rights = "") {
    setState("importing"); setError(""); setRightsQuestion(null);
    try {
      const data = await api("/api/admin/import/tools/apply", { method: "POST", body: JSON.stringify({ ids: [...selected], ...(rights ? { rights } : {}) }) });
      setResult(data);
      setState("done");
    } catch (failure) {
      if (failure.body?.code === "skill-rights") setRightsQuestion(failure.body.skills);
      else setError(failure.message || tr("toolImport.importFailed"));
      setState("preview");
    }
  }

  const groups = useMemo(() => KINDS.map(([kind, label]) => [kind, label, (preview?.items || []).filter((item) => item.kind === kind)]).filter(([, , items]) => items.length), [preview]);
  const toggle = (id) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAll = (items, on) => setSelected((current) => { const next = new Set(current); for (const item of items) if (item.status !== "exists") { if (on) next.add(item.id); else next.delete(item.id); } return next; });

  if (state === "idle" || state === "loading") {
    return <div className="nyim" data-testid="tool-import">
      <p className="nyim-lead">{tr("toolImport.lead")}</p>
      {error && <p className="nyim-error" role="alert">{error}</p>}
      <div className="nyim-actions">
        <button type="button" className="primary" disabled={state === "loading"} onClick={scan} data-testid="tool-import-scan">
          {state === "loading" ? <><span className="nyim-spinner" aria-hidden="true" />{tr("common.scanning")}</> : tr("toolImport.scan")}
        </button>
      </div>
    </div>;
  }

  if (state === "done" && result) {
    const created = KINDS.map(([kind, label]) => [kind, label, result.created.filter((item) => item.kind === kind)]).filter(([, , items]) => items.length);
    return <div className="nyim" data-testid="tool-import-result">
      <p className="nyim-done" role="status">{trCount(result.created.length, "toolImport.importedOne", "toolImport.importedMany")}</p>
      {created.length > 0 && <ul className="nyim-summary">
        {created.map(([kind, label, items]) => <li key={kind}>
          <span><b>{items.length}</b> {tr(label)}</span>
          <small>{items.slice(0, 4).map((item) => item.name).join(", ")}{items.length > 4 ? "…" : ""}</small>
          <button type="button" className="ghost" onClick={() => openKind(kind, onOpenView)}>{tr("toolImport.open")}</button>
        </li>)}
      </ul>}
      {result.created.some((item) => item.kind === "automations") && <p className="nyim-muted">{tr("toolImport.automationsPaused")}</p>}
      {result.skipped.length > 0 && <p className="nyim-muted">{trCount(result.skipped.length, "toolImport.skippedOne", "toolImport.skippedMany")}</p>}
      {result.leftOut?.length > 0 && <p className="nyim-muted">{leftOutText(result.leftOut)}</p>}
      {result.failed.length > 0 && <div className="nyim-error" role="alert">
        <strong>{trCount(result.failed.length, "toolImport.failedOne", "toolImport.failedMany")}</strong>
        <ul>{result.failed.map((item) => <li key={item.id}>{item.name}: {item.error}</li>)}</ul>
      </div>}
      <div className="nyim-actions"><button type="button" className="ghost" onClick={scan}>{tr("toolImport.scanAgain")}</button></div>
    </div>;
  }

  const tools = preview?.tools || [];
  return <div className="nyim" data-testid="tool-import-preview">
    {rightsQuestion && <SkillRightsDialog skills={rightsQuestion} onAnswer={apply} onClose={() => setRightsQuestion(null)} />}
    {error && <p className="nyim-error" role="alert">{error}</p>}
    {!tools.length ? <p className="nyim-muted" data-testid="tool-import-empty">{tr("toolImport.noneFound")}</p> : <>
      <div className="nyim-tools">{tools.map((tool) => <ToolCard key={tool.tool} tool={tool} />)}</div>
      {groups.map(([kind, label, items]) => {
        const open = items.filter((item) => item.status !== "exists");
        const all = open.length > 0 && open.every((item) => selected.has(item.id));
        return <fieldset key={kind} className="nyim-group" data-testid={`tool-import-group-${kind}`}>
          <legend>
            <span>{tr(label)} <small>{items.length}</small></span>
            {open.length > 1 && <button type="button" className="ghost nyim-all" onClick={() => toggleAll(items, !all)}>{all ? tr("toolImport.selectNone") : tr("toolImport.selectAll")}</button>}
          </legend>
          {kind === "agents" && <p className="nyim-muted nyim-hint">{tr("toolImport.agentsHint")}</p>}
          {items.map((item) => <label key={item.id} className={`nyim-row ${item.status}`}>
            <input type="checkbox" checked={item.status !== "exists" && selected.has(item.id)} disabled={item.status === "exists"} onChange={() => toggle(item.id)} />
            <span className="nyim-row-text">
              <b>{item.name}</b>
              {item.detail && <small title={item.detail}>{item.detail}</small>}
              <small className="nyim-sources">{item.sources.join(" · ")}</small>
            </span>
            <span className={`nyim-status ${item.status}`}>{tr(STATUS[item.status])}</span>
          </label>)}
        </fieldset>;
      })}
    </>}
    <div className="nyim-actions nyim-sticky">
      {tools.length > 0 && <button type="button" className="primary" disabled={!selected.size || state === "importing"} onClick={() => apply()} data-testid="tool-import-apply">
        {state === "importing" ? tr("admin.importing") : trCount(selected.size, "toolImport.importOne", "toolImport.importMany")}
      </button>}
      <button type="button" className="ghost" disabled={state === "importing"} onClick={scan}>{tr("toolImport.scanAgain")}</button>
    </div>
  </div>;
}
