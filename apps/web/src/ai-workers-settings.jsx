// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./ai-workers.css";
import { tr, LOCALE, trKey } from "./i18n.js";
import { RefusedSaves, useRefusedSaves, useStillOpen } from "./ui/refused-saves.jsx";
import { Button } from "./ui/button.jsx";
import { SectionActions } from "./shell/section-actions.jsx";
import { keepsStoredKey } from "../../../packages/shared/stored-key.js";

const STATUS = { queued: trKey("api.queued"), running: trKey("common.progress"), done: trKey("toast.done"), failed: trKey("admin.failed"), canceled: trKey("admin.canceled") };
const when = (value) => value ? new Date(value).toLocaleString(LOCALE, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
const blank = { name: "", mode: "ssh", host: "", port: "8790", key: "~/.ssh/id_ed25519", url: "", token: "", rank: "10" };

const addressOf = (form) => (form.mode === "ssh" ? `ssh://${form.host}:${form.port}` : form.url);

function WorkerForm({ initial, onSave, onCancel, refused }) {
  const stillOpen = useStillOpen();
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await onSave({
        id: form.id, name: form.name, rank: Number(form.rank),
        ...(form.mode === "ssh" ? { ssh: { host: form.host, port: Number(form.port), key: form.key }, url: "" } : { url: form.url, ssh: null }),
        ...(form.token ? { token: form.token } : {}),
      });
      refused.settle(form.id || "new");
    } catch (failure) {
      if (stillOpen.current) { setError(failure.message); setBusy(false); }
      else refused.add({ id: form.id || "new", name: form.name, reason: failure.message, secrets: [form.token] });
    }
  }
  return (
    <form className="aiw-form" onSubmit={submit}>
      <div className="aiw-grid">
        <label>{tr("common.name")}<input value={form.name} onChange={set("name")} placeholder="PC GPU" required /></label>
        <label>{tr("ai.preferenceOrder")}<input type="number" value={form.rank} onChange={set("rank")} /></label>
        <label>{tr("common.connection")}<select value={form.mode} onChange={set("mode")}><option value="ssh">{tr("ai.sshTunnelRecommended")}</option><option value="url">{tr("ai.directHttpAddress")}</option></select></label>
        {form.mode === "ssh" ? <>
          <label>{tr("ai.sshHost")}<input value={form.host} onChange={set("host")} placeholder="noyau@192.168.1.50" required /></label>
          <label>{tr("ai.workerPortRemotePc")}<input type="number" value={form.port} onChange={set("port")} /></label>
          <label>{tr("ai.sshKey")}<input value={form.key} onChange={set("key")} /></label>
        </> : <label className="aiw-wide">{tr("common.address")}<input value={form.url} onChange={set("url")} placeholder="http://127.0.0.1:8790" required /></label>}
        <label className="aiw-wide">{form.hasToken ? tr("ai.workerTokenLeaveEmptyKeep") : tr("ai.workerToken")}<input type="password" autoComplete="new-password" value={form.token} onChange={set("token")} placeholder={form.hasToken && !keepsStoredKey(addressOf(initial), addressOf(form)) ? tr("common.keyAgainNewAddress") : ""} /></label>
      </div>
      {error && <p className="aiw-error">{error}</p>}
      <div className="aiw-actions"><button type="button" onClick={onCancel}>{tr("common.cancel")}</button><button className="aiw-primary" disabled={busy}>{tr("common.save")}</button></div>
    </form>
  );
}

