// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./project-setup-panel.css";
import { tr, trCount, LOCALE, trKey } from "./i18n.js";
import { runProjectScript } from "./project-script-runner.js";

// Settings inherited from noyau.json: each row shows the effective value, where it comes from, and a local setting.
const SOURCE_LABEL = { project: trKey("app.project"), server: trKey("api.server"), file: "noyau.json", default: trKey("api.default") };
const STATE_LABEL = { starting: trKey("api.starting"), running: trKey("common.progress2"), ready: trKey("api.ready2"), succeeded: trKey("api.succeeded"), failed: trKey("api.failedPastParticiple"), stopped: trKey("api.stopped") };
const SCRIPT_ICON = { play: "▶", test: "✓", lint: "≡", configure: "⚙", build: "⬢", debug: "🐞" };
const FIELDS = [
  { key: "defaultWorktree", label: trKey("misc.separateFolderDefault"), hint: trKey("misc.eachNewAgentWorksOwn"), type: "bool" },
  { key: "branchNaming", label: trKey("misc.branchNaming"), type: "select", options: [["prefix", trKey("misc.fixedPrefix")], ["semantic", trKey("misc.semanticFeatFixTask")]] },
  { key: "branchPrefix", label: trKey("misc.branchPrefix"), type: "text", placeholder: "agent/" },
  { key: "folderName", label: trKey("projectFiles.folderName"), hint: "{repo}, {project}, {slug}", type: "text", placeholder: "{repo}-{slug}" },
  { key: "location", label: trKey("misc.worktreeLocation"), hint: trKey("misc.specificMachineEmptyNoyauWorktrees"), type: "text", placeholder: "~/worktrees" },
  { key: "submodules", label: trKey("api.submodules"), type: "select", options: [["recursive", trKey("misc.recursive")], ["top-level", trKey("misc.topLevel")], ["none", trKey("projects.managerNone")]] },
  { key: "sparsePatternsPath", label: trKey("misc.sparseCheckoutPatternFile"), hint: trKey("misc.pathRepositoryNonConeSyntax"), type: "text", placeholder: ".noyau/sparse" },
  { key: "copyFiles", label: trKey("misc.copiedFiles"), hint: trKey("misc.commaSeparatedEnvLocalConfig"), type: "list" },
  { key: "linkFiles", label: trKey("misc.linkedFiles"), hint: trKey("misc.sharedMainFolderNodeModules"), type: "list" },
  { key: "ignoreRepositories", label: trKey("misc.ignoredRepositories"), type: "list" },
  { key: "autoPull", label: trKey("misc.autoPull"), hint: trKey("misc.fastForwardsCleanMainFolder"), type: "bool" },
];

const display = (value) => (Array.isArray(value) ? value.join(", ") || "—" : value === true ? tr("projects.yes") : value === false ? tr("projects.no") : value || "—");

