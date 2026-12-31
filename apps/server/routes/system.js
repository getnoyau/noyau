// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { agentUserStatus } from "../agent-user.js";
import { AGENT_BINARY, ancestors, descendants, optimizationPrompt, processTable, sessionProcesses, swapPrompt } from "../system-resources.js";
import { addAuthorizedKeys, countAuthorizedKeys, validPublicKeys } from "../system/authorized-keys.js";
import { listPanePids, terminateProcesses } from "../system/process-control.js";
import { createRouter } from "./router.js";

const execFileAsync = promisify(execFile);
const OPTIMIZER_AGENT_NAME = "PC Optimization";
const LEGACY_OPTIMIZER_AGENT_NAME = "Optimisation PC";
const DISPLAY_SLEEP_TIMEOUT_MS = 5000;
const HARDWARE_CACHE = { fresh: 4000, maxStale: 120_000 };
const RESOURCES_CACHE = { fresh: 5000, maxStale: 60_000 };

// Command lines and folders of other accounts' processes carry paths, prompts and sometimes keys: a member sees names only.
function memberResources(snapshot) {
  const names = (list) => (list || []).map((proc) => ({ ...proc, command: proc.name, ...(proc.kind === "vm" ? { vmName: null } : {}) }));
  const agents = (snapshot.agents || []).map((agent) => (agent.kind === "external" ? { ...agent, command: null, projectName: null, killable: false } : agent));
  return {
    ...snapshot,
    topCpu: names(snapshot.topCpu),
    topMemory: names(snapshot.topMemory),
    topSwap: names(snapshot.topSwap),
    agents,
    // A virtual machine is named after a folder or a command line of the account that runs it.
    consumers: (snapshot.consumers || []).map((entry) => (entry.kind === "vm" ? { ...entry, name: null } : entry)),
  };
}

