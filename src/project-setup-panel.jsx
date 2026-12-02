// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./project-setup-panel.css";
import { tr, trCount, LOCALE } from "./i18n.js";
import { runProjectScript } from "./project-script-runner.js";

// Réglages hérités de noyau.json : chaque ligne montre la valeur effective, d'où elle vient, et un réglage local.
const SOURCE_LABEL = { project: "projet", server: "serveur", file: "noyau.json", default: "défaut" };
const STATE_LABEL = { starting: "démarrage", running: "en cours", ready: "prêt", succeeded: "réussi", failed: "échoué", stopped: "arrêté" };
const SCRIPT_ICON = { play: "▶", test: "✓", lint: "≡", configure: "⚙", build: "⬢", debug: "🐞" };
const FIELDS = [
  { key: "defaultWorktree", label: "Dossier séparé par défaut", hint: "Chaque nouvel agent travaille dans son propre worktree git.", type: "bool" },
  { key: "branchNaming", label: "Nommage des branches", type: "select", options: [["prefix", "Préfixe fixe"], ["semantic", "Sémantique (feat/, fix/…) selon la consigne"]] },
  { key: "branchPrefix", label: "Préfixe de branche", type: "text", placeholder: "agent/" },
  { key: "folderName", label: "Nom du dossier", hint: "{repo}, {project}, {slug}", type: "text", placeholder: "{repo}-{slug}" },
  { key: "location", label: "Emplacement des dossiers séparés", hint: "Propre à cette machine. Vide : .noyau-worktrees à côté du dépôt.", type: "text", placeholder: "~/worktrees" },
  { key: "submodules", label: "Sous-modules", type: "select", options: [["recursive", "Récursifs"], ["top-level", "Premier niveau"], ["none", "Aucun"]] },
  { key: "sparsePatternsPath", label: "Sparse checkout (fichier de motifs)", hint: "Chemin dans le dépôt, syntaxe non-cone.", type: "text", placeholder: ".noyau/sparse" },
  { key: "copyFiles", label: "Fichiers copiés", hint: "Séparés par des virgules (.env, config locale…)", type: "list" },
  { key: "linkFiles", label: "Fichiers liés", hint: "Partagés avec le dossier principal (node_modules…)", type: "list" },
  { key: "ignoreRepositories", label: "Dépôts ignorés", type: "list" },
  { key: "autoPull", label: "Pull automatique", hint: "Avance le dossier principal propre sur sa branche par défaut, toutes les 5 min.", type: "bool" },
];

const display = (value) => (Array.isArray(value) ? value.join(", ") || "—" : value === true ? tr("oui") : value === false ? tr("non") : value || "—");