function FieldRow({ field, effective, source, override, onChange }) {
  const inherited = override === undefined;
  const set = (value) => onChange(field.key, value);
  let control;
  if (field.type === "bool") {
    control = (
      <select value={inherited ? "" : override ? "1" : "0"} onChange={(event) => set(event.target.value === "" ? undefined : event.target.value === "1")}>
        <option value="">{tr("projects.inherit")}</option><option value="1">{tr("common.yes")}</option><option value="0">{tr("common.no")}</option>
      </select>
    );
  } else if (field.type === "select") {
    control = (
      <select value={inherited ? "" : override} onChange={(event) => set(event.target.value || undefined)}>
        <option value="">{tr("projects.inherit")}</option>
        {field.options.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
      </select>
    );
  } else {
    const text = inherited ? "" : Array.isArray(override) ? override.join(", ") : override ?? "";
    control = <input value={text} placeholder={field.placeholder || tr("projects.inherit")} onChange={(event) => {
      const value = event.target.value;
      if (!value.trim()) set(undefined);
      else set(field.type === "list" ? value.split(",").map((item) => item.trim()).filter(Boolean) : value);
    }} />;
  }
  return (
    <div className="setup-field">
      <div><strong>{tr(field.label)}</strong>{field.hint && <small>{tr(field.hint)}</small>}</div>
      <span className="setup-effective" title={tr("projects.effectiveValue")}>{display(effective)} <em className={`setup-source src-${source}`}>{tr(SOURCE_LABEL[source] || source)}</em></span>
      {control}
    </div>
  );
}

function ScriptRow({ script, run, approval, busy, onRun, onStop }) {
  const active = run && ["starting", "running", "ready"].includes(run.state);
  const flags = [
    script.runOnWorktreeCreate && (script.async ? tr("projects.create") : tr("projects.createAwaited")),
    script.runOnSettle && tr("projects.endTurn"),
    script.stopOnSettle && tr("projects.stoppedEndTurn"),
    script.previewUrl && tr("projects.preview"),
  ].filter(Boolean);
  return (
    <div className="setup-script">
      <span className="setup-script-icon" aria-hidden="true">{SCRIPT_ICON[script.icon] || "▶"}</span>
      <div className="setup-script-main">
        <strong>{script.name} <em className={`setup-source src-${script.origin === "local" ? "project" : "file"}`}>{script.origin === "local" ? tr("projects.local") : "noyau.json"}</em></strong>
        <code>{script.command}</code>
        {(flags.length > 0 || approval) && <small>{flags.join(" · ")}{approval && !approval.approved && <b className="setup-warn"> · {tr("projects.needsApprovalRunOwn")}</b>}</small>}
        {run && (
          <details className="setup-run">
            <summary>{tr("projects.lastRunLaunch")} : {tr(STATE_LABEL[run.state] || run.state)}{run.exitCode != null && ` (${run.exitCode})`}{run.previewUrl && <> · <a href={run.previewUrl} target="_blank" rel="noreferrer">{run.previewUrl}</a></>}</summary>
            <pre>{run.log || tr("projects.noOutput")}</pre>
          </details>
        )}
      </div>
      {active
        ? <button type="button" className="ghost" disabled={busy} onClick={() => onStop(script)}>{tr("common.stopVerb")}</button>
        : <button type="button" className="ghost" disabled={busy} onClick={() => onRun(script)}>{tr("common.launch")}</button>}
    </div>
  );
}

export function ProjectSetupPanel({ projectId, api, canEdit = true }) {
  const [view, setView] = useState(null);
  const [fields, setFields] = useState({});
  const [external, setExternal] = useState("");
  const [localScripts, setLocalScripts] = useState("[]");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const apply = useCallback((next) => {
    setView(next);
    setFields(next.overrides.fields || {});
    setExternal((next.overrides.externalRepositories || []).join("\n"));
    setLocalScripts(JSON.stringify((next.overrides.scripts || []).map(({ origin, ...rest }) => rest), null, 2));
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    try { apply(await api(`/api/projects/${projectId}/setup`)); setError(""); } catch (err) { setError(err.message); }
  }, [api, apply, projectId]);

  useEffect(() => { load(); }, [load]);

  // Running launches refresh as long as there are any.
  useEffect(() => {
    if (!view?.runs?.some((run) => ["starting", "running", "ready"].includes(run.state))) return undefined;
    const timer = setInterval(async () => {
      const { runs } = await api(`/api/projects/${projectId}/scripts`).catch(() => ({ runs: null }));
      if (runs) setView((current) => (current ? { ...current, runs } : current));
    }, 2000);
    return () => clearInterval(timer);
  }, [api, projectId, view?.runs]);

  const act = async (task, message = "") => {
    setBusy(true); setError(""); setNotice("");
    try { const next = await task(); if (next?.effective) apply(next); if (message) setNotice(message); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const save = () => act(async () => {
    let scripts;
    try { scripts = JSON.parse(localScripts || "[]"); } catch { throw new Error(tr("projects.localScriptsInvalidJson")); }
    const clean = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    return api(`/api/projects/${projectId}/setup`, { method: "PUT", body: JSON.stringify({ fields: clean, scripts, externalRepositories: external.split("\n").map((line) => line.trim()).filter(Boolean) }) });
  }, tr("projects.settingsSaved"));

  const approve = (item, approved) => act(() => api(`/api/projects/${projectId}/setup/approve`, { method: "POST", body: JSON.stringify({ key: item.key, command: item.command, approved }) }));
  const runScript = (script) => act(async () => { await runProjectScript(api, projectId, script.id, { openPreview: Boolean(script.previewUrl && script.autoOpenPreview) }); return api(`/api/projects/${projectId}/setup`); });
  const stopScript = (script) => act(async () => { await api(`/api/projects/${projectId}/scripts/${script.id}/stop`, { method: "POST", body: "{}" }); return api(`/api/projects/${projectId}/setup`); });
  const pull = () => act(async () => { await api(`/api/projects/${projectId}/pull`, { method: "POST", body: "{}" }); return api(`/api/projects/${projectId}/setup`); });
  const init = () => act(() => api(`/api/projects/${projectId}/setup/init`, { method: "POST", body: "{}" }), tr("projects.noyauJsonCreatedRememberCommit"));

  if (!view) return error ? <p className="form-error">{error}</p> : <p className="form-hint">{tr("projects.loadingConfiguration")}</p>;
  if (!view.root) return <p className="form-hint">{tr("projects.projectHasNoFolderNoyau")}</p>;
  const { effective } = view;
  const approvalByKey = Object.fromEntries(view.approvals.map((item) => [item.key, item]));
  const runById = Object.fromEntries((view.runs || []).map((run) => [run.id, run]));
  const setField = (key, value) => { setFields((current) => { const next = { ...current }; if (value === undefined) delete next[key]; else next[key] = value; return next; }); setDirty(true); };

  return (
    <div className="project-setup">
      <div className="setup-file">
        {view.file.name
          ? <span>{tr("common.file")} <code>{view.file.name}</code> {tr("projects.readProjectRoot")}</span>
          : <span>{tr("projects.noNoyauJsonDefaultsApply")}{canEdit && <> <button type="button" className="ghost" disabled={busy} onClick={init}>{tr("projects.createNoyauJson")}</button></>}</span>}
        {view.file.errors?.map((message) => <p key={message} className="form-error">{message}</p>)}
        {!view.file.name && view.starter && <details><summary>{tr("projects.suggestedContent")}</summary><pre>{JSON.stringify(view.starter, null, 2)}</pre></details>}
      </div>

      {view.approvals.length > 0 && (
        <section className="setup-section">
          <h4>{tr("projects.commandsApprove")}</h4>
          <p className="form-hint">{tr("projects.theseCommandsComeRepositoryWould")}</p>
          {view.approvals.map((item) => (
            <div key={item.key} className="setup-approval">
              <div><strong>{item.label}</strong><code>{item.command}</code></div>
              {item.approved
                ? <button type="button" className="ghost" disabled={busy || !canEdit} onClick={() => approve(item, false)}>{tr("common.remove")}</button>
                : <button type="button" className="primary" disabled={busy || !canEdit} onClick={() => approve(item, true)}>{tr("projects.approveReview")}</button>}
            </div>
          ))}
        </section>
      )}

      <section className="setup-section">
        <h4>{tr("common.scripts")}</h4>
        {effective.scripts.length === 0 && <p className="form-hint">{tr("projects.noScriptsAddThemNoyau")}</p>}
        {effective.scripts.map((script) => <ScriptRow key={script.id} script={script} run={runById[script.id]} approval={approvalByKey[`script.${script.id}`]} busy={busy} onRun={runScript} onStop={stopScript} />)}
      </section>

      <section className="setup-section">
        <h4>{tr("common.repositories")}</h4>
        {view.repositories.length === 0 && <p className="form-hint">{tr("projects.noGitRepositoryFoundFolder")}</p>}
        <ul className="setup-repos">
          {view.repositories.map((repo) => (
            <li key={repo.path}><code>{repo.rel || repo.name}</code> <small>{tr(repo.kind === "external" ? "external" : repo.kind === "root" ? "root" : "nested")}{repo.submodules?.length ? ` · ${trCount(repo.submodules.length, "projects.submodule", "projects.submodules")}` : ""}{!repo.hasCommits ? ` · ${tr("projects.noCommitsSkipped")}` : ""}</small></li>
          ))}
        </ul>
        {view.repositories.length > 8 && <p className="form-hint">{tr("projects.moreThan8RepositoriesAgent")}</p>}
        {view.autoPull && (
          <div className="setup-pull">
            <small>{tr("projects.lastAutoPull")} : {new Date(view.autoPull.at).toLocaleString(LOCALE)}</small>
            {view.autoPull.results.map((item) => <small key={item.path}><code>{item.path.split(/[\\/]/).pop()}</code> {item.status === "pulled" ? trCount(item.commits, "projects.commit", "projects.commits") : item.reasonText}</small>)}
          </div>
        )}
        {canEdit && <button type="button" className="ghost" disabled={busy} onClick={pull}>{tr("projects.pullNow")}</button>}
      </section>

      {canEdit && (
        <details className="setup-section setup-overrides">
          <summary>{tr("projects.projectSettingsOverrideNoyauJson")}</summary>
          {FIELDS.map((field) => <FieldRow key={field.key} field={field} effective={effective[field.key]} source={effective.sources[field.key]} override={fields[field.key]} onChange={setField} />)}
          <label className="setup-block">
            <strong>{tr("projects.externalFolders")}</strong>
            <small>{tr("projects.repositoriesOutsideProjectFolderSpecific")}</small>
            <textarea rows={3} value={external} onChange={(event) => { setExternal(event.target.value); setDirty(true); }} placeholder="~/code/shared-lib" />
          </label>
          <label className="setup-block">
            <strong>{tr("projects.localScripts")}</strong>
            <small>{tr("projects.sameFormatScriptsNoyauJson")}</small>
            <textarea rows={5} value={localScripts} onChange={(event) => { setLocalScripts(event.target.value); setDirty(true); }} spellCheck={false} />
          </label>
          <button type="button" className="primary" disabled={busy || !dirty} onClick={save}>{tr("projects.saveSettings")}</button>
        </details>
      )}
      {notice && <p className="form-hint">{notice}</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
