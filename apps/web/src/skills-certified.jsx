// SPDX-License-Identifier: AGPL-3.0-only
// Certified catalogue in the skills manager: signed, pinned and reviewed skills (docs/skills-catalogue.md),
// turned on for global skills, a project (every engine) or one agent, with an update notice and "turn off" to the trash.
import React, { useEffect, useMemo, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount } from "./i18n.js";
import { KIND_LABEL } from "./starter-pack.jsx";

const enc = encodeURIComponent;
const ENGINE_LABEL = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

function sourceLabel(skill) {
  return skill.source.repo === "local" ? tr("skillsCatalogue.sourceNoyau") : `${skill.source.repo} @ ${skill.source.commit.slice(0, 7)}`;
}

function SkillCard({ skill, state, busy, canWrite, onEnable, onDisable }) {
  const scripts = skill.review?.scripts || [];
  const notes = [...new Set(scripts.flatMap((script) => script.notes.map((note) => note.replace(/ \(line \d+\)$/, ""))))];
  return <li className="skc-card" data-testid={`certified-${skill.id}`}>
    <div className="skc-card-head">
      <div className="skc-card-title">
        <strong>{skill.title}</strong>
        <span className="skc-badge"><AppIcon name="check" size={12} />{tr("skillsCatalogue.certified")}</span>
        {state?.update && <span className="skc-badge is-update">{tr("skillsCatalogue.updateAvailable")}</span>}
      </div>
      <div className="skc-actions">
        {state && state.update && <button type="button" className="primary" disabled={busy || !canWrite} onClick={onEnable}>{tr("skillsCatalogue.update")}</button>}
        {state ? <button type="button" className="ghost" disabled={busy || !canWrite} onClick={onDisable}>{tr("skillsCatalogue.turnOff")}</button>
          : <button type="button" className="primary" disabled={busy || !canWrite} onClick={onEnable}>{busy ? tr("common.saving") : tr("skillsCatalogue.turnOn")}</button>}
      </div>
    </div>
    <p className="skc-desc">{skill.description}</p>
    <p className="skc-meta">
      <span>{skill.license}</span>
      {skill.source.url ? <a href={skill.source.url} target="_blank" rel="noreferrer">{sourceLabel(skill)}</a> : <span>{sourceLabel(skill)}</span>}
      <span>{tr("skillsCatalogue.version", skill.version)}</span>
      {scripts.length > 0 && <span>{trCount(scripts.length, "skillsCatalogue.script", "skillsCatalogue.scripts")}</span>}
    </p>
    <details className="skc-details">
      <summary>{tr("skillsCatalogue.reviewAndEngines")}</summary>
      <ul>
        {Object.entries(skill.engines || {}).map(([engine, support]) => <li key={engine}><b>{ENGINE_LABEL[engine] || engine}</b> — {support}</li>)}
        <li><b>{tr("skillsCatalogue.review")}</b> — {scripts.length ? (notes.length ? tr("skillsCatalogue.reviewNotes", notes.join(", ")) : tr("skillsCatalogue.reviewClean")) : tr("skillsCatalogue.reviewNoScripts")}</li>
      </ul>
    </details>
  </li>;
}

/** scopes: the manager's scopes; only global skills, projects and agents the profile can write are targets. initialTarget: the scope the user came from. */
function targetLabel(scope) {
  return scope.kind === "global" ? tr("skillsCatalogue.targetGlobal") : scope.kind === "project" ? tr("skillsCatalogue.targetProject", scope.label) : tr("skillsCatalogue.targetAgent", scope.label);
}

