// SPDX-License-Identifier: AGPL-3.0-only
// The common shape every detector returns, so preview and import never depend on the source tool.
import os from "node:os";
import path from "node:path";

export const KINDS = ["projects", "agents", "mcpServers", "skills", "automations"];

// Reasons a found item is not imported; the UI translates them.
export const REASONS = {
  native: "native", // the engine already reads this file itself
  secret: "secret", // a credential: reconnect it in Noyau
  signIn: "signIn", // an engine login: sign in again in Noyau
  history: "history", // conversation transcripts have no matching format
  noMatch: "noMatch", // Noyau has no equivalent setting
};

export function emptyBundle(tool, label, root) {
  return { tool, label, root, projects: [], agents: [], mcpServers: [], skills: [], automations: [], reconnect: [], notImported: [] };
}

export const hasContent = (bundle) => KINDS.some((kind) => bundle[kind].length) || bundle.reconnect.length > 0 || bundle.notImported.length > 0;

// Engine ids Noyau can launch, from the names other tools use.
export function assistantOf(value) {
  const text = String(value || "").toLowerCase().split("@")[0].trim();
  if (!text) return null;
  if (/^claude|anthropic/.test(text)) return "claude";
  if (/^codex|openai|gpt/.test(text)) return "codex";
  if (/^gemini|antigravity|google/.test(text)) return "antigravity";
  return null;
}

// Scratch folders and the home folder itself are not projects.
export function isProjectFolder(dir, home) {
  if (!dir || dir === home || dir === path.parse(dir).root) return false;
  const inTemp = (target) => [path.resolve(os.tmpdir()), "/tmp", "/var/tmp"].some((tmp) => target === tmp || target.startsWith(`${tmp}${path.sep}`));
  // A home folder that itself lives in a temporary folder (sandboxes, tests) keeps its projects.
  return inTemp(home) ? dir.startsWith(`${home}${path.sep}`) : !inTemp(dir);
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const envNames = (list) => [...new Set((list || []).map((name) => String(name || "").trim()).filter((name) => ENV_NAME.test(name)))].slice(0, 20);

export function mcpServer({ name, transport, command = "", args = [], url = "", oauth = false, envNames: names = [], projectPaths = [], secretNames = [], enabled = true }) {
  const clean = String(name || "").trim().slice(0, 64);
  if (!clean) return null;
  if (transport === "http") {
    if (!/^https?:\/\//i.test(String(url || ""))) return null;
    return { key: clean, name: clean, transport, url: String(url), command: "", args: [], oauth: Boolean(oauth), envNames: envNames(names), projectPaths, secretNames: envNames(secretNames), enabled: enabled !== false };
  }
  if (!String(command || "").trim()) return null;
  return { key: clean, name: clean, transport: "stdio", command: String(command).trim(), args: (Array.isArray(args) ? args : []).map(String), url: "", oauth: false, envNames: envNames(names), projectPaths, secretNames: envNames(secretNames), enabled: enabled !== false };
}
