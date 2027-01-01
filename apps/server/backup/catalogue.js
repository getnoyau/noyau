// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What a backup holds: every entry of the data folder has a category here (catalogue.test.js reads the server code to
// check none is missing), engine folders outside it are listed, and the options pick among the categories.
import fs from "node:fs/promises";
import path from "node:path";

export const CATEGORIES = ["core", "conversations", "attachments", "projectFiles", "code", "secrets"];
export const DEFAULT_LIMIT_BYTES = 100 * 1024 * 1024;

const names = (text) => text.split(/\s+/).filter(Boolean);
/** First segment of a path in the data folder → category. */
const DATA = new Map([
  ...names(`TO~DO.md acp-usage admin-audit.jsonl agent-archives.json agent-memory agent-settings agent-skills ai auth-settings.json
    automations.json autonomy-yields.json avatars background-alerts.json change-requests.json chrome-allowed-sites.json claude-accounts.json
    codex-accounts.json comment-account-leases.json comments comments.json engine-accounts.json engine-enablement.json
    engine-privacy engine-switches enable-banking.json features.json file-deliveries finance-banks.json finance-categories.json
    finance.json folder-sharing.json gateway git-links.json git-providers groceries-prices.json groceries-region.json
    groceries.json handled-changes.json instance-id journey knowledge-config.json map-overrides.json map-providers.json
    map-scan.json mission-journals mobile-releases.json module-trackers modules.json native-connection.json
    not-questions.json note-files notebooks.json notes.json notification-feed.json ollama.json plans.json playbook-evals.json
    playbooks-marks.json playbooks.json plugins power-state.json pr-reviews profile-activity.json profiles profiles.json
    project-files-folders project-files-sort project-memory project-order.json project-servers.json projects.json
    prompt-recaps.json reminders.json provider-state.json quota-links.json quota-stats recipe-import-jobs.json retired-profiles.json
    reviews.json server.json sessions.json skills skills-meta.json skills-trash storage-maintenance.json subscription-shares.json
    subscriptions.json task-reviews.json teams.json thread-pins.json thread-settings.json todo-boards.json todo-seen.json
    tracking unsent-drafts.json upload-names.json usage-prices.json voice-aliases.json workflows listen-host-fresh-install.json listen-host-migration.json`).map((name) => [name.replace("~", " "), "core"]),
  ...names("acp conversation-history project-chats sandbox-homes sandbox-accounts opencode").map((name) => [name, "conversations"]),
  ["uploads", "attachments"],
  ...names("project-files project-files-trash").map((name) => [name, "projectFiles"]),
  ...names(`access-setups.json access-token api-tokens.json biometric-devices.json calendar-subscriptions.json
    credential-broker credential-mirrors git-accounts google invitations.json jira-accounts linear-accounts.json
    known-devices.json linked-environments.json login-sessions.json mcp-oauth-tokens.json mcp-servers.json native-push-devices.json noyau-home oidc passkeys.json
    push-subscriptions.json signing-key ssh-agent ssh-relay telegram tls ui-signing-key.pem vapid.json vault`).map((name) => [name, "secrets"]),
  // Rebuilt, temporary, or secrets meant to be used once.
  // Written by a restore: a copy of it must not decide what the next one may do.
  ["outgoing-hold.json", "never"],
  // Where this machine keeps its files, and the copies made when that changed: a restore maps paths itself.
  ...names("location.json path-moves").map((name) => [name, "never"]),
  // Messages on their way: restored later, they would be sent to agents a second time.
  ["message-outbox.json", "never"],
  ["submitted-ids.json", "never"],
  // Notes of a trial about the agents of this very machine.
  ["agent-count-trial.json", "never"],
  // Branches seen on this machine and the conflicts already told: seen again in a minute.
  ["branch-conflicts.json", "never"],
  // What macOS allowed on this very machine: another one has its own answers.
  ["mac-permissions.json", "never"],
  // Pairings, their tokens and keys, and the copies received from other Noyau: never in a copy, so that a restore cannot
  // become a second writer and copies never nest.
  ["peers", "never"],
  // The key browsers of this computer trust: it never leaves it.
  ["easy-address", "never"],
  ...names(`backup backups captures e2e-artifacts e2e-engine-scroll e2e-full.out e2e-results e2e-wireguard-evidence
    last-crash.json launch llm logo-thumbs project-browsers matrix-logs mission-browser mobile-builds mobile-web net-gate noyau-ios-workdir
    runners scratch screen-control secret-inputs setup-code share-shots site-proto storage-usage.json thumb-cache tmp update
    vite voice`).map((name) => [name, "never"]),
]);

