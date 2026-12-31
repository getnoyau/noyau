// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Noyau moved to another computer, user name or folder: the paths its state files hold still name the old place.
// Run at start, before anything reads those files. A path is only changed when nothing exists at the old place and
// something does at the new one; each changed file is copied first. Messages are never rewritten.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./json-file.js";
import { claudeSlug, createMapping, isPathKey, mapPathFields } from "./path-mapping.js";

/** State that names folders of this machine and follows a move. A name ending in "/" is a folder of JSON files. */
export const MAPPED_STATE = Object.freeze([
  "sessions.json", "projects.json", "modules.json", "features.json", "agent-archives.json", "quota-links.json",
  "automations.json", "claude-accounts.json", "codex-accounts.json", "engine-accounts.json", "git-links.json",
  "linked-environments.json", "mobile-releases.json", "reviews.json", "task-reviews.json", "agent-settings/",
  "mcp-servers.json", "playbooks.json", "pr-reviews/state.json", "skills-meta.json", "thread-settings.json", "workflows/state.json",
]);

/** State that holds paths and is handled otherwise, with the reason. */
export const OTHER_PATH_STATE = Object.freeze({
  "profiles.json": "the profile service heals default places; a chosen place is left to its owner",
  "map-scan.json": "cache, rebuilt by the next scan",
  "storage-usage.json": "cache, measured again",
  "quota-stats/": "cache, rebuilt from the engine logs",
  "prompt-recaps.json": "text of messages",
  "backup/restore-report.json": "what the last restore did, as it was then",
  "peers/standby.json": "what differed when this machine was replaced, as it was then",
  "peers/takeover-result.json": "what the last takeover did, as it was then",
});

/** State that holds no absolute path. A new state file is declared in one of the three lists (data-move.test.js). */
export const PATHLESS_STATE = Object.freeze([
  "access-setups.json", "api-tokens.json", "auth-settings.json", "autonomy-yields.json", "background-alerts.json",
  "biometric-devices.json", "calendar-subscriptions.json", "chrome-allowed-sites.json", "comment-account-leases.json",
  "comments.json", "credential-broker/grants.json", "engine-enablement.json", "engine-privacy/gemini-system-settings.json",
  "finance-banks.json", "finance-categories.json", "folder-sharing.json", "groceries-prices.json", "groceries-region.json",
  "groceries.json", "handled-changes.json", "invitations.json", "knowledge-config.json", "last-crash.json",
  "known-devices.json", "linear-accounts.json", "listen-host-fresh-install.json", "listen-host-migration.json", "location.json", "login-sessions.json", "mac-permissions.json", "map-overrides.json",
  "map-providers.json", "message-outbox.json", "mcp-oauth-tokens.json", "native-push-devices.json", "not-questions.json", "ollama.json",
  "opencode/ollama.json", "passkeys.json", "peers/groups.json", "peers/identity.json", "peers/takeover.json", "peers/took.json", "peers/votes.json", "peers/restarts.json", "plans.json", "playbook-evals.json", "plugins/agent-access.json",
  "plugins/updates.json", "power-state.json", "profile-activity.json", "project-order.json", "provider-state.json",
  "push-subscriptions.json", "recipe-import-jobs.json", "reminders.json", "retired-profiles.json", "server.json",
  "storage-maintenance.json", "subscription-shares.json", "subscriptions.json", "teams.json", "thread-pins.json",
  "todo-boards.json", "todo-seen.json", "update/check.json", "update/status.json", "update/service-upgrade.json", "unsent-drafts.json", "upload-names.json", "usage-prices.json",
  "vapid.json",
]);

export const LOCATION_FILE = "location.json";
const ENGINE_KEYS = new Set(["claude", "codex", "antigravity"]);
// autonomy.sources.claude is a list of transcript paths under an engine name.
const holdsPath = (key) => isPathKey(key) || ENGINE_KEYS.has(key);
const HOME_ROOT = /^\/(?:home|Users)\/[^/]+/;
const CLAUDE_FOLDER = /(claude[^\n]*\/projects\/)([^/]+)/;

// One look at the first two folders spares a slow one per file under an absent home (/home is an automount on macOS).
function cachedExists(exists = existsSync) {
  const known = new Map();
  const look = (file) => {
    if (!known.has(file)) known.set(file, exists(file));
    return known.get(file);
  };
  return (file) => {
    const top = file.split("/").slice(0, 3).join("/");
    return (top === file || look(top)) && look(file);
  };
}

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);

