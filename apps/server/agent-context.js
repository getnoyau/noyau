// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Context of the agent running a Noyau script or hook (sessions, projects, profiles, token).
// Outside the sandbox it reads .data as before; inside it (.data is an empty tmpfs) it asks the API with the agent's own token.
import { accessSync, constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => ({}));

export function inSandbox(dataDir, env = process.env) {
  // The isolated agent user can stat .data but not read it: readability, not existence, decides.
  const readable = () => { try { accessSync(path.join(dataDir, "sessions.json"), constants.R_OK); return true; } catch { return false; } };
  return env.NOYAU_SANDBOX === "1" || env.NOYAU_AGENT_ISOLATED === "1" || Boolean(env.NOYAU_AGENT_TOKEN && !readable());
}

/**
 * @param {{ dataDir?: string, apiUrl?: string, projects?: boolean, profiles?: boolean, masterToken?: boolean, env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<any>}
 */
export async function agentContext({ dataDir, apiUrl = process.env.NOYAU_API_URL || "https://127.0.0.1:4242", projects: wantProjects = false, profiles: wantProfiles = false, masterToken = false, env = process.env, fetchImpl = fetch } = {}) {
  if (!inSandbox(dataDir, env)) {
    /** @type {[string, any, any, any]} */
    const [master, sessions, projects, profiles] = await Promise.all([
      fs.readFile(path.join(dataDir, "access-token"), "utf8").then((value) => value.trim()).catch(() => ""),
      readJson(path.join(dataDir, "sessions.json")),
      wantProjects ? readJson(path.join(dataDir, "projects.json")) : {},
      wantProfiles ? readJson(path.join(dataDir, "profiles.json")) : {},
    ]);
    // Hooks keep the machine key; tools prefer the agent's own token (bound to its account).
    const token = masterToken ? master : env.NOYAU_AGENT_TOKEN || master;
    return { sandboxed: false, token, sessions, projects: projects.projects || projects, profiles: profiles.profiles || profiles };
  }
  const token = env.NOYAU_AGENT_TOKEN || "";
  if (!token) return { sandboxed: true, token: "", sessions: {}, projects: {}, profiles: {} };
  const get = async (pathname) => {
    const response = await fetchImpl(`${apiUrl}${pathname}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  };
  const [self, list] = await Promise.all([get("/api/agent/self"), wantProjects ? get("/api/projects") : null]);
  const sessions = {
    [self.sessionId]: { agentId: self.agentId, name: self.name, assistant: self.assistant, cwd: self.cwd, projectId: self.project?.id || null, profileId: self.profile?.id || null, todoTracking: self.todoTracking },
  };
  const projects = {};
  if (self.project) projects[self.project.id] = { name: self.project.name, todoTracking: self.project.todoTracking, profileId: null };
  for (const project of list?.projects || []) if (project?.id) projects[project.id] = { ...project, profileId: project.owner?.id || project.profileId || null };
  const profiles = self.profile?.id ? { [self.profile.id]: { name: self.profile.name } } : {};
  return { sandboxed: true, token, sessions, projects, profiles };
}
