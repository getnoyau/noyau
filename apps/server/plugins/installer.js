// SPDX-License-Identifier: AGPL-3.0-only
// Two-step plugin installation (stage without execution, then confirm permissions), SDK injection, and uninstall/trash.
import fs from "node:fs/promises";
import path from "node:path";
import { permissionInfo } from "../../../packages/shared/plugin-manifest.js";
import { swallow } from "../observability.js";
import { OFFICIAL_SOURCE, stageRegistryPlugin } from "./registry.js";

const STAGING_TTL_MS = 60 * 60_000;
const STAGING_MAX_PREVIEWS = 32;
const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const now = () => new Date().toISOString();

const publicSource = (source) => source.kind === "registry"
  ? { kind: "registry", id: source.id, version: source.version, commit: source.commit }
  : source.kind === "folder" ? { kind: "folder", path: source.path }
  : source.kind === "git" ? { kind: "git", url: source.url, ...(source.ref ? { ref: source.ref } : {}) }
  : { kind: "archive", name: String(source.name || "archive.tgz").slice(0, 120) };

export async function readPluginIcon(dir, manifest) {
  if (!manifest.icon || !manifest.icon.toLowerCase().endsWith(".svg")) return null;
  const text = await fs.readFile(path.join(dir, manifest.icon), "utf8").catch(() => null);
  return text && text.length <= 50_000 ? text : null;
}

export function summarizeContributes(contributes) {
  return Object.fromEntries(
    Object.entries(contributes).map(([key, value]) => [key, Array.isArray(value) ? value.length : value ? 1 : 0]).filter(([, count]) => count),
  );
}

// Named list of what a plugin adds, for the catalog detail: views, widgets, panels, commands and agent tools.
export function contributionFeatures(contributes = {}) {
  const named = (kind, list, label) => (Array.isArray(list) ? list.slice(0, 20).map((item) => ({ kind, label: String(label(item) || "").slice(0, 80) })).filter((item) => item.label) : []);
  return [
    ...named("view", contributes.views, (item) => item.title),
    ...named("widget", contributes.widgets, (item) => item.title),
    ...named("panel", contributes.panels, (item) => item.title),
    ...named("command", contributes.commands, (item) => item.title),
    ...named("command", contributes.slashCommands, (item) => `/${item.name}`),
    ...named("tool", contributes.tools, (item) => item.name),
    ...named("schedule", contributes.schedules, (item) => item.title || item.id),
  ];
}