function FieldRow({ field, effective, source, override, onChange }) {
  const inherited = override === undefined;
  const set = (value) => onChange(field.key, value);
  let control;
  if (field.type === "bool") {
    control = (
      <select value={inherited ? "" : override ? "1" : "0"} onChange={(event) => set(event.target.value === "" ? undefined : event.target.value === "1")}>
        <option value="">{tr("Hériter")}</option><option value="1">{tr("Oui")}</option><option value="0">{tr("Non")}</option>
      </select>
    );
  } else if (field.type === "select") {
    control = (
      <select value={inherited ? "" : override} onChange={(event) => set(event.target.value || undefined)}>
        <option value="">{tr("Hériter")}</option>
        {field.options.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
      </select>
    );
  } else {
    const text = inherited ? "" : Array.isArray(override) ? override.join(", ") : override ?? "";
    control = <input value={text} placeholder={field.placeholder || tr("Hériter")} onChange={(event) => {
      const value = event.target.value;
      if (!value.trim()) set(undefined);
      else set(field.type === "list" ? value.split(",").map((item) => item.trim()).filter(Boolean) : value);
    }} />;
  }
  return (
    <div className="setup-field">
      <div><strong>{tr(field.label)}</strong>{field.hint && <small>{tr(field.hint)}</small>}</div>
      <span className="setup-effective" title={tr("Valeur effective")}>{display(effective)} <em className={`setup-source src-${source}`}>{tr(SOURCE_LABEL[source] || source)}</em></span>
      {control}
    </div>
  );
}

function ScriptRow({ script, run, approval, busy, onRun, onStop }) {
  const active = run && ["starting", "running", "ready"].includes(run.state);
  const flags = [
    script.runOnWorktreeCreate && tr(script.async ? "à la création" : "à la création (attendu)"),
    script.runOnSettle && tr("en fin de tour"),
    script.stopOnSettle && tr("arrêté en fin de tour"),
    script.previewUrl && tr("aperçu"),
  ].filter(Boolean);
  return (
    <div className="setup-script">
      <span className="setup-script-icon" aria-hidden="true">{SCRIPT_ICON[script.icon] || "▶"}</span>
      <div className="setup-script-main">
        <strong>{script.name} <em className={`setup-source src-${script.origin === "local" ? "project" : "file"}`}>{script.origin === "local" ? tr("local") : "noyau.json"}</em></strong>
        <code>{script.command}</code>
        {(flags.length > 0 || approval) && <small>{flags.join(" · ")}{approval && !approval.approved && <b className="setup-warn"> · {tr("à approuver pour partir seul")}</b>}</small>}
        {run && (
          <details className="setup-run">
            <summary>{tr("Dernier lancement")} : {tr(STATE_LABEL[run.state] || run.state)}{run.exitCode != null && ` (${run.exitCode})`}{run.previewUrl && <> · <a href={run.previewUrl} target="_blank" rel="noreferrer">{run.previewUrl}</a></>}</summary>
            <pre>{run.log || tr("Aucune sortie.")}</pre>
          </details>
        )}
      </div>
      {active
        ? <button type="button" className="ghost" disabled={busy} onClick={() => onStop(script)}>{tr("Arrêter")}</button>
        : <button type="button" className="ghost" disabled={busy} onClick={() => onRun(script)}>{tr("Lancer")}</button>}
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

  // Les lancements en cours se rafraîchissent tant qu'il y en a.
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
    try { scripts = JSON.parse(localScripts || "[]"); } catch { throw new Error(tr("Scripts locaux : JSON invalide.")); }
    const clean = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    return api(`/api/projects/${projectId}/setup`, { method: "PUT", body: JSON.stringify({ fields: clean, scripts, externalRepositories: external.split("\n").map((line) => line.trim()).filter(Boolean) }) });
  }, tr("Réglages enregistrés."));

  const approve = (item, approved) => act(() => api(`/api/projects/${projectId}/setup/approve`, { method: "POST", body: JSON.stringify({ key: item.key, command: item.command, approved }) }));
  const runScript = (script) => act(async () => { await runProjectScript(api, projectId, script.id, { openPreview: Boolean(script.previewUrl && script.autoOpenPreview) }); return api(`/api/projects/${projectId}/setup`); });
  const stopScript = (script) => act(async () => { await api(`/api/projects/${projectId}/scripts/${script.id}/stop`, { method: "POST", body: "{}" }); return api(`/api/projects/${projectId}/setup`); });
  const pull = () => act(async () => { await api(`/api/projects/${projectId}/pull`, { method: "POST", body: "{}" }); return api(`/api/projects/${projectId}/setup`); });
  const init = () => act(() => api(`/api/projects/${projectId}/setup/init`, { method: "POST", body: "{}" }), tr("noyau.json créé : pense à le commiter."));

  if (!view) return error ? <p className="form-error">{error}</p> : <p className="form-hint">{tr("Chargement de la configuration…")}</p>;
  if (!view.root) return <p className="form-hint">{tr("Ce projet n'a pas de dossier : noyau.json ne s'applique pas.")}</p>;
  const { effective } = view;
  const approvalByKey = Object.fromEntries(view.approvals.map((item) => [item.key, item]));
  const runById = Object.fromEntries((view.runs || []).map((run) => [run.id, run]));
  const setField = (key, value) => { setFields((current) => { const next = { ...current }; if (value === undefined) delete next[key]; else next[key] = value; return next; }); setDirty(true); };

  return (
    <div className="project-setup">
      <div className="setup-file">
        {view.file.name
          ? <span>{tr("Fichier")} <code>{view.file.name}</code> {tr("lu à la racine du projet.")}</span>
          : <span>{tr("Pas de noyau.json : valeurs par défaut.")}{canEdit && <> <button type="button" className="ghost" disabled={busy} onClick={init}>{tr("Créer noyau.json")}</button></>}</span>}
        {view.file.errors?.map((message) => <p key={message} className="form-error">{message}</p>)}
        {!view.file.name && view.starter && <details><summary>{tr("Contenu proposé")}</summary><pre>{JSON.stringify(view.starter, null, 2)}</pre></details>}
      </div>

      {view.approvals.length > 0 && (
        <section className="setup-section">
          <h4>{tr("Commandes à approuver")}</h4>
          <p className="form-hint">{tr("Ces commandes viennent du dépôt et partiraient sans clic. L'approbation vaut pour la commande exacte : si elle change, il faut la relire. Un agent ne peut pas approuver.")}</p>
          {view.approvals.map((item) => (
            <div key={item.key} className="setup-approval">
              <div><strong>{item.label}</strong><code>{item.command}</code></div>
              {item.approved
                ? <button type="button" className="ghost" disabled={busy || !canEdit} onClick={() => approve(item, false)}>{tr("Retirer")}</button>
                : <button type="button" className="primary" disabled={busy || !canEdit} onClick={() => approve(item, true)}>{tr("Approuver")}</button>}
            </div>
          ))}
        </section>
      )}

      <section className="setup-section">
        <h4>{tr("Scripts")}</h4>
        {effective.scripts.length === 0 && <p className="form-hint">{tr("Aucun script. Ajoute-les dans noyau.json (versionné) ou en local ci-dessous.")}</p>}
        {effective.scripts.map((script) => <ScriptRow key={script.id} script={script} run={runById[script.id]} approval={approvalByKey[`script.${script.id}`]} busy={busy} onRun={runScript} onStop={stopScript} />)}
      </section>

      <section className="setup-section">
        <h4>{tr("Dépôts")}</h4>
        {view.repositories.length === 0 && <p className="form-hint">{tr("Aucun dépôt git trouvé dans ce dossier.")}</p>}
        <ul className="setup-repos">
          {view.repositories.map((repo) => (
            <li key={repo.path}><code>{repo.rel || repo.name}</code> <small>{tr(repo.kind === "external" ? "externe" : repo.kind === "root" ? "racine" : "imbriqué")}{repo.submodules?.length ? ` · ${trCount(repo.submodules.length, "{0} sous-module", "{0} sous-modules")}` : ""}{!repo.hasCommits ? ` · ${tr("sans commit, ignoré")}` : ""}</small></li>
          ))}
        </ul>
        {view.repositories.length > 8 && <p className="form-hint">{tr("Plus de 8 dépôts : un agent ne reçoit que le dépôt où il travaille, sauf choix explicite.")}</p>}
        {view.autoPull && (
          <div className="setup-pull">
            <small>{tr("Dernier pull automatique")} : {new Date(view.autoPull.at).toLocaleString(LOCALE)}</small>
            {view.autoPull.results.map((item) => <small key={item.path}><code>{item.path.split(/[\\/]/).pop()}</code> {item.status === "pulled" ? trCount(item.commits, "+{0} commit", "+{0} commits") : item.reasonText}</small>)}
          </div>
        )}
        {canEdit && <button type="button" className="ghost" disabled={busy} onClick={pull}>{tr("Puller maintenant")}</button>}
      </section>

      {canEdit && (
        <details className="setup-section setup-overrides">
          <summary>{tr("Réglages du projet (prioritaires sur noyau.json)")}</summary>
          {FIELDS.map((field) => <FieldRow key={field.key} field={field} effective={effective[field.key]} source={effective.sources[field.key]} override={fields[field.key]} onChange={setField} />)}
          <label className="setup-block">
            <strong>{tr("Dossiers externes")}</strong>
            <small>{tr("Dépôts hors du dossier du projet, propres à cette machine (un chemin absolu par ligne).")}</small>
            <textarea rows={3} value={external} onChange={(event) => { setExternal(event.target.value); setDirty(true); }} placeholder="~/code/shared-lib" />
          </label>
          <label className="setup-block">
            <strong>{tr("Scripts locaux")}</strong>
            <small>{tr("Même format que scripts dans noyau.json. Un script local de même id remplace celui du fichier, sans approbation.")}</small>
            <textarea rows={5} value={localScripts} onChange={(event) => { setLocalScripts(event.target.value); setDirty(true); }} spellCheck={false} />
          </label>
          <button type="button" className="primary" disabled={busy || !dirty} onClick={save}>{tr("Enregistrer les réglages")}</button>
        </details>
      )}
      {notice && <p className="form-hint">{notice}</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
