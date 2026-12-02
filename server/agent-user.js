// SPDX-License-Identifier: AGPL-3.0-only
// Isolated agent user (opt-in). scripts/enable-agent-user.sh, run once as root, creates the user, noyau-agent.service
// and /etc/noyau/agent-user.json. Noyau reads that file at startup: agents then run under that user, in a tmux server
// it owns, and can no longer read Noyau's data folder, keys or environment. See docs/audits/agent-user-isolation.md.
import fs from "node:fs/promises";
import path from "node:path";
import { runnerCall } from "./project-exec.js";

export const AGENT_USER_CONFIG = "/etc/noyau/agent-user.json";
const USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const absolute = (value) => typeof value === "string" && path.isAbsolute(value) && !value.includes("\0") && path.resolve(value) === value;

export function parseAgentUserConfig(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("Configuration de l'utilisateur des agents illisible."); }
  const ok = data && data.version === 1 && USER.test(data.user) && USER.test(data.noyauUser) && Number.isInteger(data.uid) && data.uid > 0
    && Number.isInteger(data.noyauUid) && data.uid !== data.noyauUid && ["home", "tmuxSocket", "runnerSocket"].every((key) => absolute(data[key]));
  if (!ok) throw new Error("Configuration de l'utilisateur des agents invalide.");
  return {
    enabled: data.enabled !== false, user: data.user, uid: data.uid, home: data.home, noyauUser: data.noyauUser, noyauUid: data.noyauUid,
    tmuxSocket: data.tmuxSocket, runnerSocket: data.runnerSocket, runDir: path.dirname(data.tmuxSocket), enabledAt: data.enabledAt || null,
  };
}

/**
 * Mode at startup. off: agents run as Noyau (default, or NOYAU_AGENT_USER=0). isolated: they run as config.user.
 * error: the file exists for this Noyau but is unusable; agents are refused rather than silently run as Noyau.
 */
export async function resolveAgentUser({ file = process.env.NOYAU_AGENT_USER_CONFIG || AGENT_USER_CONFIG, env = process.env, uid = process.getuid?.() ?? -1, readFile = fs.readFile } = {}) {
  if (env.NOYAU_AGENT_USER === "0") return { mode: "off", reason: "forced-off", file };
  let text;
  try { text = await readFile(file, "utf8"); } catch (error) {
    if (error.code === "ENOENT") return { mode: "off", reason: "not-configured", file };
    return { mode: "error", reason: "unreadable", file };
  }
  let config;
  try { config = parseAgentUserConfig(text); } catch { return { mode: "error", reason: "invalid", file }; }
  if (!config.enabled) return { mode: "off", reason: "disabled", file, config };
  // Another Noyau on the machine (test instance, second account) keeps running agents as itself.
  if (config.noyauUid !== uid) return { mode: "off", reason: "other-user", file, config };
  return { mode: "isolated", reason: "configured", file, config };
}

/** Live checks for Settings > Administration. Never contains a secret: names, paths, booleans. */
export async function agentUserStatus(resolved, { call = runnerCall, tmuxCheck = null, uid = process.getuid?.() ?? -1 } = {}) {
  const base = { mode: resolved.mode, reason: resolved.reason, configFile: resolved.file, noyauUid: uid };
  if (!resolved.config) return { ...base, active: false };
  const { user, uid: agentUid, home, enabledAt } = resolved.config;
  const view = { ...base, user, uid: agentUid, home, enabledAt };
  if (resolved.mode !== "isolated") return { ...view, active: false };
  const runner = await call(resolved.config.runnerSocket, { op: "ping" }, { timeout: 5000 }).then((frame) => frame, () => null);
  const tmux = tmuxCheck ? await tmuxCheck().then(() => true, () => false) : null;
  const runnerOk = Boolean(runner && runner.uid === agentUid);
  return { ...view, active: runnerOk && tmux !== false, runner: runnerOk, tmux, runnerUser: runner?.user || null };
}
