// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { LOCALE, tr, trCount } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { SettingSwitch } from "./shell/setting-switch.jsx";
import { announceSettingsSaved } from "./shell/settings-sections.jsx";

const LABELS = {
  archivedTranscripts: [tr("Conversations des agents archivés"), tr("Compressées après le délai choisi, toujours lisibles dans l'app et décompressées à la restauration.")],
  uploads: [tr("Pièces jointes envoyées"), tr("Supprimées après le délai choisi. Irrécupérable : désactivé par défaut.")],
  orphanTranscripts: [tr("Conversations sans agent Noyau"), tr("Sessions Claude et Codex lancées hors de Noyau ou par un agent supprimé, compressées et toujours importables.")],
  oldCompressedTranscripts: [tr("Anciennes conversations compressées"), tr("Supprimées après le délai choisi. Irrécupérable : désactivé par défaut.")],
  engineLogs: [tr("Journaux des moteurs"), tr("Journaux d'Antigravity ; le plus récent est toujours gardé.")],
  engineScratch: [tr("Fichiers temporaires des moteurs"), tr("Brouillons des sessions Claude Code et Codex restées sans activité.")],
  testLeftovers: [tr("Captures et résultats de tests"), tr("Restes des tests de bout en bout et anciennes captures d'écran.")],
  caches: [tr("Caches régénérables"), tr("Miniatures et cache Vite, recréés à la demande.")],
  mobileBuilds: [tr("Anciennes versions mobiles"), tr("La version publiée est toujours gardée.")],
  sharedTrash: [tr("Corbeille des fichiers partagés"), tr("Vidée automatiquement après 30 jours.")],
  agentMemory: [tr("Mémoire des agents"), tr("Son historique est déjà élagué automatiquement ; jamais supprimée ici.")],
};
const DAYS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365, 730, 1825, 3650];
const KEEP = [1, 2, 3, 5, 10, 20];

export const formatBytes = (bytes) => {
  const mb = bytes / 1048576;
  if (mb < 1) return tr("{0} Ko", Math.max(0, Math.round(bytes / 1024)));
  if (mb < 1024) return tr("{0} Mo", Math.round(mb).toLocaleString(LOCALE));
  const gb = mb / 1024;
  return tr("{0} Go", gb.toLocaleString(LOCALE, { maximumFractionDigits: gb >= 10 ? 0 : 1 }));
};
const when = (iso) => new Date(iso).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const daysLabel = (days) => days === 1 ? tr("Après 1 jour") : days % 365 === 0 ? trCount(days / 365, "Après {0} an", "Après {0} ans") : tr("Après {0} jours", days);

function durationOptions(item) {
  if (item.keep !== null) {
    const values = [...new Set([...KEEP.filter((n) => n >= item.min && n <= item.max), item.keep])].sort((a, b) => a - b);
    return values.map((n) => ({ value: String(n), label: trCount(n, "Garder la dernière", "Garder les {0} dernières") }));
  }
  const values = [...new Set([...DAYS.filter((n) => n >= item.min && n <= item.max), item.days])].sort((a, b) => a - b);
  return values.map((n) => ({ value: String(n), label: daysLabel(n) }));
}

const dueLine = (item) => item.action === "compress"
  ? tr("{0} à compresser (environ {1} gagnés)", item.dueCount, formatBytes(item.estimatedFreedBytes))
  : tr("{0} à supprimer ({1})", item.dueCount, formatBytes(item.dueBytes));

function usageLine(item) {
  const parts = [formatBytes(item.usageBytes)];
  if (item.compressedFiles) parts.push(trCount(item.compressedFiles, "{0} fichier compressé", "{0} fichiers compressés"));
  if (item.enabled && item.dueCount) parts.push(dueLine(item));
  return parts.join(" · ");
}

function Preview({ plan, busy, onRun, onClose }) {
  const due = plan.categories.filter((item) => item.enabled && item.dueCount);
  const total = due.reduce((sum, item) => sum + item.estimatedFreedBytes, 0);
  return (
    <article className="storage-maint-preview" aria-label={tr("Aperçu du nettoyage")}>
      <div>
        <strong>{due.length ? tr("Environ {0} libérés", formatBytes(total)) : tr("Rien à nettoyer pour l'instant")}</strong>
        <small>{tr("Rien n'est encore modifié. Les données des agents actifs ne sont jamais touchées.")}</small>
        {due.map((item) => (
          <section key={item.key} className="storage-maint-due">
            <h4>{LABELS[item.key]?.[0] || item.key}<span>{dueLine(item)}</span></h4>
            <ul>
              {item.samples.slice(0, 5).map((sample) => (
                <li key={sample.path}><code title={sample.path}>{sample.path}</code><span>{formatBytes(sample.size)} · {trCount(sample.ageDays, "{0} jour", "{0} jours")}</span></li>
              ))}
              {item.dueCount > 5 && <li className="more">{trCount(item.dueCount - 5, "et {0} autre", "et {0} autres")}</li>}
            </ul>
          </section>
        ))}
      </div>
      <div className="storage-maint-actions">
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>{tr("Annuler")}</button>
        <button type="button" className="primary" onClick={onRun} disabled={busy || !due.length}>{busy ? tr("Nettoyage en cours…") : tr("Lancer le nettoyage")}</button>
      </div>
    </article>
  );
}

