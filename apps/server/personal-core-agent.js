// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { scratchOwner } from "./thread-organization.js";

export const PERSONAL_CORE_NAME = "Noyau";
const ENGINE_ORDER = ["claude", "codex", "antigravity"];

export function personalCoreFolder(dataDir, profileId) {
  return path.join(dataDir, "scratch", scratchOwner(profileId), "noyau");
}

function instructions(scripts) {
  const run = (script) => `node ${JSON.stringify(path.join(scripts, script))}`;
  return [
    "# Noyau assistant",
    "",
    "You are this person's personal Noyau assistant: you help them run their own workspace in Noyau.",
    "",
    "- Tasks: `" + run("noyau-todo.mjs") + "` (list, add, update their tasks).",
    "- Agents: `" + run("noyau-agent.mjs") + " list | create --name <name> --prompt <task> | send <agent ID> <message> | assign <agent ID> <project>`.",
    "- Files: `" + run("noyau-file.mjs") + " put <file> [name] [project]` for anything they should receive.",
    "- You only see this person's projects and agents. You have no access to the Noyau source code or to other people's work; say so when asked.",
    "- Explain Noyau features in plain words and suggest concrete next steps based on their projects.",
    "",
  ].join("\n");
}

// Admins keep the instance core agent; every other active member gets one personal "Noyau" agent of their own.
export function profilesMissingPersonalCore({ profiles, sessions, isAdmin }) {
  const owned = new Set(Object.values(sessions).filter((session) => session.corePersonal).map((session) => session.profileId));
  return profiles.filter((profile) => !profile.disabled && !profile.pending && !isAdmin(profile.id) && !owned.has(profile.id));
}

export function pickPersonalEngine(profileId, { installed, enabled, allowed }) {
  return ENGINE_ORDER.find((id) => installed[id] === true && enabled(id) && allowed(profileId, id)) || null;
}

export function createPersonalCoreAgents({ dataDir, scripts, store, profiles, isAdmin, installed, enabled, allowed, create, permissionMode, log = () => {} }) {
  const pending = new Map();
  // Checked on every request: once a profile is settled the scan is skipped.
  const settled = new Set();
  const failedAt = new Map();
  const RETRY_MS = 10 * 60_000;
  async function ensureOne(profile) {
    const assistant = pickPersonalEngine(profile.id, { installed, enabled, allowed });
    if (!assistant) return null;
    const cwd = personalCoreFolder(dataDir, profile.id);
    await fs.mkdir(cwd, { recursive: true });
    const text = instructions(scripts);
    await Promise.all(["CLAUDE.md", "AGENTS.md", "GEMINI.md"].map((file) => fs.writeFile(path.join(cwd, file), text)));
    const session = await create({ name: PERSONAL_CORE_NAME, assistant, cwd, profileId: profile.id, permissionMode: permissionMode(assistant), description: "Personal Noyau assistant: tasks, agents and projects of this account." });
    const id = session?.id || session?.name;
    const stored = id && store.get(id);
    if (stored) await store.set(id, { ...stored, core: true, corePersonal: true, autoRestore: true });
    log("info", "personal_core_agent_created", { profileId: profile.id, sessionId: id, assistant });
    return id;
  }
  // Concurrent logins of one member must not create two agents.
  function ensure(profile) {
    if (!pending.has(profile.id)) pending.set(profile.id, ensureOne(profile).catch((error) => { log("warn", "personal_core_agent_failed", { profileId: profile.id, error: error.message }); return null; }).finally(() => pending.delete(profile.id)));
    return pending.get(profile.id);
  }
  return {
    async ensureAll() {
      const missing = profilesMissingPersonalCore({ profiles: profiles(), sessions: store.all(), isAdmin });
      return Promise.all(missing.map(ensure));
    },
    async ensureFor(profileId) {
      if (settled.has(profileId) || pending.has(profileId)) return pending.get(profileId) || null;
      if (Date.now() - (failedAt.get(profileId) || 0) < RETRY_MS) return null;
      const profile = profiles().find((entry) => entry.id === profileId);
      if (!profile || profile.disabled || profile.pending) return null;
      const [missing] = profilesMissingPersonalCore({ profiles: [profile], sessions: store.all(), isAdmin });
      if (!missing) { settled.add(profileId); return null; }
      return ensure(missing).then((id) => { if (id) settled.add(profileId); else failedAt.set(profileId, Date.now()); return id; });
    },
  };
}
