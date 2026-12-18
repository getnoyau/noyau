// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import { QuotaForecast } from "./quota-forecast.jsx";

export function WorkflowsModal({ api, onClose }) {
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await api("/api/workflows");
      setData(result);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  async function startWorkflow(name) {
    setBusy(name);
    try {
      await api(`/api/workflows/${encodeURIComponent(name)}/start`, { method: "POST", body: JSON.stringify({ input: {} }) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function signalRun(runId, choice) {
    setBusy(runId);
    try {
      await api(`/api/workflows/runs/${encodeURIComponent(runId)}/signal`, { method: "POST", body: JSON.stringify({ choice }) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function runAction(runId, action) {
    setBusy(runId);
    try {
      await api(`/api/workflows/runs/${encodeURIComponent(runId)}/${action}`, { method: "POST", body: JSON.stringify({}) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const runs = (data?.runs || []).filter((r) => filter === "all" || r.status === filter);
  const definitions = data?.definitions || [];

  return (
    <Modal onClose={onClose} size="lg" phone="full" className="workflows-modal" title={tr("workflows.durableScriptedWorkflows")}>
      <div style={{ display: "grid", gap: 14 }}>
        {error && <p style={{ color: "var(--ny-state-error)", margin: 0 }}>{error}</p>}
        {!data ? (
          <NoyauLoading compact label={tr("workflows.loadingWorkflows")} />
        ) : (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {[
                ["all", tr("common.all")],
                ["waiting_human", tr("common.review")],
                ["running", tr("common.progress")],
                ["failed", tr("common.failedState")],
              ].map(([key, label]) => (
                <button key={key} type="button" className={`ny-btn ny-btn--${filter === key ? "primary" : "ghost"}`} onClick={() => setFilter(key)}>{label}</button>
              ))}
              <button type="button" className="ny-btn ny-btn--ghost" style={{ marginLeft: "auto" }} onClick={load}><AppIcon name="refresh" size={14} /> {tr("common.refresh")}</button>
            </div>
            <div>
              <h3 style={{ margin: "0 0 8px", fontSize: 13 }}>{tr("workflows.definitionsNoyauWorkflows")}</h3>
              {definitions.length > 0 && <QuotaForecast api={api} agents={1} className="workflows-forecast" />}
              {definitions.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: "var(--ny-text-muted)" }}>{tr("workflows.noMjsJsFilesFound")}</p>
              ) : (
                <div style={{ display: "grid", gap: 6 }}>
                  {definitions.map((def) => (
                    <div key={def.name} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", border: "1px solid var(--ny-border)", borderRadius: 10 }}>
                      <div style={{ flex: 1 }}>
                        <strong>{def.name}</strong> <small style={{ color: "var(--ny-text-muted)" }}>v{def.version}</small>
                        {def.description && <div style={{ fontSize: 12, color: "var(--ny-text-muted)" }}>{def.description}</div>}
                      </div>
                      <button type="button" className="ny-btn ny-btn--primary" disabled={busy === def.name} onClick={() => startWorkflow(def.name)}>{tr("common.launch")}</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 style={{ margin: "0 0 8px", fontSize: 13 }}>{tr("workflows.runs")} ({runs.length})</h3>
              <div style={{ display: "grid", gap: 8 }}>
                {runs.map((run) => (
                  <div key={run.id} style={{ padding: "10px 12px", border: "1px solid var(--ny-border)", borderRadius: 10, display: "grid", gap: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong>{run.title || run.workflow}</strong>
                      <span className="pill">{run.status}</span>
                      <small style={{ color: "var(--ny-text-muted)", marginLeft: "auto" }}>{tr("workflows.checkpointCount", Object.keys(run.checkpoints || {}).length)}</small>
                    </div>
                    {run.pendingAsk && (
                      <div style={{ padding: 8, borderRadius: 8, background: "var(--ny-surface-raised)" }}>
                        <div style={{ marginBottom: 6, fontWeight: 500 }}>{run.pendingAsk.title}</div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {run.pendingAsk.choices.map((c) => {
                            const val = typeof c === "string" ? c : c.value;
                            return <button key={val} type="button" className="ny-btn ny-btn--primary" disabled={busy === run.id} onClick={() => signalRun(run.id, { choice: val })}>{val}</button>;
                          })}
                        </div>
                      </div>
                    )}
                    {run.error && <div style={{ color: "var(--ny-state-error)", fontSize: 12 }}>{run.error}</div>}
                    <div style={{ display: "flex", gap: 6 }}>
                      {["failed", "paused"].includes(run.status) && <button type="button" className="ny-btn ny-btn--ghost" disabled={busy === run.id} onClick={() => runAction(run.id, "resume")}>{tr("common.resume")}</button>}
                      {!["completed", "cancelled"].includes(run.status) && <button type="button" className="ny-btn ny-btn--ghost" disabled={busy === run.id} onClick={() => runAction(run.id, "cancel")}>{tr("common.cancel")}</button>}
                    </div>
                  </div>
                ))}
                {runs.length === 0 && <p style={{ margin: 0, fontSize: 13, color: "var(--ny-text-muted)" }}>{tr("workflows.noRunsRecordedYet")}</p>}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
