// SPDX-License-Identifier: AGPL-3.0-only
// "Chrome for agents": this computer's Chrome (Noyau for Chrome) and each engine's own Chrome tool, live, with the fix
// for what is missing. Used by Settings and by the playbooks that work in the founder's Chrome.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { EngineMark } from "./engine-mark.jsx";
import { tr } from "./i18n.js";

export const CHROME_EXTENSION_GUIDE_URL = "https://getnoyau.com/docs/chrome-extension/";
const POLL_MS = 5000;
const ENGINE_LABELS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

// Settings > Chrome for agents, from anywhere (a playbook's prerequisite).
export function openChromeSettings() {
  window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: "/?view=settings&section=chrome" } }));
}

export function useChromeAgents(api, { enabled = true, pollMs = POLL_MS } = {}) {
  const [status, setStatus] = useState(null);
  const load = useCallback(() => api("/api/chrome-agents").then(setStatus).catch(() => {}), [api]);
  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    if (!pollMs) return undefined;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, pollMs);
    return () => clearInterval(timer);
  }, [enabled, pollMs, load]);
  return { status, reload: load };
}

function StatusDot({ ok }) {
  return <span className={`nyca-dot ${ok ? "is-ok" : "is-missing"}`} aria-hidden="true" />;
}

export function ChromeAgentsPanel({ api }) {
  const { status, reload } = useChromeAgents(api);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function configure(id) {
    setBusy(id); setError("");
    try { await api(`/api/chrome-agents/${encodeURIComponent(id)}`, { method: "POST" }); await reload(); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }
  if (!status) return <div className="nyca nyca-skeleton" aria-busy="true" />;
  const chrome = status.chrome || {};
  const names = (chrome.browsers || []).map((browser) => browser.name).filter(Boolean);
  return <div className="nyca" data-testid="chrome-agents">
    <div className="nyca-row" data-testid="chrome-agents-noyau" data-ready={chrome.paired ? "yes" : "no"}>
      <span className="nyca-icon"><AppIcon name="globe" size={16} /></span>
      <span className="nyca-text">
        <strong>{tr("chromeAgents.noyauForChrome")}</strong>
        <small><StatusDot ok={chrome.paired} />{chrome.paired ? (names.join(", ") || tr("chromeAgents.connected")) + (chrome.online ? "" : ` · ${tr("chromeAgents.asleep")}`) : tr("chromeAgents.notConnected")}</small>
      </span>
      {!chrome.paired && <span className="nyca-actions">
        <a className="nya-ghost" href={CHROME_EXTENSION_GUIDE_URL} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("chromeAgents.install")}</a>
      </span>}
    </div>
    {(status.engines || []).map((engine) => <div key={engine.id} className="nyca-row" data-testid={`chrome-agents-${engine.id}`} data-ready={engine.ready ? "yes" : "no"}>
      <EngineMark id={engine.id} label={ENGINE_LABELS[engine.id]} size={18} />
      <span className="nyca-text">
        <strong>{ENGINE_LABELS[engine.id] || engine.id}</strong>
        <small><StatusDot ok={engine.ready} />{engine.ready ? engine.via : tr("chromeAgents.noChromeTool")}</small>
      </span>
      {engine.action?.kind === "link" && <span className="nyca-actions"><a className="nya-ghost" href={engine.action.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("chromeAgents.install")}</a></span>}
      {engine.action?.kind === "configure" && <span className="nyca-actions"><button type="button" className="nya-primary" disabled={busy === engine.id} onClick={() => configure(engine.id)}>{busy === engine.id ? tr("common.preparing") : tr("chromeAgents.configure")}</button></span>}
    </div>)}
    {error && <p className="nya-error" role="alert">{error}</p>}
  </div>;
}
