// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./project-file-sort.css";
import { tr, trCount, LANGUAGE, LOCALE } from "./i18n.js";
import { noyauConfirm, noyauAlert } from "./dialog-host.jsx";

function bytes(value) {
  if (!value) return LANGUAGE === "fr" ? "0 o" : "0 B";
  // « Go » est aussi le bouton go/no-go : l'unité ne passe pas par la table.
  const units = LANGUAGE === "fr" ? ["o", "Ko", "Mo", "Go"] : ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const digits = index ? 1 : 0;
  return `${new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value / 1024 ** index)} ${units[index]}`;
}

const daysLeft = (value) => Math.max(0, Math.ceil((Date.parse(value) - Date.now()) / 86_400_000));

// Bouton « Trier » + état du tri, bilan refermable et corbeille restaurable des fichiers partagés.
// memo (optional): keeps the last state per project, shown at once on the next visit.
export function useFileSort(project, api, memo = null) {
  const [sort, setSort] = useState(() => memo?.get(`${project.id}:sort`) || null);
  useEffect(() => { setSort(memo?.get(`${project.id}:sort`) || null); }, [project.id]);
  const load = useCallback(async () => {
    try {
      const next = await api(`/api/projects/${encodeURIComponent(project.id)}/files/sort`);
      memo?.set(`${project.id}:sort`, next);
      setSort(next);
    } catch {
      // Ignorer: la section fichiers reste utilisable sans le tri.
    }
  }, [project.id, api]);
  useEffect(() => { load(); }, [load]);
  return [sort, load];
}

export function FileSortButton({ project, api, sort, onStarted, onOpenAgent }) {
  const [busy, setBusy] = useState(false);
  const running = sort?.status === "running";
  async function start() {
    if (running) {
      if (sort.agentId) onOpenAgent?.(sort.agentId);
      return;
    }
    if (!await noyauConfirm(tr("common.launchAgentSortProjectsShared"))) return;
    setBusy(true);
    try {
      await api(`/api/projects/${encodeURIComponent(project.id)}/files/sort`, { method: "POST", body: JSON.stringify({}) });
      await onStarted?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className={`file-sort-btn${running ? " running" : ""}`} onClick={start} disabled={busy} title={running ? tr("projects.sortingProgressOpenAgent") : tr("projects.sortFilesAgent")}>
      {busy ? tr("common.starting") : running ? tr("projects.sorting") : tr("common.sort")}
    </button>
  );
}

export function FileSortPanel({ project, api, sort, onChanged, showTrash = true }) {
  const [restoring, setRestoring] = useState("");
  const dismissKey = `file-sort-dismissed-${project.id}`;
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(dismissKey) || ""; } catch { return ""; }
  });
  if (!sort) return null;
  const { status, deleted = [], trash = [] } = sort;

  function dismiss() {
    setDismissed(sort.finishedAt);
    try { localStorage.setItem(dismissKey, sort.finishedAt); } catch { /* stockage indisponible: fermeture pour la session seulement */ }
  }

  async function restore(item) {
    setRestoring(item.id);
    try {
      const result = await api(`/api/projects/${encodeURIComponent(project.id)}/files/trash/${encodeURIComponent(item.id)}/restore`, { method: "POST", body: JSON.stringify({}) });
      if (result.restoredAs !== item.name) noyauAlert(tr("projects.restoredNameWasTaken", result.restoredAs));
      await onChanged?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setRestoring("");
    }
  }

  async function deleteForever(item) {
    if (!await noyauConfirm(tr("common.permanentlyDeletePermanentIrreversibleDeletion", item.name, bytes(item.size)), { tone: "danger", confirmLabel: tr("common.deletePermanently") })) return;
    setRestoring(item.id);
    try {
      await api(`/api/projects/${encodeURIComponent(project.id)}/files/trash/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      await onChanged?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setRestoring("");
    }
  }

  async function emptyTrash() {
    const size = bytes(trash.reduce((sum, item) => sum + (item.size || 0), 0));
    if (!await noyauConfirm(trCount(trash.length, "projects.emptyTrashFilePermanentIrreversible", "projects.emptyTrashFilesPermanentIrreversible", size))) return;
    setRestoring("all");
    try {
      await api(`/api/projects/${encodeURIComponent(project.id)}/files/trash`, { method: "DELETE" });
      await onChanged?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setRestoring("");
    }
  }

  return (
    <div className="file-sort">
      {status === "running" && (
        <div className="file-sort-running">
          <i />{" "}{tr("projects.sorting")}{" "}{deleted.length > 0 && tr("projects.trashNow", deleted.length)}
        </div>
      )}
      {status === "stale" && <div className="file-sort-running stale">{tr("projects.lastSortDidNotFinish")}</div>}
      {status === "done" && sort.finishedAt && dismissed !== sort.finishedAt && (
        <div className="file-sort-done">
          <span>{deleted.length} {tr(deleted.length > 1 ? "files" : "file")}{" "}{tr("projects.trash")}{" "}{bytes(sort.freedBytes)}{" "}{tr("projects.freed")}</span>
          <button type="button" onClick={dismiss} aria-label={tr("common.close")} title={tr("common.close")}>×</button>
        </div>
      )}
      {showTrash && trash.length > 0 && (
        <details className="file-sort-trash">
          <summary>
            <span>{tr("common.trash")}</span>
            <strong>{trash.length} {tr(trash.length > 1 ? "files" : "file")} · {bytes(trash.reduce((sum, item) => sum + (item.size || 0), 0))}</strong>
          </summary>
          <div className="file-sort-trash-actions">
            <small>{tr("projects.automaticPurgeAfter30Days")}</small>
            <button type="button" className="danger" onClick={emptyTrash} disabled={Boolean(restoring)}>{restoring === "all" ? tr("common.deleting") : tr("common.emptyTrash")}</button>
          </div>
          <ul>
            {[...trash].reverse().map((item) => (
              <li key={item.id}>
                <span>
                  <b title={item.name}>{item.name}</b>
                  <small>{bytes(item.size)} · {item.reason}{" "}{tr("projects.erased")}{" "}{daysLeft(item.expiresAt)} j</small>
                </span>
                <button type="button" onClick={() => restore(item)} disabled={Boolean(restoring)}>{restoring === item.id ? "…" : tr("common.restore")}</button>
                <button type="button" className="danger" onClick={() => deleteForever(item)} disabled={Boolean(restoring)}>{tr("common.deletePermanently")}</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