/** Category of a data folder entry, or null when the catalogue does not know it. */
export function classifyDataEntry(entry) {
  const name = String(entry).replace(/\.imported$/, "");
  if (DATA.has(name)) return DATA.get(name);
  if (name.startsWith("team-yields-")) return "core";
  if (name.startsWith("key-rotation-")) return "secrets";
  if (name.startsWith(".")) return "never";
  return null;
}

// Damaged, half-written and previous copies, and logs: never worth keeping.
const NOISE = /\.(tmp|part|log|prev)$|\.corrupt-\d+|\.before-restore-|\.pre-[\w-]+$|\.sock$|-(wal|shm|journal)$|^\.DS_Store$/i;
const SKIPPED_DIRS = new Set(["node_modules", "cache", "Cache", ".cache", ".npm", "__pycache__", "tmp", "shell-snapshots"]);
const BUILD_DIRS = new Set([...SKIPPED_DIRS, ".git", ".noyau-worktrees", "dist", "build", "target", ".venv", "venv", ".next", ".turbo", "Pods", "DerivedData", ".gradle"]);

export const SECRET_FILE = /(^|\/)(\.credentials\.json|\.claude\.json|auth\.json|\.noyau-oauth|[^/]*oauth[^/]*|[^/]*creds?[^/]*\.json|secrets?(\.[^/]*)?|\.env[^/]*|[^/]*\.env|\.dev\.vars|[^/]*\.tfvars(\.json)?|tokens?\.json|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)|agent\.db|\.netrc|\.npmrc|\.pypirc|\.git-credentials)$/i;
const CONVERSATION_PATH = /(^|\/)(projects|sessions|brain|conversations|chats)\//;

// An attachment whose name says it is a secret never enters a backup; a sensitive one only an encrypted backup, and it
// leaves it as soon as it is deleted on the machine. Same words as the home server clean-up (scripts/noyau-backup.sh).
const SECRET_NAME = /mdp|pass|pwd|secret|token|credential|sudo/i;
const SENSITIVE_NAME = /key|api|auth|proxy|proxies|client|cookie|seed|mnemonic|private|wallet|acc[eè]s|login|identifiant/i;
const SMALL_SENSITIVE = /\.(txt|env|json|pem|key|csv)$/i;

export function attachmentRisk(name, size) {
  if (SECRET_NAME.test(name)) return "secret";
  return SENSITIVE_NAME.test(name) || (SMALL_SENSITIVE.test(name) && size < 16_384) ? "sensitive" : null;
}

/**
 * Engine folders under the home folder. "conversations" is kept by every backup; "secrets" (sign-ins, settings that may
 * hold keys) by encrypted ones only.
 */
