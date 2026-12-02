// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

// Scripts de projet (noyau.json) dans la palette, et leurs raccourcis clavier globaux.
export async function runProjectScript(api, projectId, scriptId, { sessionId = null, openPreview = false } = {}) {
  // Fenêtre ouverte pendant le geste de l'utilisateur : un window.open après un await serait bloqué.
  const preview = openPreview ? window.open("about:blank", "_blank") : null;
  let run;
  try {
    run = await api(`/api/projects/${projectId}/scripts/${scriptId}/run`, { method: "POST", body: JSON.stringify(sessionId ? { sessionId } : {}) });
  } catch (error) { preview?.close(); throw error; }
  if (!run?.previewUrl) { preview?.close(); return run; }
  if (preview) waitThenOpen(api, projectId, scriptId, sessionId, preview, run.previewUrl);
  return run;
}

// Attend que le serveur réponde (ou s'arrête) avant d'afficher l'aperçu, sans bloquer l'appelant.
async function waitThenOpen(api, projectId, scriptId, sessionId, preview, url) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const { runs = [] } = await api(`/api/projects/${projectId}/scripts${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ""}`).catch(() => ({}));
    const current = runs.find((item) => item.id === scriptId);
    if (!current || ["ready", "failed", "succeeded", "stopped"].includes(current.state)) break;
    if (current.state === "running" && !current.port) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!preview.closed) preview.location.href = url;
}

export function shortcutMatches(shortcut, event) {
  const parts = String(shortcut || "").split("+");
  const key = parts.pop();
  const mods = new Set(parts);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");
  const want = {
    ctrl: mods.has("ctrl") || (mods.has("mod") && !mac),
    meta: mods.has("meta") || (mods.has("mod") && mac),
    alt: mods.has("alt"),
    shift: mods.has("shift"),
  };
  return event.key?.toLowerCase() === key && event.ctrlKey === want.ctrl && event.metaKey === want.meta && event.altKey === want.alt && event.shiftKey === want.shift;
}

export function useProjectScriptCatalog(api, { refreshKey = 0 } = {}) {
  const [catalog, setCatalog] = useState([]);
  useEffect(() => {
    let alive = true;
    api("/api/project-scripts").then((value) => { if (alive) setCatalog(value.projects || []); }).catch(() => {});
    return () => { alive = false; };
  }, [api, refreshKey]);
  useEffect(() => {
    const bound = catalog.flatMap((project) => project.scripts.filter((script) => script.shortcut).map((script) => ({ project, script })));
    if (!bound.length) return undefined;
    const onKey = (event) => {
      if (event.target?.closest?.(".xterm, input, textarea, [contenteditable=true]")) return;
      const hit = bound.find(({ script }) => shortcutMatches(script.shortcut, event));
      if (!hit) return;
      event.preventDefault();
      runProjectScript(api, hit.project.projectId, hit.script.id, { openPreview: hit.script.autoOpenPreview }).catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [api, catalog]);
  return catalog;
}