async function stateFiles(dataDir) {
  const files = [];
  for (const name of MAPPED_STATE) {
    if (!name.endsWith("/")) { files.push(name); continue; }
    const inside = await fs.readdir(path.join(dataDir, name)).catch(() => []);
    files.push(...inside.filter((item) => item.endsWith(".json")).map((item) => `${name}${item}`));
  }
  return files;
}

function eachPath(value, visit, key = "") {
  if (typeof value === "string") { if (value.startsWith("/") && holdsPath(key)) visit(value); return; }
  if (Array.isArray(value)) { for (const item of value) eachPath(item, visit, key); return; }
  if (!value || typeof value !== "object") return;
  for (const [name, item] of Object.entries(value)) {
    if (name.startsWith("/")) visit(name);
    eachPath(item, visit, name);
  }
}

/** Without a record of the last start: the old data folder and home, read from what the state still names. */
async function inferOrigin(dataDir, home, exists) {
  const count = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  const dataDirs = new Map();
  const profiles = await readJson(path.join(dataDir, "profiles.json")) || {};
  for (const [id, profile] of Object.entries(profiles)) {
    const file = String(profile?.todoFile || "");
    const member = `/profiles/${id}/TO DO.md`;
    const old = file.endsWith(member) ? file.slice(0, -member.length) : /\/(?:\.data|\.noyau\/data)\/TO DO\.md$/.test(file) ? path.dirname(file) : null;
    if (old && old !== dataDir && !exists(file)) count(dataDirs, old);
  }
  const homes = new Set();
  for (const name of await stateFiles(dataDir)) {
    eachPath(await readJson(path.join(dataDir, name)), (value) => {
      const root = value.match(HOME_ROOT)?.[0];
      if (root && root !== home && !exists(root) && exists(`${home}${value.slice(root.length)}`)) homes.add(root);
    });
  }
  return { dataDirs: [...dataDirs.keys()], homes: [...homes] };
}

function relocator(origin, to, exists) {
  const homes = origin.homes.map((home) => createMapping({ home }, { home: to.home }));
  const folders = [
    ...origin.dataDirs.map((dataDir) => createMapping({ dataDir }, { dataDir: to.dataDir })),
    ...(origin.workspaceRoot ? [createMapping({ workspaceRoot: origin.workspaceRoot }, { workspaceRoot: to.workspaceRoot })] : []),
  ];
  // A Claude project folder is named after a path, also when the path around it was already brought over.
  const renamed = (value) => value.replace(CLAUDE_FOLDER, (_, head, folder) => `${head}${[...folders, ...homes].reduce((name, map) => map.slug(name), folder)}`);
  const through = (maps, value) => maps.reduce((result, map) => map(result), value);
  return (value) => {
    if (!value.startsWith("/") || exists(value)) return value;
    const moved = through(homes, value);
    for (const candidate of [through(folders, value), through(folders, moved), moved]) {
      for (const next of [renamed(candidate), candidate]) if (next !== value && exists(next)) return next;
    }
    return value;
  };
}

const namesOrigin = (value, origin) => [...origin.homes, ...origin.dataDirs, ...(origin.workspaceRoot ? [origin.workspaceRoot] : [])]
  .some((old) => value === old || value.startsWith(`${old}/`) || value.includes(`/${claudeSlug(old)}`));