export const ENGINE_SOURCES = [
  ...[[".claude/projects", "conversations"], [".claude/todos", "conversations"], [".claude/plans", "conversations"], [".claude/history.jsonl", "conversations"],
    [".claude/CLAUDE.md", "conversations"], [".claude/skills", "conversations"], [".claude/agents", "conversations"], [".claude/commands", "conversations"],
    [".claude/settings.json", "secrets"], [".claude.json", "secrets"], [".claude/.credentials.json", "secrets"],
    [".local/share/noyau/claude-accounts", "secrets"]].map(([at, category]) => ({ engine: "claude", at, category })),
  ...[[".codex/sessions", "conversations"], [".codex/archived_sessions", "conversations"], [".codex/history.jsonl", "conversations"],
    [".codex/AGENTS.md", "conversations"], [".codex/memories", "conversations"], [".codex/config.toml", "secrets"], [".codex/auth.json", "secrets"],
    [".local/share/noyau/codex-accounts", "secrets"]].map(([at, category]) => ({ engine: "codex", at, category })),
  ...[[".gemini/antigravity-cli/brain", "conversations"], [".gemini/antigravity-cli/conversations", "conversations"],
    [".gemini/antigravity-cli/conversation_summaries.db", "conversations"], [".gemini/antigravity-cli/settings.json", "secrets"],
    [".gemini/oauth_creds.json", "secrets"]].map(([at, category]) => ({ engine: "antigravity", at, category })),
  ...[["opencode", ".local/share/opencode"], ["copilot", ".copilot"], ["pi", ".pi/agent"], ["omp", ".omp/agent"], ["cursor", ".cursor/chats"],
    ["grok", ".grok/sessions"], ["gemini", ".gemini/tmp"], ["kiro", ".kiro"], ["qwen-code", ".qwen"], ["kimi", ".kimi"], ["continue", ".continue/sessions"],
    ["goose", ".local/share/goose/sessions"]].map(([engine, at]) => ({ engine, at, category: "conversations" })),
  { engine: "noyau", at: ".local/share/noyau/engine-accounts", category: "secrets" },
];

/** What a backup never covers, shown in the app as well as in the documentation. */
export const NOT_COVERED = ["ssh", "gitCredentials", "lfs", "keychain", "submodules", "ignoredFiles", "caches"];

/**
 * @typedef {{ r: string, p: string, abs: string, size: number, mtimeMs: number, mode: number, k: string,
 *   link?: string, sensitive?: boolean, name?: string }} Item
 */

/**
 * Files under `base`, symlinks recorded and never followed. A folder that cannot be read is reported, not skipped silently.
 * @param {string} base @param {{ skip?: Set<string>, prune?: (full: string) => boolean, onError: (path: string, error: any) => void }} options
 */