export async function sweepStagedPreviews(service) {
  const current = service.clock();
  for (const [token, item] of service.staged) {
    if (current - item.at > STAGING_TTL_MS) {
      service.staged.delete(token);
      await fs.rm(item.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function stageThirdPartyPlugin(service, source) {
  await sweepStagedPreviews(service);
  const fromRegistry = source?.kind === "registry";
  let staged;
  if (fromRegistry) {
    const id = String(source.id || "").trim();
    if (!id) throw fail("Indiquez le plugin du catalogue.", 400);
    const { index, signature } = await service.registry.fetchIndex();
    staged = await stageRegistryPlugin(
      { index, signature, id, version: source.version ? String(source.version).trim() : "" },
      service.dir("staging"),
      { publicKey: service.registry.publicKey, stage: service.registry.stage },
    );
    source = { kind: "registry", id, version: staged.manifest.version, commit: staged.registry.commit };
  } else {
    // Only Noyau publishes under github.com/getnoyau: its repositories may use the reserved prefix. They stay unverified.
    staged = await service.registry.stage(source, service.dir("staging"), { official: source?.kind === "git" && OFFICIAL_SOURCE.test(String(source.url || "")) });
  }
  const { manifest } = staged;
  if (service.bundled.has(manifest.id)) {
    await fs.rm(staged.dir, { recursive: true, force: true });
    throw fail("This ID belongs to a built-in plugin.", 409);
  }
  if (service.staged.size >= STAGING_MAX_PREVIEWS) await discardStagedPlugin(service, service.staged.keys().next().value);
  const token = path.basename(staged.dir);
  const current = service.thirdParty.get(manifest.id);
  const previous = service.granted(manifest.id);
  service.staged.set(token, { ...staged, source: publicSource(source), at: service.clock() });
  return {
    token, id: manifest.id, name: manifest.name, version: manifest.version, description: manifest.description, author: manifest.author, license: manifest.license,
    homepage: manifest.homepage || null, verified: fromRegistry, compatible: service.compatible(manifest), noyau: manifest.noyau,
    permissions: manifest.permissions.map((permission) => ({ ...permissionInfo(permission), added: Boolean(current) && !previous.includes(permission) })),
    contributes: summarizeContributes(manifest.contributes), features: contributionFeatures(manifest.contributes), warnings: staged.warnings, bytes: staged.bytes,
    replaces: current ? current.manifest.version : null,
  };
}

export async function confirmThirdPartyPlugin(service, token, { accepted = [] } = {}) {
  const staged = service.staged.get(token);
  if (!staged || service.clock() - staged.at > STAGING_TTL_MS) throw fail("Preparation expired: restart the installation.", 410);
  const { manifest } = staged;
  if (!service.compatible(manifest)) throw fail(`Ce plugin demande Noyau ${manifest.noyau}.`, 409);
  const missing = manifest.permissions.filter((permission) => !accepted.includes(permission));
  if (missing.length) throw fail(`Permissions to accept: ${missing.join(", ")}.`, 422);
  service.staged.delete(token);
  const target = service.dir("installed", manifest.id, manifest.version);
  const previous = service.state(manifest.id);
  service.runtime.stop(manifest.id);
  await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(staged.root, target);
  await fs.rm(staged.dir, { recursive: true, force: true });
  await providePluginSdk(service.sdkDir, target);
  for (const name of await fs.readdir(path.dirname(target)).catch(() => [])) {
    if (name !== manifest.version) await fs.rm(path.join(path.dirname(target), name), { recursive: true, force: true });
  }
  service.thirdParty.set(manifest.id, { manifest, dir: target, icon: await readPluginIcon(target, manifest) });
  service.runtime.reset(manifest.id);
  await service.store.set(manifest.id, {
    installed: true, enabled: previous?.enabled ?? true, availability: previous?.availability || manifest.availability,
    granted: manifest.permissions, version: manifest.version, source: staged.source, settings: previous?.settings || {},
    // An update keeps the sealed keys, and AI stays off where an administrator turned it off.
    ...(previous?.secrets ? { secrets: previous.secrets } : {}), ...(previous?.aiOff ? { aiOff: true } : {}),
    installedAt: previous?.installedAt || now(), updatedAt: now(), ...(previous?.legacyImported ? { legacyImported: previous.legacyImported } : {}),
  });
  await service.importLegacyData(manifest.id);
  return service.describe(manifest.id);
}

export async function discardStagedPlugin(service, token) {
  const staged = service.staged.get(token);
  if (!staged) return;
  service.staged.delete(token);
  await fs.rm(staged.dir, { recursive: true, force: true });
}

// Supplies the SDK inside the plugin's own node_modules so packages stay small. @noyau/plugin-sdk is its former name,
// still imported by plugins published before the rename.
export const PLUGIN_SDK_NAMES = ["@getnoyau/plugin-sdk", "@noyau/plugin-sdk"];
export async function providePluginSdk(sdkDir, codeDir) {
  for (const name of PLUGIN_SDK_NAMES) {
    const target = path.join(codeDir, "node_modules", ...name.split("/"));
    if (await fs.stat(target).then(() => true, () => false)) continue;
    await fs.mkdir(target, { recursive: true });
    for (const file of ["package.json", "index.js", "blocks.js", "offline.js", "page.js"]) {
      await fs.copyFile(path.join(sdkDir, file), path.join(target, file)).catch(swallow("plugin.sdk.copy", { ignore: ["ENOENT"] }));
    }
  }
}

export async function uninstallPlugin(service, id, { purge = false } = {}) {
  service.require(id);
  const current = service.state(id);
  if (!current?.installed) throw fail("Plugin not installed.", 409);
  await service.purgeAccountSecrets(id);
  await service.files.purge(id);
  if (service.bundled.has(id)) {
    await service.store.set(id, { ...current, installed: false, enabled: false, granted: [], updatedAt: now() });
    await service.syncLegacy(id);
    return service.describe(id);
  }
  service.runtime.stop(id);
  await fs.rm(service.dir("installed", id), { recursive: true, force: true });
  if (purge) {
    await fs.mkdir(service.dir("trash"), { recursive: true });
    const data = service.dir("data", id);
    if (await fs.stat(data).then(() => true, () => false)) await fs.rename(data, service.dir("trash", `${id}-${Date.now()}`));
    service.storageStore.evictPlugin(id);
  }
  service.thirdParty.delete(id);
  await service.devices.removePlugin(id);
  await service.store.remove(id);
  await service.clearRequests(id);
  return { id, removed: true, purged: purge };
}
