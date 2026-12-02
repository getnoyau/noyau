// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./ai-workers.css";
import { tr, LOCALE } from "./i18n.js";

const STATUS = { queued: "En file", running: "En cours", done: "Terminé", failed: "Échec", canceled: "Annulé" };
const when = (value) => value ? new Date(value).toLocaleString(LOCALE, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
const blank = { name: "", mode: "ssh", host: "", port: "8790", key: "~/.ssh/id_ed25519", url: "", token: "", rank: "10" };

function WorkerForm({ initial, onSave, onCancel }) {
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
    } catch (failure) { setError(failure.message); setBusy(false); }
  }
  return (
    <form className="aiw-form" onSubmit={submit}>
      <div className="aiw-grid">
        <label>{tr("Nom")}<input value={form.name} onChange={set("name")} placeholder="PC GPU" required /></label>
        <label>{tr("Ordre de préférence")}<input type="number" value={form.rank} onChange={set("rank")} /></label>
        <label>{tr("Connexion")}<select value={form.mode} onChange={set("mode")}><option value="ssh">{tr("Tunnel SSH (recommandé)")}</option><option value="url">{tr("Adresse HTTP directe")}</option></select></label>
        {form.mode === "ssh" ? <>
          <label>{tr("Hôte SSH")}<input value={form.host} onChange={set("host")} placeholder="noyau@192.168.1.50" required /></label>
          <label>{tr("Port du worker sur ce PC distant")}<input type="number" value={form.port} onChange={set("port")} /></label>
          <label>{tr("Clé SSH")}<input value={form.key} onChange={set("key")} /></label>
        </> : <label className="aiw-wide">{tr("Adresse")}<input value={form.url} onChange={set("url")} placeholder="http://127.0.0.1:8790" required /></label>}
        <label className="aiw-wide">{form.hasToken ? tr("Jeton du worker (laisser vide pour garder l'actuel)") : tr("Jeton du worker")}<input type="password" autoComplete="new-password" value={form.token} onChange={set("token")} /></label>
      </div>
      {error && <p className="aiw-error">{error}</p>}
      <div className="aiw-actions"><button type="button" onClick={onCancel}>{tr("Annuler")}</button><button className="aiw-primary" disabled={busy}>{tr("Enregistrer")}</button></div>
    </form>
  );
}

export default function AiWorkersSettings({ api }) {
  const [workers, setWorkers] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [w, j] = await Promise.all([api("/api/ai/workers"), api("/api/ai/jobs")]);
      setWorkers(w.workers || []); setJobs((j.jobs || []).slice(0, 12)); setError("");
    } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); const timer = setInterval(load, 10_000); return () => clearInterval(timer); }, [load]);
  const action = (work) => async () => { try { await work(); await load(); } catch (failure) { setError(failure.message); } };
  const save = async (body) => { await api("/api/ai/workers", { method: "POST", body: JSON.stringify(body) }); setEditing(null); await load(); };
  const edit = (worker) => setEditing({ ...blank, id: worker.id, name: worker.name, rank: String(worker.rank ?? 10), hasToken: worker.hasToken, ...(worker.ssh ? { mode: "ssh", host: worker.ssh.host, port: String(worker.ssh.port), key: worker.ssh.key } : { mode: "url", url: worker.url || "" }) });

  return (
    <section className="panel aiw">
      <header className="aiw-head">
        <div><strong>{tr("Workers IA")}</strong><small>{tr("PC de calcul partagés par tous les projets. Les agents lancent des travaux avec « noyau-agent.mjs ai run » ; Noyau prend le premier worker en ligne dans l'ordre de préférence, une tâche à la fois, et passe par agy si les autres sont éteints.")}</small></div>
        {!editing && <button className="aiw-primary" onClick={() => setEditing(blank)}>{tr("+ Ajouter un worker")}</button>}
      </header>
      {error && <p className="aiw-error">{error}</p>}
      {editing && <WorkerForm key={editing.id || "new"} initial={editing} onSave={save} onCancel={() => setEditing(null)} />}
      <div className="aiw-list">
        {workers.map((worker) => (
          <article key={worker.id} className={`aiw-worker${worker.enabled ? "" : " disabled"}`}>
            <i className={`aiw-dot ${!worker.enabled ? "off" : worker.online ? (worker.busy ? "busy" : "on") : "down"}`} />
            <div className="aiw-worker-main">
              <strong>{worker.name} <small>#{worker.rank}</small></strong>
              <small>{worker.kind === "agy" ? tr("Abonnement Google, sur ce PC") : worker.ssh ? `SSH ${worker.ssh.host} → ${worker.ssh.port}` : worker.url}{!worker.enabled ? ` · ${tr("désactivé")}` : worker.online ? (worker.busy ? ` · ${tr("occupé")}` : ` · ${tr("en ligne")}`) : ` · ${worker.error || tr("hors ligne")}`}</small>
              <div className="aiw-caps">{worker.capabilities.map((capability) => <span key={capability}>{capability}</span>)}</div>
            </div>
            <div className="aiw-actions">
              <button onClick={action(() => api(`/api/ai/workers/${worker.id}/check`, { method: "POST" }))}>{tr("Tester")}</button>
              <button onClick={action(() => api("/api/ai/workers", { method: "POST", body: JSON.stringify({ id: worker.id, name: worker.name, rank: worker.rank, url: worker.url || "", ssh: worker.ssh, enabled: !worker.enabled }) }))}>{worker.enabled ? tr("Désactiver") : tr("Activer")}</button>
              {worker.kind !== "agy" && <><button onClick={() => edit(worker)}>{tr("Modifier")}</button><button className="danger" onClick={action(() => api(`/api/ai/workers/${worker.id}`, { method: "DELETE" }))}>{tr("Supprimer")}</button></>}
            </div>
          </article>
        ))}
      </div>
      <h4 className="aiw-subtitle">{tr("Derniers travaux")}</h4>
      {jobs.length ? <div className="aiw-jobs">{jobs.map((job) => (
        <div key={job.id} className={`aiw-job ${job.status}`}>
          <time>{when(job.createdAt)}</time>
          <span>{job.capability}</span>
          <span>{[job.agent, job.project].filter(Boolean).join(" · ")}</span>
          <span>{job.workerName || job.waiting || ""}</span>
          <b title={job.error || ""}>{tr(STATUS[job.status] || job.status)}{job.status === "queued" && job.position ? ` #${job.position}` : ""}</b>
          {(job.status === "queued" || job.status === "running") && <button onClick={action(() => api(`/api/ai/jobs/${job.id}/cancel`, { method: "POST" }))}>{tr("Annuler")}</button>}
        </div>
      ))}</div> : <p className="aiw-empty">{tr("Aucun travail pour l'instant.")}</p>}
    </section>
  );
}
