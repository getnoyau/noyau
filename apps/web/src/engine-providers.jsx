// SPDX-License-Identifier: AGPL-3.0-only
// Registry engines (OpenCode, Cursor, Grok, Kiro, Gemini, Copilot, Pi, custom command):
// choice when creating an agent, installation and connection status.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, LOCALE } from "./i18n.js";
import { SignInModal } from "./sign-in-modal.jsx";
import "./engine-providers.css";
import { PlanBadge } from "./plan-badge.jsx";
import { InfoTip } from "./info-tip.jsx";

// Copied from the server registry (apps/server/engine-registry.js) to show icons without waiting for the network.
export const GENERIC_ASSISTANT_META = {
  opencode: { label: "OpenCode", glyph: "O", color: "slate" },
  cursor: { label: "Cursor", glyph: "Cu", color: "slate" },
  grok: { label: "Grok", glyph: "X", color: "slate" },
  kiro: { label: "Kiro", glyph: "K", color: "violet" },
  gemini: { label: "Gemini CLI", glyph: "Ge", color: "blue" },
  copilot: { label: "GitHub Copilot", glyph: "GH", color: "slate" },
  pi: { label: "Pi", glyph: "π", color: "green" },
  freehand: { label: "Freehand", glyph: "F", color: "orange" },
  acp: { label: tr("engine.acpAgent"), glyph: "⇄", color: "violet" },
  custom: { label: tr("engine.customCommand"), glyph: "{}", color: "blue" },
};
// Engines launched with a typed command (executable + arguments).
export const COMMAND_ASSISTANTS = ["acp", "custom"];

const authLabel = (auth) => (auth?.state === "connected" ? tr("common.connected") : auth?.state === "disconnected" ? tr("engine.signNotDetected") : tr("engine.signUnknown"));

export function useEngineRegistry(api) {
  const [registry, setRegistry] = useState(null);
  const load = () => api("/api/engine-registry").then(setRegistry).catch(() => setRegistry({ engines: [], canInstall: false }));
  useEffect(() => {
    load();
    window.addEventListener("noyau:engines-changed", load);
    return () => window.removeEventListener("noyau:engines-changed", load);
  }, []);
  return [registry, load];
}

export function registryEngine(registry, id) {
  return registry?.engines?.find((engine) => engine.id === id) || null;
}

// "All permissions" checkbox: legacy flag for Claude/Codex/Antigravity, registry flag otherwise; null = unsupported.
export function yoloFlagFor(assistant, registry, label) {
  if (assistant === "shell") return null;
  if (assistant === "codex") return tr("engine.codexYolo");
  if (!GENERIC_ASSISTANT_META[assistant]) return `${label} --dangerously-skip-permissions`;
  const engine = registryEngine(registry, assistant);
  return engine?.yoloFlag ? `${engine.label} ${engine.yoloFlag}` : null;
}

function useInstaller(api, reload) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  async function run(engine, action) {
    setBusy(`${action}-${engine.id}`); setNote("");
    try {
      const result = await api(`/api/engine-registry/${encodeURIComponent(engine.id)}/${action}`, { method: "POST", body: "{}" });
      if (action === "install") setNote(result.changed ? tr("engine.installed2", engine.label, result.version || "") : tr("engine.alreadyUpDate", engine.label));
    } catch (reason) { setNote(reason.message); }
    finally { setBusy(""); await reload(); if (action === "install") window.dispatchEvent(new Event("noyau:engines-changed")); }
  }
  return { busy, note, setNote, run };
}

function EngineStatus({ engine }) {
  if (engine.id === "acp") return <small>{tr("engine.anyAcpAgentInstalledServer")}</small>;
  if (engine.custom) return <small>{tr("engine.anyInteractiveCliInstalledServer")}</small>;
  if (!engine.installed) return <small>{tr("common.notInstalled")}{engine.installLabel ? ` · ${tr(engine.installLabel)}` : ""}</small>;
  return <small>{[engine.version, engine.available ? `→ ${engine.latest}` : null, authLabel(engine.auth), engine.auth?.via].filter(Boolean).join(" · ")}</small>;
}

