// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect } from "react";
import { LOCALE, tr, trCount } from "../../i18n.js";
import { noyauConfirm } from "../../dialog-host.jsx";
import { api } from "../../app/api.js";
import { assistantMeta } from "../../app/engines.js";

const PLANNING_KIND = { publication: tr("projects.publishing"), preparation: tr("projects.preparing"), queue: tr("common.queue") };
const PLANNING_RESULT = { ok: `✓ ${tr("projects.doneLower")}`, failed: tr("projects.failed"), running: tr("common.progress2") };
const DAY_MS = 86_400_000;
const PLANNING_POLL_INTERVAL_MS = 60_000;

function planningDayLabel(date) {
  const start = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const offset = Math.round((start(date) - start(new Date())) / DAY_MS);
  const name = date.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "short" });
  return offset === 0 ? `Aujourd'hui · ${name}` : offset === -1 ? `Hier · ${name}` : offset === 1 ? `Demain · ${name}` : name;
}

export function ProjectPlanning({ project, nested = false }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [boostBusy, setBoostBusy] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const load = () => api(`/api/projects/${encodeURIComponent(project.id)}/planning?days=3`)
      .then((next) => { if (!cancelled) { setData(next); setError(""); } })
      .catch((reason) => { if (!cancelled) setError(reason.message); });
    load();
    const timer = setInterval(load, PLANNING_POLL_INTERVAL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, project.id]);

  async function toggleBoost(boost) {
    const date = boost.boostKey ? boost.boostKey.slice(0, 10) : null;
    const when = date ? ` le ${new Date(boost.at).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "";
    if (!boost.enabled && !await noyauConfirm(tr("projects.enablePaidBoost", boost.label, when), { confirmLabel: tr("common.enable") })) return;
    setBoostBusy(boost.boostKey || boost.entryId);
    try {
      setData(await api(`/api/projects/${encodeURIComponent(project.id)}/planning/boost`, { method: "PATCH", body: JSON.stringify({ moduleId: boost.moduleId, entryId: boost.entryId, enabled: !boost.enabled, date }) }));
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBoostBusy("");
    }
  }

  const items = data?.items || [];
  const unscheduled = data?.unscheduled || [];
  const boosts = data?.boosts || [];
  const days = [];
  for (const item of items) {
    const key = planningDayLabel(new Date(item.at));
    if (days[days.length - 1]?.key !== key) days.push({ key, items: [] });
    days[days.length - 1].items.push(item);
  }
  const upcoming = items.filter((item) => !item.past && item.kind !== "preparation").length;
  const done = items.filter((item) => item.past && item.kind !== "preparation").length;
  const time = (value) => new Date(value).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const nowIndex = (list) => list.findIndex((item) => !item.past);

  return (
    <details className={`project-modules project-planning ${nested ? "nested" : ""}`} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><span>{nested ? tr("projects.posts") : tr("projects.postSchedule")}</span><small>{data ? trCount(done, "projects.upcoming3DaysPast24", "projects.upcoming3DaysPast24Plural", upcoming) : tr("projects.past24HNext3")}</small><b>›</b></summary>
      <div className="planning-body">
        {error && <p className="planning-empty">{error}</p>}
        {!data && !error && <p className="planning-empty">{tr("common.loading")}</p>}
        {data && !items.length && !unscheduled.length && <p className="planning-empty">{tr("projects.noPosts")}</p>}
        {boosts.length > 0 && (
          <section className="planning-boosts">
            <h4>{tr("projects.paidBoostsGlobal")}</h4>
            {boosts.map((boost) => (
              <div className="planning-boost" key={`${boost.moduleId}-${boost.entryId}`} style={{ "--module-accent": boost.accent }}>
                <span><strong>{boost.label}</strong><small>{boost.at ? tr("projects.slot", boost.at) : ""}{boost.keys.join(" + ")}</small></span>
                <button className={`module-toggle ${boost.enabled ? "enabled" : ""}`} role="switch" aria-checked={boost.enabled} disabled={boostBusy === boost.entryId} onClick={() => toggleBoost(boost)}><i /><span>{boost.enabled ? tr("projects.boost") : tr("projects.offEnglishWord")}</span></button>
              </div>
            ))}
          </section>
        )}
        {unscheduled.length > 0 && (
          <section className="planning-day planning-unscheduled">
            <h4>{tr("projects.notScheduled")}</h4>
            {unscheduled.map((item) => (
              <div className="planning-item off" key={`${item.moduleId}-${item.entryId}`} style={{ "--module-accent": item.accent }}>
                <time>—</time>
                <div>
                  <strong>{item.label}</strong>
                  <small>{[item.channels.join(" + "), item.moduleName, item.reason].filter(Boolean).join(" · ")}</small>
                  {item.preview && <em>{item.proposalStatus ? `${item.proposalStatus} · ` : ""}{item.preview}</em>}
                </div>
                <span className="planning-state">{tr("projects.off")}</span>
              </div>
            ))}
          </section>
        )}
        {days.map((day) => (
          <section className="planning-day" key={day.key}>
            <h4>{day.key}</h4>
            {day.items.map((item, index) => (
              <React.Fragment key={`${item.entryId}-${item.at}-${index}`}>
                {index === nowIndex(day.items) && index > 0 && <div className="planning-now">{tr("common.now")}</div>}
                <div className={`planning-item ${item.past ? `past ${item.result}` : item.active ? "" : "off"} ${item.kind}`} style={{ "--module-accent": item.accent }}>
                  <time>{item.past ? time(item.at) : item.late ? tr("projects.overdue") : `${item.randomizedMinutes ? "vers " : ""}${time(item.at)}`}</time>
                  <div>
                    <strong>{item.label}{item.past && item.boost && <b className="planning-boost-chip">{tr("projects.boosted")}</b>}</strong>
                    <small>{[item.channels.join(" + "), PLANNING_KIND[item.kind], item.moduleName].filter(Boolean).join(" · ")}{!item.past && item.randomizedMinutes ? ` · ±${item.randomizedMinutes} min` : ""}{item.past && item.finishedAt && item.finishedAt !== item.at ? ` · ${tr("projects.finishedAt", time(item.finishedAt))}` : ""}</small>
                    {item.preview && <em>{item.preview}</em>}
                  </div>
                  <span className="planning-state">
                    {item.boostable && <button type="button" className={`planning-boost-btn ${item.boost ? "on" : ""}`} aria-pressed={item.boost} disabled={boostBusy === item.boostKey} title={item.boost ? tr("projects.paidBoostClickCancel") : tr("projects.enablePaidBoostPost")} onClick={() => toggleBoost({ ...item, enabled: item.boost })}>{item.boost ? tr("projects.boost") : tr("projects.offEnglishWord")}</button>}
                    {item.past ? PLANNING_RESULT[item.result] || item.result : item.active ? tr("projects.scheduled") : tr("projects.off")}
                  </span>
                </div>
              </React.Fragment>
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

// Per-project and per-agent toggle for automatic feature/bug to-do tracking.
export function ProjectReporting({ project, agents, todos, onRefresh }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const projectOn = project.todoTracking !== false;
  const activeAgents = agents.filter((session) => session.todoTracking !== false).length;
  const pending = todos.filter((todo) => todo.status === "review").length;

  async function toggle(key, request) {
    setBusy(key);
    setError("");
    try {
      await request();
      await onRefresh?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <details className="project-reporting">
      <summary>
        <span>{tr("projects.featureBugTracking")}</span>
        <small>{projectOn ? trCount(agents.length, "projects.agentReview", "projects.agentsReview", activeAgents, pending) : tr("common.disabled2")}</small>
        <b>›</b>
      </summary>
      <div className="project-reporting-body">
        <p className="project-reporting-hint">{tr("projects.eachRequestSentTrackedAgent")}</p>
        <label className="reporting-switch">
          <input
            type="checkbox"
            checked={projectOn}
            disabled={busy === "project" || project.canEdit === false}
            onChange={(event) => toggle("project", () => api(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: project.name, shared: Boolean(project.shared), todoTracking: event.target.checked }) }))}
          />
          <span><strong>{tr("common.project")}{" "}{project.name}</strong><small>{tr("projects.turnsOffTrackingAllAgents")}</small></span>
        </label>
        {agents.map((session) => (
          <label className="reporting-switch agent" key={session.id}>
            <input
              type="checkbox"
              checked={projectOn && session.todoTracking !== false}
              disabled={!projectOn || busy === session.id || session.canEdit === false}
              onChange={(event) => toggle(session.id, () => api(`/api/sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ todoTracking: event.target.checked }) }))}
            />
            <span><strong>{session.name}</strong><small>{assistantMeta[session.assistant]?.label || session.assistant}</small></span>
          </label>
        ))}
        {!agents.length && <span className="project-empty">{tr("projects.noAttachedAgentTrack")}</span>}
        {error && <p className="form-error">{error}</p>}
      </div>
    </details>
  );
}