// Machine view for the dashboard: hardware, resources, freeing memory, display and SSH access.
export function systemRoutes({ adminOnly, agentCommunication, agentIsolation, agentUser, ownIsolationStatus, setOwnIsolation, archiveSession, assertSessionOwned, commandSandbox, hardwareService, heavyReads, isAdminRequest, loopbackRequest, powerService, projects, root, sessionOwned, sessionVisible, store, systemResources, tmux }) {
  const router = createRouter();
  const resourceSessions = (profileId) => Object.entries(store.all ? store.all() : {}).map(([id, value]) => {
    if (!sessionVisible(profileId, id)) return { id, name: "Private agent", killable: false };
    return {
      id,
      name: value?.name || id,
      projectName: value?.projectId ? projects.get(value.projectId)?.name || null : null,
      assistant: value?.assistant || null,
      killable: sessionOwned(profileId, id) && !value?.core,
    };
  });
  const resourcesFor = (request, snapshot) => (isAdminRequest(request) ? snapshot : memberResources(snapshot));
  // Without rootPath, path.resolve("") is the cwd (= root): exclude it or the first project without a folder wins.
  const noyauProjectOf = (profileId) => {
    const owned = Object.entries(projects.all ? projects.all() : {}).filter(([, project]) => project.profileId === profileId);
    return owned.find(([, project]) => project.rootPath && path.resolve(project.rootPath) === root)
      || owned.find(([, project]) => project.name?.trim().toLowerCase() === "noyau");
  };

  router.post("/api/system/display/sleep", async (request, response, next) => {
    if (!loopbackRequest(request)) return response.status(403).json({ error: "Display controls are only available from this computer." });
    try {
      await execFileAsync("/usr/bin/xset", ["-display", process.env.DISPLAY || ":0", "dpms", "force", "off"], { timeout: DISPLAY_SLEEP_TIMEOUT_MS });
      response.json({ ok: true });
    } catch (error) {
      next(new Error(`Could not put the screen to sleep: ${error.message}`));
    }
  });

  router.post("/api/system/activity", (_request, response) => {
    powerService.touchActivity();
    if (powerService.canWakeOnActivity()) {
      powerService.wakeUp().catch((error) => console.warn(`Automatic wake on activity failed: ${error.message}`));
    }
    response.json({ ok: true, active: true });
  });

  router.get("/api/system/hardware", async (_request, response, next) => {
    try {
      response.json(await heavyReads.get("hardware", () => hardwareService.read(), HARDWARE_CACHE));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/system/resources", async (request, response, next) => {
    try {
      const read = () => systemResources.read({ sessions: resourceSessions(request.profile.id) });
      const snapshot = await heavyReads.get(`resources|${request.profile.id}`, read, RESOURCES_CACHE);
      response.json(resourcesFor(request, snapshot));
    } catch (error) {
      next(error);
    }
  });

  // Hands the analysis to a dedicated agent: it diagnoses freely but must ask before stopping anything.
  router.post("/api/system/resources/optimize", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const snapshot = resourcesFor(request, await systemResources.read({ sessions: resourceSessions(profileId) }));
      const prompt = request.body?.focus === "swap" ? swapPrompt(snapshot) : optimizationPrompt(snapshot);
      const agents = await agentCommunication.list({ profileId });
      const existing = agents.find((agent) => [OPTIMIZER_AGENT_NAME, LEGACY_OPTIMIZER_AGENT_NAME].includes(agent.name));
      if (existing) {
        await agentCommunication.send(existing.id, { message: `New snapshot to analyze.\n\n${prompt}`, callerName: "Dashboard", profileId });
        return response.json({ agentId: existing.id, reused: true });
      }
      const result = await agentCommunication.create({
        name: OPTIMIZER_AGENT_NAME,
        assistant: "claude",
        projectId: noyauProjectOf(profileId)?.[0] || null,
        cwd: os.homedir(),
        prompt,
        description: "Analyzes CPU, GPU, and memory usage and suggests improvements. Stops nothing without confirmation.",
        callerName: "Dashboard",
        profileId,
      });
      response.status(201).json({ agentId: result.agent.id, reused: false });
    } catch (error) {
      next(error);
    }
  });

  // Frees memory: archives the Noyau session (restorable), then kills its whole process tree,
  // including what detached from tmux.
  const killSession = async (request, sessionId) => {
    assertSessionOwned(request.profile.id, sessionId);
    const current = store.get(sessionId);
    if (!current) throw new Error("Noyau session not found.");
    if (current.core) throw new Error("Noyau base agent: cannot be archived.");
    const { kill, spared } = await sessionProcesses(await processTable(), sessionId, await listPanePids(tmux, sessionId));
    const archived = await archiveSession(sessionId);
    const result = await terminateProcesses(kill);
    return { archived: Boolean(archived), name: current.name, spared, ...result };
  };
  // A process outside Noyau has no known owner: only an admin may stop it.
  const killProcess = async (pid) => {
    const table = await processTable();
    const proc = table.get(pid);
    if (!proc || !AGENT_BINARY.test(proc.name)) throw new Error("Process not found or not an AI session.");
    const panePids = new Set((await systemResources.listPanes()).map((pane) => pane.pid));
    for (const ancestor of ancestors(table, pid)) {
      if (panePids.has(ancestor)) throw new Error("Session managed by Noyau: archive it via its agent.");
    }
    const result = await terminateProcesses(descendants(table, [pid]));
    return { archived: false, name: proc.name, ...result };
  };
  router.post("/api/system/resources/kill", async (request, response, next) => {
    try {
      const sessionId = request.body?.sessionId ? String(request.body.sessionId) : null;
      const pid = Number(request.body?.pid) || null;
      if (sessionId) return response.json(await killSession(request, sessionId));
      if (pid) {
        if (!isAdminRequest(request)) return response.status(403).json({ error: "Only administrators can stop a process on this machine." });
        return response.json(await killProcess(pid));
      }
      throw new Error("sessionId or pid required.");
    } catch (error) {
      next(error);
    }
  });

  // Settings > Administration: is the isolated agent user on, and are its tmux server and runner reachable. Names and paths only.
  router.get("/api/system/agent-user", adminOnly, async (_request, response) => {
    const tmuxCheck = agentIsolation && !agentIsolation.blocked ? () => tmux.run(["display-message", "-p", "ok"]) : null;
    const status = await agentUserStatus(agentUser, { tmuxCheck });
    const script = path.join(root, "scripts", "enable-agent-user.sh");
    response.json({ ...status, enableCommand: `sudo ${script}`, disableCommand: `sudo ${script} --disable` });
  });

  // Settings > Administration: are commands of untrusted projects isolated, and how many projects are trusted.
  router.get("/api/system/command-sandbox", adminOnly, (_request, response) => {
    let trusted = 0;
    let isolated = 0;
    for (const project of Object.values(projects.all())) {
      if (project.trustedCommands === true) trusted += 1;
      else isolated += 1;
    }
    response.json({
      available: Boolean(commandSandbox.available),
      reason: commandSandbox.reason || null,
      trusted,
      isolated,
      installCommand: "sudo apt install bubblewrap",
    });
  });

  // Settings > Administration: isolate the administrators' own agents (opt-in).
  // ssh=0: the project window only needs the state, not the Git relay started to answer.
  router.get("/api/system/agent-isolation", adminOnly, async (request, response, next) => {
    try { response.json(await ownIsolationStatus({ withSsh: request.query.ssh !== "0" })); } catch (error) { next(error); }
  });
  router.put("/api/system/agent-isolation", adminOnly, async (request, response, next) => {
    try {
      if (request.agentSessionId || request.apiTokenId) return response.status(403).json({ error: "Only an administrator can change this setting." });
      if (typeof request.body?.enabled !== "boolean") return response.status(400).json({ error: "enabled must be true or false." });
      await setOwnIsolation(request.body.enabled);
      response.json(await ownIsolationStatus());
    } catch (error) { next(error); }
  });

  router.get("/api/system/ssh-key", adminOnly, async (_request, response) => {
    try {
      response.json({ count: await countAuthorizedKeys(), user: os.userInfo().username, host: os.hostname() });
    } catch (error) {
      response.status(500).json({ error: error.message });
    }
  });

  router.post("/api/system/ssh-key", adminOnly, async (request, response) => {
    try {
      const rawKey = String(request.body?.publicKey || "").trim();
      if (!rawKey) return response.status(400).json({ error: "An SSH public key is required." });
      const keys = validPublicKeys(rawKey);
      if (!keys.length) {
        return response.status(400).json({ error: "Invalid SSH key format. The key must start with ssh-ed25519, ssh-rsa, or ecdsa-sha2-nistp..." });
      }
      const { added, total } = await addAuthorizedKeys(keys);
      response.json({ ok: true, added, total });
    } catch (error) {
      response.status(500).json({ error: error.message });
    }
  });
  return router;
}