export default function AiWorkersSettings({ api }) {
  const [workers, setWorkers] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [editing, setEditing] = useState(null);
  const refused = useRefusedSaves();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [w, j] = await Promise.all([api("/api/ai/workers"), api("/api/ai/jobs")]);
      setWorkers(w.workers || []); setJobs((j.jobs || []).slice(0, 12)); setError("");
    } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); const timer = setInterval(load, 10_000); return () => clearInterval(timer); }, [load]);
  const action = (work) => async () => { try { await work(); await load(); } catch (failure) { setError(failure.message); } };
  const save = async (body) => { await api("/api/ai/workers", { method: "POST", body: JSON.stringify(body) }); setEditing((current) => (current === editing ? null : current)); await load(); };
  const edit = (worker) => setEditing({ ...blank, id: worker.id, name: worker.name, rank: String(worker.rank ?? 10), hasToken: worker.hasToken, ...(worker.ssh ? { mode: "ssh", host: worker.ssh.host, port: String(worker.ssh.port), key: worker.ssh.key } : { mode: "url", url: worker.url || "" }) });

  return (
    <section className="panel aiw">
      {!editing && <SectionActions><Button variant="primary" onClick={() => setEditing(blank)}>{tr("ai.addWorker")}</Button></SectionActions>}
      <RefusedSaves saves={refused} />
      {error && <p className="aiw-error">{error}</p>}
      {editing && <WorkerForm key={editing.id || "new"} initial={editing} refused={refused} onSave={save} onCancel={() => setEditing(null)} />}
      <div className="aiw-list">
        {workers.map((worker) => (
          <article key={worker.id} className={`aiw-worker${worker.enabled ? "" : " disabled"}`}>
            <i className={`aiw-dot ${!worker.enabled ? "off" : worker.online ? (worker.busy ? "busy" : "on") : "down"}`} />
            <div className="aiw-worker-main">
              <strong>{worker.name} <small>#{worker.rank}</small></strong>
              <small>{worker.kind === "agy" ? tr("ai.googleSubscriptionPc") : worker.ssh ? `SSH ${worker.ssh.host} → ${worker.ssh.port}` : worker.url}{!worker.enabled ? ` · ${tr("common.disabled2")}` : worker.online ? (worker.busy ? ` · ${tr("ai.busy")}` : ` · ${tr("common.online")}`) : ` · ${worker.error || tr("ai.offline")}`}</small>
              <div className="aiw-caps">{worker.capabilities.map((capability) => <span key={capability}>{capability}</span>)}</div>
            </div>
            <div className="aiw-actions">
              <button onClick={action(() => api(`/api/ai/workers/${worker.id}/check`, { method: "POST" }))}>{tr("ai.test")}</button>
              <button onClick={action(() => api("/api/ai/workers", { method: "POST", body: JSON.stringify({ id: worker.id, name: worker.name, rank: worker.rank, url: worker.url || "", ssh: worker.ssh, enabled: !worker.enabled }) }))}>{worker.enabled ? tr("common.disable") : tr("common.enable")}</button>
              {worker.kind !== "agy" && <><button onClick={() => edit(worker)}>{tr("common.edit")}</button><button className="danger" onClick={action(() => api(`/api/ai/workers/${worker.id}`, { method: "DELETE" }))}>{tr("common.delete")}</button></>}
            </div>
          </article>
        ))}
      </div>
      <h4 className="aiw-subtitle">{tr("ai.recentJobs")}</h4>
      {jobs.length ? <div className="aiw-jobs">{jobs.map((job) => (
        <div key={job.id} className={`aiw-job ${job.status}`}>
          <time>{when(job.createdAt)}</time>
          <span>{job.capability}</span>
          <span>{[job.agent, job.project].filter(Boolean).join(" · ")}</span>
          <span>{job.workerName || job.waiting || ""}</span>
          <b title={job.error || ""}>{tr(STATUS[job.status] || job.status)}{job.status === "queued" && job.position ? ` #${job.position}` : ""}</b>
          {(job.status === "queued" || job.status === "running") && <button onClick={action(() => api(`/api/ai/jobs/${job.id}/cancel`, { method: "POST" }))}>{tr("common.cancel")}</button>}
        </div>
      ))}</div> : <p className="aiw-empty">{tr("ai.noJobsYet")}</p>}
    </section>
  );
}