export function CertifiedCatalogue({ api, scopes, initialTarget, notify, narrow, onBack, onChanged }) {
  const targets = useMemo(() => scopes.filter((scope) => (scope.kind === "global" || scope.kind === "project" || scope.kind === "agent") && !scope.readOnly), [scopes]);
  const [catalogue, setCatalogue] = useState(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState(() => (targets.find((scope) => scope.id === initialTarget) || targets.find((scope) => scope.kind === "global") || targets[0])?.id || "");
  const [installed, setInstalled] = useState({});
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [busy, setBusy] = useState("");
  const targetScope = targets.find((scope) => scope.id === target);

  useEffect(() => { api("/api/skills/certified").then(setCatalogue, (failure) => setError(failure.message)); }, [api]);
  useEffect(() => {
    if (!target) { setInstalled({}); return undefined; }
    let live = true;
    api(`/api/skills/certified/${enc(target)}`).then((reply) => live && setInstalled(reply.installed || {}), () => live && setInstalled({}));
    return () => { live = false; };
  }, [api, target]);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (catalogue?.skills || []).filter((skill) => (!kind || skill.kinds.includes(kind))
    && words.every((word) => `${skill.title} ${skill.id} ${skill.description}`.toLowerCase().includes(word)));

  async function act(id, method) {
    const title = (catalogue?.skills || []).find((skill) => skill.id === id)?.title || id;
    setBusy(id);
    try {
      const reply = method === "POST"
        ? await api(`/api/skills/certified/${enc(target)}`, { method: "POST", body: JSON.stringify({ ids: [id] }) })
        : await api(`/api/skills/certified/${enc(target)}/${enc(id)}`, { method: "DELETE" });
      const failed = (reply.results || []).find((item) => !item.ok);
      if (failed) notify(failed.error, true);
      else notify(method === "POST" ? tr("skillsCatalogue.turnedOn", title, targetScope ? targetLabel(targetScope) : "") : tr("skillsCatalogue.turnedOff", title));
      setInstalled(reply.installed || {});
      onChanged();
    } catch (failure) { notify(failure.message, true); } finally { setBusy(""); }
  }

  return <div className="skills-list skc-view" data-testid="certified-catalogue">
    <header className="skills-list-head">
      {narrow && <button type="button" className="ghost skills-icon-button" onClick={onBack} aria-label={tr("skills.backScopes")}><AppIcon name="chevron-left" /></button>}
      <div><h2>{tr("skillsCatalogue.title")}</h2><small>{tr("skillsCatalogue.subtitle")}</small></div>
    </header>
    <div className="skills-toolbar skc-toolbar">
      <label className="skills-search">
        <AppIcon name="search" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("common.search")} aria-label={tr("skillsCatalogue.search")} />
      </label>
      <label className="skc-target">
        <span>{tr("skillsCatalogue.target")}</span>
        <select value={target} onChange={(event) => setTarget(event.target.value)} aria-label={tr("skillsCatalogue.target")} disabled={!targets.length} data-testid="certified-target">
          {!targets.length && <option value="">{tr("skillsCatalogue.noTarget")}</option>}
          {targets.map((scope) => <option key={scope.id} value={scope.id}>{targetLabel(scope)}</option>)}
        </select>
      </label>
    </div>
    {catalogue && <div className="skc-kinds" role="group" aria-label={tr("skillsCatalogue.kindFilter")}>
      {["", ...catalogue.kinds].map((item) => <button key={item || "all"} type="button" className={kind === item ? "active" : ""} aria-pressed={kind === item} onClick={() => setKind(item)}>{item ? tr(KIND_LABEL[item]) : tr("skillsCatalogue.allKinds")}</button>)}
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {!catalogue && !error && <p className="skills-empty">{tr("common.loading")}</p>}
    {catalogue && !shown.length && <p className="skills-empty">{tr("skillsCatalogue.noMatch")}</p>}
    {catalogue && shown.length > 0 && <ul className="skc-list">
      {shown.map((skill) => <SkillCard key={skill.id} skill={skill} state={installed[skill.id]} busy={busy === skill.id} canWrite={Boolean(target)}
        onEnable={() => act(skill.id, "POST")} onDisable={() => act(skill.id, "DELETE")} />)}
    </ul>}
  </div>;
}