// A path inside a sentence: it ends at a space or at punctuation that closes the sentence.
const TEXT_PATH = /\/(?:home|Users|var|srv|opt|mnt|media|Volumes)\/[^\s"'`<>()|,;]*[^\s"'`<>()|,;.:!?]/g;

// Scheduled tasks are instructions an agent follows again and again: a path in them follows the move too. Only a path with
// nothing at the old place and something at the new one.
async function repairPrompts({ dataDir, home, workspaceRoot, origin = { homes: [], dataDirs: [] }, exists, log }) {
  const file = path.join(dataDir, "automations.json");
  const text = await fs.readFile(file, "utf8").catch(() => null);
  let value;
  try { value = JSON.parse(text ?? ""); } catch { return; }
  const prompts = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    for (const [name, item] of Object.entries(node)) {
      if (name === "prompt" && typeof item === "string") prompts.push([node, item]);
      else visit(item);
    }
  };
  visit(value);
  const homes = new Set(origin.homes);
  for (const [, prompt] of prompts) {
    for (const found of prompt.match(TEXT_PATH) || []) {
      const root = found.match(HOME_ROOT)?.[0];
      if (root && root !== home) homes.add(root);
    }
  }
  const relocate = relocator({ ...origin, homes: [...homes] }, { dataDir, home, workspaceRoot }, exists);
  let mapped = 0;
  for (const [node, prompt] of prompts) {
    node.prompt = prompt.replace(TEXT_PATH, (old) => {
      const next = relocate(old);
      if (next !== old) mapped += 1;
      return next;
    });
  }
  if (!mapped) return;
  const folder = path.join(dataDir, "path-moves", `${new Date().toISOString().replace(/[:.]/g, "-")}-prompts`);
  const { mode } = await fs.stat(file);
  await writeFileAtomic(path.join(folder, "automations.json"), /** @type {string} */ (text), { dirMode: 0o700 });
  await writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, { mode: mode & 0o777 });
  log(`Scheduled tasks: ${mapped} paths in their instructions now point here. Copy: ${folder}`);
}

/**
 * @param {{ dataDir: string, home: string, platform: string, workspaceRoot: string, exists?: (file: string) => boolean, log?: (line: string) => void }} options
 * @returns the report of what was mapped, or null when there was nothing to do
 */
export async function followMove({ dataDir, home, platform, workspaceRoot, exists: rawExists, log = console.warn }) {
  const exists = cachedExists(rawExists);
  const here = { dataDir, home, platform, workspaceRoot };
  const recordFile = path.join(dataDir, LOCATION_FILE);
  const record = await readJson(recordFile);
  const moved = !record || record.pending || ["dataDir", "home", "platform", "workspaceRoot"].some((key) => record[key] !== here[key]);
  // Also after a move already followed: instructions written before it may still name the old home.
  if (!moved) { await repairPrompts({ dataDir, home, workspaceRoot, exists, log }); return null; }

  const origin = record?.pending || (record?.dataDir
    ? {
      dataDirs: record.dataDir === dataDir ? [] : [record.dataDir],
      homes: record.home && record.home !== home ? [record.home] : [],
      workspaceRoot: record.workspaceRoot !== workspaceRoot ? record.workspaceRoot : undefined,
    }
    : await inferOrigin(dataDir, home, exists));
  const save = (value) => writeFileAtomic(recordFile, `${JSON.stringify(value, null, 2)}\n`);
  if (!origin.dataDirs.length && !origin.homes.length && !origin.workspaceRoot) { await repairPrompts({ dataDir, home, workspaceRoot, exists, log }); await save(here); return null; }

  // Kept until the end: a start interrupted halfway finishes with the same origin.
  await save({ ...(record || {}), pending: origin });
  const relocate = relocator(origin, here, exists);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const folder = path.join(dataDir, "path-moves", stamp);
  const report = { at: new Date().toISOString(), from: origin, to: here, mapped: 0, unmapped: 0, files: {} };
  for (const name of await stateFiles(dataDir)) {
    const file = path.join(dataDir, name);
    const text = await fs.readFile(file, "utf8").catch(() => null);
    let value;
    try { value = JSON.parse(text ?? ""); } catch { continue; }
    let mapped = 0;
    let unmapped = 0;
    const next = mapPathFields(value, (old) => {
      const result = relocate(old);
      if (result !== old) mapped += 1;
      else if (namesOrigin(old, origin) && !exists(old)) unmapped += 1;
      return result;
    }, "", holdsPath);
    if (mapped || unmapped) report.files[name] = { mapped, unmapped };
    report.mapped += mapped;
    report.unmapped += unmapped;
    if (!mapped) continue;
    const { mode } = await fs.stat(file);
    await writeFileAtomic(path.join(folder, name), /** @type {string} */ (text), { dirMode: 0o700 });
    await writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, { mode: mode & 0o777 });
  }
  await writeFileAtomic(path.join(folder, "report.json"), `${JSON.stringify(report, null, 2)}\n`, { dirMode: 0o700 });
  await repairPrompts({ dataDir, home, workspaceRoot, origin, exists, log });
  await save(here);
  log(`Noyau was moved: ${report.mapped} stored paths now point here, ${report.unmapped} have no file at the new place. Copies and report: ${folder}`);
  return report;
}