// Extra engines in "New agent": selectable once installed.
export function MoreEnginesChoice({ api, registry, reload, assistant, onSelect, AgentIcon }) {
  const { busy, note, run } = useInstaller(api, reload);
  const [signing, setSigning] = useState(null);
  const engines = (registry?.engines || []).filter((engine) => !engine.builtin && !engine.adminDisabled);
  const selected = GENERIC_ASSISTANT_META[assistant] ? registryEngine(registry, assistant) : null;
  return <details className="more-engines" open={Boolean(selected)}>
    <summary><AppIcon name="chevron" size={14}/><span>{tr("engine.moreEngines")}</span>{(selected || engines.length > 0) && <small>{selected ? selected.label : trCount(engines.length, "engine.engine", "engine.engines")}</small>}</summary>
    {!registry && <small role="status">{tr("engine.loadingEngines")}</small>}
    <div className="more-engines-list">{engines.map((engine) => <div className={`more-engine ${assistant === engine.id ? "selected" : ""}`} key={engine.id}>
      <button type="button" className="more-engine-pick" disabled={!engine.installed} onClick={() => onSelect(engine.id)} title={engine.installed ? engine.label : tr("common.isntInstalledPc", engine.label)}>
        <AgentIcon assistant={engine.id} small /><span><b>{engine.label}</b><EngineStatus engine={engine} /></span>
      </button>
      {!engine.custom && !engine.installed && registry.canInstall && engine.installable && <button type="button" className="ghost" disabled={Boolean(busy) || engine.installing} onClick={() => run(engine, "install")}>{busy === `install-${engine.id}` || engine.installing ? tr("common.installing") : tr("common.install")}</button>}
      {engine.installed && engine.auth?.state === "disconnected" && engine.loginCommand && <button type="button" className="primary" onClick={() => setSigning(engine)}>{tr("common.sign")}</button>}
    </div>)}</div>
    {selected?.note && <small className="form-hint">{tr(selected.note)}</small>}
    {selected && !selected.custom && selected.capabilities && !selected.capabilities.resume && <small className="form-hint">{tr("engine.engineCannotResumeConversationRestart")}</small>}
    {note && <small role="status">{note}</small>}
    {signing && <SignInModal api={api} engine={signing.id} name={signing.label} onClose={() => setSigning(null)} onConnected={() => { void reload(); window.dispatchEvent(new Event("noyau:engines-changed")); }}/>}
  </details>;
}

// Literal executable and arguments: nothing goes through a shell.
export function CustomCommandFields({ value, onChange, acp = false }) {
  return <div className="custom-command-fields">
    <label htmlFor="custom-command">{tr("engine.executable")}</label>
    <input id="custom-command" value={value.command} onChange={(event) => onChange({ ...value, command: event.target.value })} placeholder={acp ? tr("engine.eGGeminiOpencodeUsr") : tr("engine.eGAiderUsrLocal")} autoComplete="off" spellCheck="false" />
    <label htmlFor="custom-args">{tr("engine.arguments")}{" "}<small className="label-optional">{tr("engine.onePerLineOptional")}</small></label>
    <textarea id="custom-args" rows={3} value={value.args} onChange={(event) => onChange({ ...value, args: event.target.value })} placeholder={acp ? "--experimental-acp" : "--model\nsonnet"} spellCheck="false" />
    <p className="form-hint">{acp ? tr("engine.commandStartsAgentAcpMode") : tr("engine.runAgentsTerminalWithoutShell")}</p>
  </div>;
}

const formatCost = (amount, currency) => new Intl.NumberFormat(LOCALE, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);

// Usage reported by the ACP agents themselves (tokens, cost); nothing is estimated.
function AcpUsage({ rows }) {
  if (!rows?.length) return null;
  return <div className="acp-usage">
    <b>{tr("engine.acpAgentUsage")}<InfoTip>{tr("engine.figuresReportedEachAgentOver")}</InfoTip></b>
    {rows.map((row) => <div className="engine-row" key={row.agent}>
      <div><b>{row.agent}</b><small>{[trCount(row.agents, "engine.agent", "common.agents3"), row.tokens ? tr("common.tokens2", new Intl.NumberFormat().format(row.tokens)) : null, ...Object.entries(row.costs || {}).map(([currency, amount]) => formatCost(amount, currency))].filter(Boolean).join(" · ")}</small></div>
    </div>)}
  </div>;
}

