// SPDX-License-Identifier: AGPL-3.0-only
// "Update all": legacy engines (Claude Code, Codex, Antigravity) and registry engines, one after another.
// A running agent keeps its version until restarted; nothing is restarted here.

// What would be updated, and what is left out with the reason.
export function updatePlan({ engineUpdates, providers }) {
  const plan = { update: [], skipped: [] };
  for (const view of engineUpdates?.list() || []) {
    if (!view.installed) continue;
    if (view.updating) plan.skipped.push({ id: view.engine, label: view.label, reason: "update already running" });
    else if (view.available) plan.update.push({ id: view.engine, label: view.label, kind: "builtin", from: view.installed, to: view.latest });
  }
  for (const view of providers?.list() || []) {
    if (view.custom || !view.installed) continue;
    if (view.installing) plan.skipped.push({ id: view.id, label: view.label, reason: "installation already running" });
    else if (view.available && view.updatable) plan.update.push({ id: view.id, label: view.label, kind: "registry", from: view.version, to: view.latest });
    else if (view.available) plan.skipped.push({ id: view.id, label: view.label, reason: "manual update" });
    else if (view.updatable && !view.latest) plan.skipped.push({ id: view.id, label: view.label, reason: "latest version unknown: use “Reinstall / update”" });
  }
  return plan;
}

export async function updateAll({ engineUpdates, providers }) {
  const plan = updatePlan({ engineUpdates, providers });
  const updated = [];
  const failed = [];
  // One after another: two simultaneous "npm install -g" step on each other.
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
