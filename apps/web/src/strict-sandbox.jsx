// SPDX-License-Identifier: AGPL-3.0-only
// Administrators only: a project's isolated agents with no network but the allowed hosts (apps/server/net-gate.js).
import React, { useState } from "react";
import { tr } from "./i18n.js";
import { api } from "./app/api.js";

// isolated: whether this project's agents are (null: not known yet); available: whether this machine can isolate them.
export function StrictSandboxSettings({ project, isolated = null, available = true }) {
  const initial = project.strictSandbox || { on: false, hosts: [] };
  const [on, setOn] = useState(Boolean(initial.on));
  const [hosts, setHosts] = useState(initial.hosts.join(", "));
  const [saved, setSaved] = useState(initial.hosts.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(next) {
    setBusy(true); setError("");
    try {
      const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ strictSandbox: { on: next.on, hosts: next.hosts } }) });
      const value = result.project?.strictSandbox || { on: false, hosts: [] };
      setOn(value.on); setHosts(value.hosts.join(", ")); setSaved(value.hosts.join(", "));
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  const idle = isolated === false;
  const hint = !idle ? tr("projects.strictSandboxHint") : !available ? tr("projects.strictSandboxNoIsolation") : on ? tr("projects.strictSandboxIdle") : tr("projects.strictSandboxNeedsIsolation");
  // Without isolation it would do nothing: it can only be turned off.
  return <>
    <label className="checkbox-option project-trust-row" data-testid="project-strict-sandbox"><span><strong>{tr("projects.strictSandbox")}</strong><small>{hint}</small></span>
      <input type="checkbox" role="switch" className="project-switch" checked={on} disabled={busy || (idle && !on)} onChange={(event) => save({ on: event.target.checked, hosts: saved })} aria-label={tr("projects.strictSandbox")} /></label>
    {/* Inside the project form: a nested form would submit the project, so Enter and the button save only the hosts. */}
    {on && <div className="project-strict-hosts">
      <label htmlFor="project-strict-hosts"><strong>{tr("projects.strictSandboxHosts")}</strong><small>{tr("projects.strictSandboxHostsHint")}</small></label>
      <div className="project-strict-hosts-row">
        <input id="project-strict-hosts" value={hosts} onChange={(event) => setHosts(event.target.value)} placeholder={tr("projects.strictSandboxHostsPlaceholder")} autoComplete="off" spellCheck="false"
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (hosts !== saved) save({ on, hosts }); } }} />
        <button type="button" className="ghost" disabled={busy || hosts === saved} onClick={() => save({ on, hosts })}>{tr("projects.strictSandboxSaveHosts")}</button>
      </div>
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </>;
}