export async function* walk(base, { skip = SKIPPED_DIRS, prune = () => false, onError }) {
  const start = await fs.lstat(base).catch((error) => { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") onError(base, error); return null; });
  if (!start) return;
  const queue = [{ full: base, rel: "", stat: start }];
  while (queue.length) {
    const { full, rel, stat } = /** @type {any} */ (queue.pop());
    if (stat.isDirectory()) {
      const entries = await fs.readdir(full, { withFileTypes: true }).catch((error) => { if (error.code !== "ENOENT") onError(full, error); return []; });
      for (const entry of entries) {
        const child = path.join(full, entry.name);
        if (NOISE.test(entry.name) || (entry.isDirectory() && skip.has(entry.name)) || prune(child)) continue;
        const childStat = await fs.lstat(child).catch((error) => { if (error.code !== "ENOENT") onError(child, error); return null; });
        if (childStat) queue.push({ full: child, rel: rel ? `${rel}/${entry.name}` : entry.name, stat: childStat });
      }
    } else if (stat.isSymbolicLink()) {
      yield { abs: full, rel, size: 0, mtimeMs: stat.mtimeMs, mode: stat.mode & 0o777, link: await fs.readlink(full) };
    } else if (stat.isFile()) {
      yield { abs: full, rel, size: stat.size, mtimeMs: stat.mtimeMs, mode: stat.mode & 0o777 };
    }
  }
}

const insidePath = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

/** Data folder items. `uploadNames` gives the name an attachment had on the person's device, when recorded. */
export async function dataItems(dataDir, { uploadNames = {}, onError }) {
  /** @type {Item[]} */
  const items = [];
  for await (const file of walk(dataDir, { onError, prune: (full) => path.dirname(full) === dataDir && classifyDataEntry(path.basename(full)) === "never" })) {
    const [top, ...rest] = file.rel.split("/");
    let category = classifyDataEntry(top);
    const unknown = category === null;
    const inner = rest.join("/");
    if (category === "conversations" && /^sandbox-/.test(top) && (SECRET_FILE.test(inner) || !CONVERSATION_PATH.test(inner))) category = "secrets";
    else if (category !== "attachments" && SECRET_FILE.test(file.rel)) category = "secrets";
    // An unknown entry may hold anything: it only goes where secrets go.
    const item = { r: "data", p: file.rel, abs: file.abs, size: file.size, mtimeMs: file.mtimeMs, mode: file.mode, k: unknown ? "secrets" : /** @type {string} */ (category), ...(file.link !== undefined ? { link: file.link } : {}) };
    if (category === "attachments") {
      const name = uploadNames[path.basename(file.rel)] || path.basename(file.rel);
      items.push({ ...item, name, sensitive: attachmentRisk(name, file.size) === "sensitive" });
    } else items.push(item);
  }
  return items;
}

/** Engine folders of this machine. */
export async function engineItems(home, { onError }) {
  /** @type {Item[]} */
  const items = [];
  for (const source of ENGINE_SOURCES) {
    for await (const file of walk(path.join(home, source.at), { onError })) {
      const relative = file.rel ? `${source.at}/${file.rel}` : source.at;
      let category = source.category;
      // Account folders hold both sign-ins and conversations.
      if (source.at.startsWith(".local/share/noyau/") && CONVERSATION_PATH.test(file.rel) && !SECRET_FILE.test(file.rel)) category = "conversations";
      else if (category === "conversations" && SECRET_FILE.test(relative)) category = "secrets";
      items.push({ r: "home", p: relative, abs: file.abs, size: file.size, mtimeMs: file.mtimeMs, mode: file.mode, k: category, ...(file.link !== undefined ? { link: file.link } : {}) });
    }
  }
  return items;
}

/** Files of a project folder that is not a Git repository (a repository is captured by capture.js). */
export async function folderItems(projectId, root, { exclude = [], onError }) {
  /** @type {Item[]} */
  const items = [];
  for await (const file of walk(root, { skip: BUILD_DIRS, onError, prune: (full) => exclude.some((other) => insidePath(full, other)) })) {
    const secret = SECRET_FILE.test(file.rel);
    items.push({ r: `project:${projectId}`, p: file.rel, abs: file.abs, size: file.size, mtimeMs: file.mtimeMs, mode: file.mode, k: secret ? "secrets" : "projectFiles", ...(file.link !== undefined ? { link: file.link } : {}) });
  }
  return items;
}

/**
 * Which categories a choice keeps, and above which size a file is left out.
 * @param {{ option?: "everything" | "light" | "custom", custom?: Record<string, boolean>, limitBytes?: number }} choice
 * @param {boolean} encrypted
 */
export function selection({ option = "everything", custom = {}, limitBytes = DEFAULT_LIMIT_BYTES }, encrypted) {
  const on = new Set(option === "custom" ? CATEGORIES.filter((name) => name === "core" || custom[name] !== false) : CATEGORIES);
  if (!encrypted) on.delete("secrets");
  const limit = option === "everything" ? Infinity : option === "custom" && custom.largeFiles !== false ? Infinity : limitBytes;
  return { has: (name) => on.has(name), limit };
}

/**
 * Splits items into what a backup takes and what it leaves out, with the reason of each left-out file.
 * @param {Item[]} items @param {{ has: (name: string) => boolean, limit: number }} choice @param {boolean} encrypted
 */
export function applySelection(items, choice, encrypted) {
  const included = [], excluded = [];
  for (const item of items) {
    const attachment = item.k === "attachments";
    let reason = null;
    if (attachment && attachmentRisk(item.name || item.p, item.size) === "secret") reason = "secretName";
    else if (attachment && item.sensitive && !encrypted) reason = "needsEncryption";
    else if (!choice.has(item.k)) reason = item.k === "secrets" && !encrypted ? "needsEncryption" : "notChosen";
    else if (item.k !== "core" && item.size > choice.limit) reason = "tooLarge";
    if (reason) excluded.push({ r: item.r, p: item.p, name: item.name, size: item.size, k: item.k, reason });
    else included.push(item);
  }
  return { included, excluded };
}

/** Sizes per category before anything is saved. */
export function estimate(included) {
  const totals = Object.fromEntries(CATEGORIES.map((name) => [name, { files: 0, bytes: 0 }]));
  for (const item of included) { totals[item.k].files += 1; totals[item.k].bytes += item.size; }
  return totals;
}