export function StorageMaintenanceSettings({ api, isAdmin }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState("");

  useEffect(() => {
    let alive = true;
    api("/api/storage/maintenance").then((value) => alive && accept(value), (failure) => alive && setError(failure.message));
    return () => { alive = false; };
  }, []);

  // Older servers and the demo answer without categories: show the error row instead of crashing the page.
  function accept(value) {
    if (Array.isArray(value?.categories)) { setView(value); return true; }
    setError(tr("Stockage indisponible sur ce serveur."));
    return false;
  }
  async function save(changes) {
    setError("");
    try { if (accept(await api("/api/storage/maintenance", { method: "PUT", body: JSON.stringify(changes) }))) { setPreview(null); announceSettingsSaved(); } }
    catch (failure) { setError(failure.message); }
  }
  async function openPreview() {
    setBusy("preview"); setError(""); setResult("");
    try { const plan = await api("/api/storage/maintenance/preview", { method: "POST", body: "{}" }); if (Array.isArray(plan?.categories)) setPreview(plan); }
    catch (failure) { setError(failure.message); }
    setBusy("");
  }
  async function run() {
    setBusy("run"); setError("");
    try {
      const keys = preview.categories.filter((item) => item.enabled && item.dueCount).map((item) => item.key);
      const response = await api("/api/storage/maintenance/run", { method: "POST", body: JSON.stringify({ keys }) });
      accept(response?.view); setPreview(null);
      setResult(tr("Nettoyage terminé : {0} libérés.", formatBytes(response?.run?.freed || 0)));
    } catch (failure) { setError(failure.message); }
    setBusy("");
  }

  if (!view) return (
    <article className="setting-select-row" aria-busy={!error}>
      <div><strong>{tr("Nettoyage automatique")}</strong>{error ? <small className="error-text">{error}</small> : <small>{tr("Mesure de l'espace utilisé…")}</small>}<span className="setting-wait text" aria-hidden="true" /></div>
    </article>
  );

  const total = view.categories.reduce((sum, item) => sum + item.usageBytes, 0);
  const last = view.lastRun;
  const status = [
    view.auto && view.nextRunAt ? tr("Prochain passage {0}", when(view.nextRunAt)) : tr("Nettoyage automatique désactivé"),
    last && (last.dryRun ? tr("dernier passage {0} : simulation, rien n'a été modifié", when(last.at)) : tr("dernier passage {0} : {1} libérés", when(last.at), formatBytes(last.freed))),
  ].filter(Boolean).join(" · ");

  return (
    <>
      <article className="setting-select-row storage-maint-head">
        <div>
          <strong>{isAdmin ? tr("Nettoyage automatique") : tr("Mes données")}</strong>
          <small>{tr("{0} suivis sur ce serveur.", formatBytes(total))} {status}</small>
          {result && <small className="setting-ok">{result}</small>}
          {error && <small className="error-text">{error}</small>}
        </div>
        <div className="storage-maint-controls">
          <button type="button" className="ghost" onClick={openPreview} disabled={Boolean(busy)}>{busy === "preview" ? tr("Calcul…") : tr("Nettoyer maintenant")}</button>
          {isAdmin && <SettingSwitch checked={view.auto} label={tr("Nettoyage automatique")} onChange={(auto) => save({ auto })} />}
        </div>
      </article>
      {preview && <Preview plan={preview} busy={busy === "run"} onRun={run} onClose={() => setPreview(null)} />}
      {view.categories.map((item) => {
        const [title, description] = LABELS[item.key] || [item.key, ""];
        return (
          <article key={item.key} className="setting-select-row storage-maint-row" data-category={item.key}>
            <div>
              <strong>{title}{item.irreplaceable && <em className="storage-maint-tag">{tr("irrécupérable")}</em>}{!isAdmin || item.scope === "profile" ? null : <em className="storage-maint-tag muted">{tr("toute la machine")}</em>}</strong>
              <small>{description}</small>
              <small className="storage-maint-usage">{usageLine(item)}</small>
            </div>
            {item.action !== "info" && (
              <div className="storage-maint-controls">
                <MenuSelect className="setting-select" label={tr("Délai pour {0}", title)} value={String(item.keep ?? item.days)} disabled={!item.enabled}
                  onChange={(value) => save({ key: item.key, [item.keep !== null ? "keep" : "days"]: Number(value) })} options={durationOptions(item)} />
                <SettingSwitch checked={Boolean(item.enabled)} label={tr("Nettoyer : {0}", title)} onChange={(enabled) => save({ key: item.key, enabled })} />
              </div>
            )}
          </article>
        );
      })}
    </>
  );
}
