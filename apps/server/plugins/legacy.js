// SPDX-License-Identifier: AGPL-3.0-only
// Former built-in modules (calendar, groceries, budget): upgrade migration, one-time data import,
// and legacy path/tool aliases while older app builds still call them.
// TODO remove after store review 0.285.
import fs from "node:fs/promises";
import { swallow } from "../observability.js";
import { importBudgetData, importCalendarData, importGroceriesData } from "./legacy-data.js";
import { SHARED_SEGMENT, storageKey } from "./storage.js";

export const LEGACY_MODULES = {
  "noyau-calendar": { module: "calendar", routes: [/^\/api\/calendar(?:\/|$)/], tools: ["calendar"], prefix: "/api/calendar", toolAliases: { calendar: "calendar" }, importData: importCalendarData },
  "noyau-groceries": { module: "groceries", routes: [/^\/api\/(?:mobile\/)?groceries(?:\/|$)/], tools: [], prefix: "/api/groceries", importData: importGroceriesData },
  "noyau-budget": { module: "budget", routes: [/^\/api\/finance(?:\/|$)/], tools: [], prefix: "/api/finance", importData: importBudgetData },
};

const now = () => new Date().toISOString();

// Seeds initial plugin state from legacy features.json toggles and queues uninstalled legacy modules for catalogue reinstall.
export async function migrateLegacyModules({ bundled, thirdParty, store, legacyModules }) {
  const legacy = legacyModules();
  const changes = [];
  for (const [id, { manifest }] of bundled) {
    if (store.get(id)) continue;
    const module = LEGACY_MODULES[id]?.module;
    changes.push([id, {
      installed: true, enabled: module ? legacy[module] === true : false, availability: manifest.availability,
      granted: manifest.permissions, version: manifest.version, source: { kind: "bundled" }, installedAt: now(), updatedAt: now(),
    }]);
  }
  for (const [id, { module }] of Object.entries(LEGACY_MODULES)) {
    if (bundled.has(id) || thirdParty.has(id)) continue;
    const state = store.get(id);
    if (state?.reinstall) continue;
    const wasOn = state ? state.source?.kind === "bundled" && state.installed === true && state.enabled === true : legacy[module] === true;
    if (wasOn) changes.push([id, { installed: false, enabled: false, reinstall: { availability: state?.availability || "members", queuedAt: now() }, updatedAt: now() }]);
    else if (state?.source?.kind === "bundled") await store.remove(id);
  }
  if (changes.length) await store.setMany(changes);
}

export function pendingLegacyReinstalls(store) {
  return Object.entries(store.all())
    .filter(([id, state]) => state?.reinstall && LEGACY_MODULES[id])
    .map(([id, state]) => ({ id, module: LEGACY_MODULES[id].module, error: state.reinstall.error || null, failedAt: state.reinstall.failedAt || null }));
}

// Runs after boot (and on admin banner retry) from signed catalogue only; accepts permissions since the module already ran with them.
export async function reinstallPendingLegacy(service) {
  const results = [];
  for (const { id } of pendingLegacyReinstalls(service.store)) {
    const pending = service.state(id).reinstall;
    let token = null;
    try {
      const preview = await service.stage({ kind: "registry", id });
      token = preview.token;
      if (preview.id !== id) throw Object.assign(new Error("The catalog returned a different plugin."), { statusCode: 502 });
      await service.confirm(token, { accepted: preview.permissions.map((permission) => permission.id) });
      token = null;
      await service.update(id, { enabled: true, availability: pending.availability });
      results.push({ id, reinstalled: true });
    } catch (error) {
      if (token) await service.discard(token).catch(() => {});
      await service.store.set(id, { ...service.state(id), installed: false, enabled: false, reinstall: { ...pending, error: error.message, failedAt: now() }, updatedAt: now() });
      results.push({ id, reinstalled: false, error: error.message });
    }
  }
  return results;
}

// Copies former module data files once into plugin storage; existing plugin keys always win.
export async function importLegacyModuleData(service, id) {
  const legacy = LEGACY_MODULES[id];
  if (!legacy?.importData || service.state(id)?.legacyImported) return false;
  const { shared = {}, accounts = {}, secrets = {}, devices = [], files = [] } = await legacy.importData({
    dataDir: service.dataDir,
    primaryProfileId: service.primaryProfileId(),
  }) || {};
  const write = (segment, values) => service.writeStorage(id, segment, (data) => {
    for (const [key, value] of Object.entries(values)) if (!(storageKey(key) in data)) data[storageKey(key)] = value;
  });
  if (Object.keys(shared).length) await write(SHARED_SEGMENT, shared);
  for (const [profileId, values] of Object.entries(accounts)) if (Object.keys(values || {}).length) await write(profileId, values);
  for (const [profileId, values] of Object.entries(secrets)) {
    for (const [name, value] of Object.entries(values || {})) if (typeof value === "string" && value) await service.writeAccountSecret(id, profileId, name, value);
  }
  if (devices.length) await service.devices.importHashes(id, devices);
  // Keep originals beside with 0600 (may hold plain secrets) so a purged uninstall does not re-import them.
  for (const file of files) {
    await fs.rename(file, `${file}.imported`).then(() => fs.chmod(`${file}.imported`, 0o600)).catch(swallow("plugin.legacy-import.set-aside", { ignore: ["ENOENT"] }));
  }
  await service.store.set(id, { ...service.state(id), legacyImported: now() });
  return true;
}

export function resolveLegacyRoute(bundled, pathname) {
  for (const [id, legacy] of Object.entries(LEGACY_MODULES)) {
    if (!legacy.prefix || bundled.has(id)) continue;
    if (pathname === legacy.prefix || pathname.startsWith(`${legacy.prefix}/`)) return { id, path: pathname.slice(legacy.prefix.length) || "/" };
  }
  return null;
}

export function resolveToolAlias(bundled, name) {
  for (const [id, legacy] of Object.entries(LEGACY_MODULES)) {
    const tool = legacy.toolAliases?.[name];
    if (tool && !bundled.has(id)) return `p_${id.replace(/-/g, "_")}__${tool}`.slice(0, 64);
  }
  return null;
}
