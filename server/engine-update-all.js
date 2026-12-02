// SPDX-License-Identifier: AGPL-3.0-only
// « Tout mettre à jour » : moteurs historiques (Claude Code, Codex, Antigravity) et moteurs du registre, l'un après l'autre.
// Un agent déjà lancé garde sa version jusqu'à sa relance ; rien n'est relancé ici.

// Ce qui serait mis à jour, et ce qui est laissé de côté avec la raison.
export function updatePlan({ engineUpdates, providers }) {
  const plan = { update: [], skipped: [] };
  for (const view of engineUpdates?.list() || []) {
    if (!view.installed) continue;
    if (view.updating) plan.skipped.push({ id: view.engine, label: view.label, reason: "mise à jour déjà en cours" });
    else if (view.available) plan.update.push({ id: view.engine, label: view.label, kind: "builtin", from: view.installed, to: view.latest });
  }
  for (const view of providers?.list() || []) {
    if (view.custom || !view.installed) continue;
    if (view.installing) plan.skipped.push({ id: view.id, label: view.label, reason: "installation déjà en cours" });
    else if (view.available && view.updatable) plan.update.push({ id: view.id, label: view.label, kind: "registry", from: view.version, to: view.latest });
    else if (view.available) plan.skipped.push({ id: view.id, label: view.label, reason: "mise à jour manuelle" });
    else if (view.updatable && !view.latest) plan.skipped.push({ id: view.id, label: view.label, reason: "dernière version inconnue : utilise « Réinstaller / mettre à jour »" });
  }
  return plan;
}

export async function updateAll({ engineUpdates, providers }) {
  const plan = updatePlan({ engineUpdates, providers });
  const updated = [];
  const failed = [];
  // L'un après l'autre : deux « npm install -g » simultanés se marchent dessus.
  for (const item of plan.update) {
    try {
      const result = item.kind === "builtin" ? await engineUpdates.install(item.id) : await providers.install(item.id);
      updated.push({ ...item, to: result.installed || result.version || item.to, changed: Boolean(result.changed) });
    } catch (error) {
      failed.push({ ...item, error: error.message });
    }
  }
  return { updated, failed, skipped: plan.skipped };
}