// Settings: status, installation, update and sign-in for each registry engine.
export function EngineProvidersSettings({ api }) {
  const [registry, reload] = useEngineRegistry(api);
  const { busy, note, run } = useInstaller(api, reload);
  const [signing, setSigning] = useState(null);
  const engines = (registry?.engines || []).filter((engine) => !engine.builtin && !engine.custom);
  // Not-installed engines (most of the list) stay behind one disclosure; an installing one stays visible.
  const shown = engines.filter((engine) => engine.installed || engine.installing);
  const hidden = engines.filter((engine) => !engine.installed && !engine.installing);
  const renderEngine = (engine) => <div className="engine-row" key={engine.id}>
      <div><b>{engine.label}<PlanBadge plan={engine.auth?.state === "connected" ? engine.auth.plan : null} provider={engine.id}/></b><EngineStatus engine={engine} />{engine.error && <small className="engine-error">{engine.error}</small>}</div>
      <div className="engine-row-actions">
        {registry.canInstall && engine.installable && (!engine.installed || engine.available || engine.updatable) && <button type="button" className={!engine.installed || engine.available ? "primary" : "ghost"} disabled={Boolean(busy) || engine.installing} onClick={() => run(engine, "install")}>{busy === `install-${engine.id}` || engine.installing ? tr("common.installing") : !engine.installed ? tr("common.install") : engine.available ? tr("common.update") : tr("engine.reinstallUpdate")}</button>}
        {engine.installed && engine.loginCommand && <button type="button" className={engine.auth?.state === "connected" ? "ghost" : "primary"} onClick={() => setSigning(engine)}>{engine.auth?.state === "connected" ? tr("common.reconnect") : tr("common.sign")}</button>}
        <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => run(engine, "refresh")}>{busy === `refresh-${engine.id}` ? tr("common.verifying") : tr("common.check")}</button>
      </div>
    </div>;
  return <article className="setting-select-row module-settings engine-settings engine-providers-settings"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("engine.otherAgentEngines")}<InfoTip>{tr("engine.noyauDetectsInstallationSignWithout")}</InfoTip></strong>
    <p>{tr("engine.opencodeCursorGrokKiroGemini")}</p>
    <div className="engine-rows">{shown.map(renderEngine)}</div>
    {hidden.length > 0 && <details className="more-engines engine-providers-more">
      <summary><AppIcon name="chevron" size={14}/><span>{trCount(hidden.length, "accounts.moreEngine", "accounts.moreEngines")}</span><small>{tr("common.notInstalled")}</small></summary>
      <div className="engine-rows">{hidden.map(renderEngine)}</div>
    </details>}
    <AcpUsage rows={registry?.acpUsage} />
    {signing && <SignInModal api={api} engine={signing.id} name={signing.label} onClose={() => setSigning(null)} onConnected={() => { void reload(); window.dispatchEvent(new Event("noyau:engines-changed")); }}/>}
    {!registry && <small role="status">{tr("engine.loadingEngines")}</small>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}

const planLine = (item) => `${item.label}${item.from && item.to ? ` ${item.from} → ${item.to}` : ""}`;

// "Update all": every outdated engine, one after another; hovering lists what will change.
export function UpdateAllEngines({ api, onDone }) {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const load = () => api("/api/engines/update-all").then(setPlan).catch(() => setPlan(null));
  useEffect(() => {
    load();
    window.addEventListener("noyau:engines-changed", load);
    return () => window.removeEventListener("noyau:engines-changed", load);
  }, []);
  if (!plan) return null;
  // Partial response (old server, demo): empty lists rather than a crashed screen.
  const update = Array.isArray(plan.update) ? plan.update : [];
  const skipped = Array.isArray(plan.skipped) ? plan.skipped : [];
  const count = update.length;
  const title = [count ? tr("engine.willUpdate", update.map(planLine).join(", ")) : tr("engine.allEnginesUpDate2"), ...skipped.map((item) => `${item.label} : ${tr(item.reason)}`)].join("\n");
  async function run() {
    setBusy(true); setNote("");
    try {
      const result = await api("/api/engines/update-all", { method: "POST", body: "{}" });
      const updated = result?.updated || [], failed = result?.failed || [];
      setNote([
        updated.length ? tr("engine.updated", updated.map((item) => `${item.label} ${item.to || ""}`.trim()).join(", ")) : null,
        ...failed.map((item) => item.error),
        !updated.length && !failed.length ? tr("engine.nothingUpdate") : null,
      ].filter(Boolean).join(" "));
    } catch (reason) { setNote(reason.message); }
    finally { setBusy(false); window.dispatchEvent(new Event("noyau:engines-changed")); onDone?.(); }
  }
  // Nothing to update: the per-engine rows already say so; a disabled button would only repeat it.
  if (!count && !busy && !plan.running && !note) return null;
  return <div className="update-all-engines">
    <button type="button" className={count ? "primary" : "ghost"} disabled={busy || plan.running || !count} title={title} onClick={run}>
      {busy || plan.running ? tr("engine.updatingAllEngines") : count ? tr("engine.updateAll", count) : tr("engine.allEnginesUpDate")}
    </button>
    {count > 0 && !busy && <small>{update.map(planLine).join(" · ")}</small>}
    {note && <small role="status">{note}</small>}
    {(count > 0 || busy) && <small className="form-hint">{tr("engine.runningAgentsKeepTheirVersion")}</small>}
  </div>;
}
