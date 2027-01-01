// SPDX-License-Identifier: AGPL-3.0-only
import { framedBytes, inboxMaxBytes } from "./sessions/inbox-line.js";
import { workedTime } from "../../packages/shared/thread-lanes.js";
import { publicError } from "./http-error.js";
import { PERMISSION_MODES, permissionModeOf, validPermissionMode } from "../../packages/shared/permission-modes.js";
import { PLAN_INSTRUCTION } from "../../packages/shared/plan-mode.js";
import { resolveAgentTarget } from "../../packages/shared/agent-target.js";
import { OTHER_PROJECT_NOTICE } from "../../packages/shared/inter-agent-thread.js";
import { NOTES_LIMIT } from "./agent-memory.js";
import { isProgressText } from "./memory/progress-notes.js";
import fs from "node:fs/promises";
import path from "node:path";
import { projectExecFile } from "./project-exec.js";
import { agentIdentity } from "./agent-identity.js";
import { assertEngineAllowed, engineAllowed, resolveModel, RESTRICTABLE_ENGINES } from "./agent-restrictions.js";
import { matchModel, unknownModelMessage } from "./engine-catalog.js";
import { chooseEngine } from "./engine-quota-choice.js";
import { GENERIC_ENGINES } from "./engine-registry.js";
import { missionActive } from "./autonomy.js";
import { realInside } from "./real-path.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;

function cleanString(value, limit = 50000) {
  return String(value || "").trim().slice(0, limit);
}

export function resolveProjectId(raw, projects) {
  if (!raw || !projects) return null;
  const target = String(raw).trim();
  if (!target) return null;

  // 1. Exact key in projects (e.g. project-abc123)
  if (projects.get && projects.get(target)) return target;

  const all = projects.all ? Object.entries(projects.all()) : [];
  // 2. Case-insensitive ID lookup
  const byId = all.find(([id]) => id.toLowerCase() === target.toLowerCase());
  if (byId) return byId[0];

  // 3. Case-insensitive exact name lookup (e.g. "Atlas")
  const byExactName = all.filter(([, p]) => p.name && p.name.trim().toLowerCase() === target.toLowerCase());
  if (byExactName.length > 1) throw Object.assign(new Error(`Several projects are named "${target}": ${byExactName.map(([id]) => id).join(", ")}. Give the exact ID.`), { statusCode: 409 });

  // A partial name is not a match: an agent would be created in, or moved to, a project nobody named.
  return byExactName[0]?.[0] || null;
}

// A name can hold neither the closing mark of the message header nor a line break: both would let it forge the header.
const headerText = (value) => String(value).replace(/[«»\r\n]+/g, " ").trim();

// resolve() already hid agents the caller cannot see: one it sees but does not own answers 403.
const notOwner = () => Object.assign(new Error("Only the agent owner can modify it."), { statusCode: 403 });

const PROGRESS_HINT = "Saved, but this reads like progress: it will archive itself soon. Next time use your work card, which replaces itself: memory self work --doing \"…\" --next \"…\". Keep notes for what will still be true in a month.";

export class AgentCommunicationService {
  // access: server sharing rules (read, write, ownership, folders). The server always provides it.
  constructor({ tmux, store, projects = null, handover = null, agentStatus = null, workspaceRoot = process.cwd(), projectFiles = null, memory = null, projectSetup = null, access = null, engineQuota = null, modelCatalog = null, workClock = null } = {}) {
    this.workClock = workClock;
    this.tmux = tmux;
    /** @type {((sessionId: string) => string | null) | null} who outside the owner can write to that agent */
    this.outsideInputOf = null;
    /** @type {((sessionId: string, details: any) => Promise<any>) | null} archives then stops (SessionReset.archive), set by the server */
    this.closeAgent = null;
    /** @type {import("./agent-count/trial.js").AgentCountTrial | null} notes what Noyau would have decided, set by the server */
    this.countTrial = null;
    /** @type {import("./sessions/agent-revival.js").AgentRevival | null} */
    this.revival = null;
    // modelCatalog(engine) -> { models }: the engine's real model list, so an agent cannot launch an invented model.
    this.modelCatalog = modelCatalog;
    // { probe(engine, { profileId }), allowed(engine) }: picks an engine with quota for new agents.
    this.engineQuota = engineQuota;
    this.access = access;
    this.projectSetup = projectSetup;
    this.store = store;
    this.projects = projects;
    this.handover = handover;
    this.agentStatus = agentStatus;
    this.workspaceRoot = workspaceRoot;
    this.projectFiles = projectFiles;
    this.memory = memory;
  }

  async list({ profileId = null, withStatus = true, callerSessionId = null } = {}) {
    const rawSessions = await this.tmux.list();
    const visible = rawSessions.filter((session) => {
      if (!session.managed) return false;
      if (!profileId) return true;
      if (this.access) return this.access.sessionVisible(profileId, session.id);
      // Without injected rules (standalone tools, tests): legacy sharing flags.
      if (session.profileId === profileId || session.shared) return true;
      const stored = this.store ? this.store.get(session.id) : null;
      if (stored?.shared) return true;
      const project = (stored?.projectId || session.projectId) && this.projects ? this.projects.get(stored?.projectId || session.projectId) : null;
      return Boolean(project && (project.profileId === profileId || project.shared));
    });
    const callerStored = callerSessionId && this.store ? this.store.get(callerSessionId) : null;
    const callerAgentId = callerSessionId ? agentIdentity(callerSessionId, callerStored || {}, this.store).agentId : null;

    const enriched = await Promise.all(visible.map(async (session) => {
      const stored = this.store ? this.store.get(session.id) : null;
      const project = stored?.projectId && this.projects ? this.projects.get(stored.projectId) : null;
      let status = { state: "available", label: "Disponible" };
      let visibleText = "";
      if (this.agentStatus && withStatus) {
        try {
          visibleText = await this.tmux.captureVisible(session.id).catch(() => "");
          status = this.agentStatus.status(session.id, visibleText, session, stored || {});
        } catch { /* fallback status */ }
      }

      const identity = agentIdentity(session.id, stored || session, this.store);
      const isSelf = Boolean(callerSessionId && (session.id === callerSessionId || identity.agentId === callerAgentId || identity.agentAliases.includes(callerSessionId)));
      return {
        id: identity.agentId,
        sessionId: session.id,
        aliases: identity.agentAliases,
        ...(isSelf ? { self: true } : {}),
        name: stored?.name || session.name || session.id,
        assistant: session.assistant,
        projectId: stored?.projectId || null,
        projectName: project?.name || null,
        cwd: session.cwd,
        status: status.state || "available",
        statusLabel: status.label || "Disponible",
        activityAt: session.activityAt,
        workedAt: this.workClock ? this.workClock.read(session.id, status, visibleText) : stored?.workedAt || null,
        favorite: this.access?.pinned && profileId ? Boolean(this.access.pinned(profileId, session.id, stored || {})) : Boolean(stored?.favorite),
        description: stored?.description || session.description || null,
        ...(stored?.launchError ? { launchError: stored.launchError.message } : {}),
      };
    }));

    return enriched.sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || workedTime(b) - workedTime(a));
  }

  // callerSessionId: the calling agent, whose project a name is looked up in. project: the project the caller named.
  async resolve(query, { profileId = null, callerSessionId = null, project = null } = {}) {
    const target = cleanString(query, 120);
    if (!target) throw new Error("Target agent name or ID is required.");
    // Resolving does not need to read each agent's screen: that was most of the read/send slowness.
    const agents = await this.list({ profileId, withStatus: false });
    if (!agents.length) throw new Error("No active agent in Noyau.");
    const isKnownId = agents.some((agent) => agent.id === target || agent.sessionId === target || agent.aliases.includes(target));
    // A stored session the caller cannot see (or that stopped) is an ID, never a name.
    if (!isKnownId && this.store?.get(target)) throw Object.assign(new Error(`Agent not found for "${target}".`), { statusCode: 404 });
    const caller = callerSessionId ? this.store?.get(callerSessionId) : null;
    return resolveAgentTarget(agents, target, { callerProjectId: caller ? caller.projectId || null : undefined, project: cleanString(project, 120) || null });
  }

  // For a message: an agent archived for inactivity comes back to read it.
  async resolveForMessage(query, options = {}) {
    try { return await this.resolve(query, options); }
    catch (error) {
      if (!this.revival || ![404, undefined].includes(error.statusCode)) throw error;
      const archived = await this.revival.find(cleanString(query, 120), options);
      const agent = await this.resolve(archived ? await this.revival.restore(archived) : query, options);
      return { ...agent, isRevived: Boolean(archived) };
    }
  }

  assertIsolatedTarget(caller, { project, cwd }) {
    const refused = (message) => Object.assign(new Error(message), { statusCode: 403, code: "isolated-agent" });
    if ((project || null) !== (caller.projectId || null)) throw refused("An isolated agent can only start agents in its own project.");
    const roots = [caller.cwd, caller.projectId ? this.projects?.get(caller.projectId)?.rootPath : null].filter(Boolean);
    if (cwd && !roots.some((root) => realInside(path.resolve(cwd), root))) throw refused("An isolated agent can only start agents in its own project folder.");
  }

  async context(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const stored = this.store ? this.store.get(agent.sessionId) : null;

    let messages = [];
    if (this.handover) {
      try {
        messages = await this.handover.messages({
          assistant: agent.assistant,
          threadId: stored?.threadId,
          agentSessionId: stored?.agentSessionId,
          claudeAccountId: stored?.claudeAccountId,
          codexAccountId: stored?.codexAccountId,
          profileId: stored?.profileId,
          cwd: agent.cwd,
        });
      } catch { /* messages optionnels */ }
    }

    let visibleTail = "";
    try {
      visibleTail = await this.tmux.captureVisible(agent.sessionId).catch(() => "");
    } catch { /* tail optionnel */ }

    let git = null;
    if (agent.cwd) {
      try {
        const { stdout: branch } = await execFileAsync("git", ["branch", "--show-current"], { cwd: agent.cwd, timeout: 3000 });
        const { stdout: lastCommit } = await execFileAsync("git", ["log", "-1", "--oneline"], { cwd: agent.cwd, timeout: 3000 });
        const { stdout: status } = await execFileAsync("git", ["status", "-s"], { cwd: agent.cwd, timeout: 3000 });
        git = {
          branch: branch.trim(),
          lastCommit: lastCommit.trim(),
          status: status.trim().slice(0, 1500),
        };
      } catch { /* no git or error */ }
    }

    let projectFiles = [];
    if (this.projectFiles && agent.projectId) {
      try {
        projectFiles = await this.projectFiles.list(agent.projectId);
      } catch { /* fichiers optionnels */ }
    }

    return {
      agent,
      messages: messages.slice(-15),
      visibleTail: visibleTail.split("\n").slice(-40).join("\n").trim(),
      git,
      projectFiles,
    };
  }

  // Who signs a message: a calling agent always under its stored name and project, whatever name the request gives.
  sender(callerSessionId, callerName) {
    const stored = callerSessionId ? this.store?.get(callerSessionId) : null;
    const projectName = stored?.projectId ? this.projects?.get(stored.projectId)?.name || null : null;
    const name = stored?.name || callerName || "un autre agent Noyau";
    return { isAgent: Boolean(stored), projectId: stored?.projectId || null, projectName, title: headerText(`${name}${projectName ? ` (Projet ${projectName})` : ""}`) };
  }

  async send(query, { message, callerSessionId = null, callerName = null, profileId = null, project = null, byPerson = false } = {}) {
    const text = cleanString(message, 50000);
    if (!text) throw new Error("Message to send is required.");

    const target = await this.resolveForMessage(query, { profileId, callerSessionId, project });
    if (callerSessionId) {
      const callerStored = this.store ? this.store.get(callerSessionId) : null;
      const callerAgentId = agentIdentity(callerSessionId, callerStored || {}, this.store).agentId;
      if (target.sessionId === callerSessionId || target.id === callerAgentId || (target.aliases || []).includes(callerSessionId)) {
        throw Object.assign(
          new Error(`Cannot send a message to yourself ("${target.name}", ID ${target.id}): you are this agent (even after an engine switch). Continue your own work directly instead of messaging yourself.`),
          { statusCode: 400 },
        );
      }
    }
    if (profileId && this.access && !this.access.sessionWritable(profileId, target.sessionId)) throw new Error(`"${target.name}" is shared with you as read-only: you cannot message it.`);

    const sender = this.sender(callerSessionId, callerName);
    const isOtherProject = sender.isAgent && sender.projectId !== (target.projectId || null);
    if (sender.isAgent && callerSessionId && !byPerson && target.projectId && target.assistant !== "shell") {
      this.countTrial?.observe({ kind: "message", projectId: target.projectId, profileId, callerSessionId, engine: target.assistant, agentId: target.sessionId, text })(target.sessionId);
    }
    const formatted = `[Message inter-agent de « ${sender.title} »]:\n${isOtherProject ? `${OTHER_PROJECT_NOTICE}\n` : ""}${text}`;
    const answer = () => ({
      success: true,
      target: {
        id: target.id,
        sessionId: target.sessionId,
        name: target.name,
        assistant: target.assistant,
        project: target.projectName,
        cwd: target.cwd,
      },
      // The sender reads this too: an exact ID is delivered, even when it is the wrong agent's.
      ...(isOtherProject ? { otherProject: `"${target.name}" works on ${target.projectName ? `project ${target.projectName}` : "no project"}, you work on ${sender.projectName ? `project ${sender.projectName}` : "no project"}. If that was not intended, tell it now to ignore this message.` } : {}),
      ...(target.isRevived ? { revived: `"${target.name}" was archived for inactivity: it is back, under ID ${target.id}.` } : {}),
      message: text,
      formatted,
    });
    // Between agents, with the setting on: kept in the recipient's inbox and read from there, not typed.
    // One too long for the command to print whole on this engine is typed as before.
    if (this.inbox?.isEnabled() && !byPerson && sender.isAgent && target.assistant !== "shell" && framedBytes(formatted) <= inboxMaxBytes(target.assistant)) {
      await this.inbox.post(target.sessionId, formatted, { profileId, sessionId: callerSessionId }, { isStop: /^(stop|arrête|arrete)(?![\p{L}])/iu.test(text) });
      return { ...answer(), held: true, boxed: true };
    }
    // The user is typing into this agent: the message goes out once they have sent their prompt,
    // the caller does not wait.
    // Draft in progress or previous send queued: the caller never waits more than a few seconds.
    let held = Boolean(this.tmux.inputGate?.busy(target.sessionId) || this.tmux.submitQueues?.has(target.sessionId));
    let isAnswered = false;
    const delivery = this.tmux.submit(target.sessionId, formatted, { byPerson, durable: true, awaitArrival: true, isAnswered: () => isAnswered, sender: { profileId, sessionId: callerSessionId } });
    delivery.catch((error) => { if (isAnswered) console.warn(`[agent-tools] deferred message to ${target.id} not delivered: ${error.message}`); });
    if (!held) {
      let timer;
      const outcome = await Promise.race([delivery.then((sent) => (sent?.arrived === false ? "held" : "sent")), new Promise((resolve) => { timer = setTimeout(() => resolve("held"), this.deliveryWaitMs ?? 5_000); })]).finally(() => clearTimeout(timer));
      held = outcome === "held";
    }
    isAnswered = true;
    // "held" is a promise to deliver: it is on disk before anyone is told so.
    if (held) await this.tmux.outbox?.saved();

    return { ...answer(), held };
  }

  // Several agents at once on a subject: each knows the subject, its teammates and who to report to.
  async createTeam({ topic, members, assistant = null, model = null, projectId = null, cwd = null, worktree = false, callerSessionId = null, callerName = null, reportCommand = null, capPercent = null, profileId = null, planFirst = false, engineStrict = false, pickByQuota = false }) {
    topic = String(topic || "").trim();
    members = (Array.isArray(members) ? members : []).map((member) => ({ name: String(member?.name || "").trim().slice(0, 60), task: String(member?.task || "").trim().slice(0, 4000), assistant: ["claude", "codex", "antigravity"].includes(member?.assistant) ? member.assistant : null, engineStrict: member?.engineStrict === true }));
    if (!topic || members.length < 2 || members.length > 8 || members.some((member) => !member.name)) throw new Error("Invalid team: a topic and 2 to 8 named agents are required.");
    if (new Set(members.map((member) => member.name.toLowerCase())).size !== members.length) throw new Error("Two teammates have the same name.");
    // Cap checked before launching anything.
    if (capPercent !== null && capPercent !== undefined && capPercent !== "" && !this.teams) throw new Error("Team cap unavailable.");
    this.teams?.constructor.validCap?.(capPercent);
    const lead = callerName || callerSessionId || "le fondateur";
    const created = [];
    for (const member of members) {
      const mates = members.filter((other) => other !== member).map((other) => `« ${other.name} »${other.task ? ` (${other.task.slice(0, 120)})` : ""}`).join(", ");
      const prompt = [
        `Shared team topic: ${topic}`,
        member.task ? `Your role: ${member.task}` : null,
        `Teammates launched at the same time: ${mates}. Coordinate with them via noyau-agent send rather than redoing their work.`,
        planFirst ? `${PLAN_INSTRUCTION} The founder approves from Noyau; notify ${lead} that your plan is awaiting approval.` : null,
        callerSessionId ? `When finished, send a short report to ${lead}${reportCommand ? ` (${reportCommand} send ${callerSessionId} "...")` : ""}.` : "When finished, summarize your work in a few lines for the founder.",
      ].filter(Boolean).join("\n");
      const result = await this.create({ name: member.name, assistant: member.assistant || assistant, model: member.assistant && member.assistant !== assistant ? null : model, projectId, projectName: projectId, cwd, prompt, description: `Team "${topic.slice(0, 60)}": ${member.task.slice(0, 80) || member.name}`, worktree, callerSessionId, callerName, profileId, engineStrict: engineStrict || member.engineStrict, pickByQuota });
      created.push({ id: result.agent?.id, name: result.agent?.name, assistant: result.agent?.assistant, projectId: result.agent?.projectId || null, worktree: result.worktree || null, ...(result.engineFallback ? { engineFallback: result.engineFallback } : {}), ...(result.launchError ? { launchError: result.launchError } : {}) });
    }
    // The UI groups teammates under their common subject.
    const teamTag = { id: `team-${Date.now().toString(36)}`, name: topic.slice(0, 60) };
    for (const member of created) if (member.id && this.store?.get(member.id)) await this.store.set(member.id, { ...this.store.get(member.id), team: teamTag });
    const cap = this.teams?.constructor.validCap?.(capPercent) ?? null;
    const team = cap && this.teams ? await this.teams.create({ topic, projectId: created[0]?.projectId || projectId, members: created, capPercent: cap, profileId }) : null;
    return { success: true, topic, agents: created, team: team ? { id: team.id, capPercent: team.capPercent } : null };
  }

  async create({
    name = null,
    assistant = null,
    model = null,
    engineEffort = null,
    projectId = null,
    projectName = null,
    cwd = null,
    prompt = null,
    yolo = null,
    permissionMode = null,
    projectLogo = null,
    description = null,
    callerSessionId = null,
    callerName = null,
    profileId = null,
    fork = null,
    worktree = false,
    repositories = null,
    planFirst = false,
    // Keep the given engine even when its quota is used up (the founder named it).
    engineStrict = false,
    // Agent-tools path: choose an engine/account with quota (codex > claude > antigravity).
    pickByQuota = false,
    // Internal only (not exposed over HTTP): resume a rewritten Claude transcript, and launch on given engine accounts.
    resumeFrom = null,
    claudeAccountId = null,
    codexAccountId = null,
    engineAccountId = null,
    screenControl = false,
    // Internal only: people outside the owner can write into this agent ("webhook", "comments", "shared").
    outsideInput = null,
  } = {}) {
    let caller = null;
    // Fork: the new agent resumes the whole thread of an existing agent (same engine, folder and account), then diverges.
    let parent = null, forkFrom = null, forkSourceId = null;
    if (fork) {
      const source = await this.resolve(fork, { profileId, callerSessionId });
      this.assertOwned(source, profileId);
      forkSourceId = source.sessionId;
      parent = this.store?.get(source.sessionId) || null;
      forkFrom = parent?.assistant === "claude" ? parent.agentSessionId : parent?.assistant === "codex" ? parent.threadId : null;
      if (!forkFrom) throw new Error(`Cannot fork: "${source.name}" does not have a saved Claude or Codex thread yet.`);
      assistant = parent.assistant; model = model || parent.model || null; cwd = cwd || parent.cwd; projectId = projectId || parent.projectId || null;
    }
    // Resume: a Claude thread written by Noyau itself (a promoted subagent), forked so the copy stays untouched.
    if (resumeFrom) {
      if (fork) throw new Error("Resume and fork cannot be combined.");
      if (!/^[0-9a-f-]{8,64}$/i.test(String(resumeFrom.sessionId || ""))) throw new Error("Cannot resume: invalid thread ID.");
      forkFrom = String(resumeFrom.sessionId);
      assistant = "claude";
      claudeAccountId = resumeFrom.claudeAccountId || claudeAccountId;
    }
    if (callerSessionId && this.store) {
      caller = this.store.get(callerSessionId) || null;
      // An agent from another account lends neither its project, nor its folder, nor its settings.
      if (caller && profileId && caller.profileId !== profileId) caller = null;
    }

    // An isolated agent's children stay isolated and in its own project: they must not reach what it cannot.
    if (caller?.isolated) this.assertIsolatedTarget(caller, { project: this.visibleProjectId(projectId || projectName || caller.projectId, profileId), cwd });
    const requestedProject = projectId || projectName || null;
    let targetProjectId = this.visibleProjectId(requestedProject, profileId);
    if (requestedProject && !targetProjectId) throw new Error(`Project "${requestedProject}" not found. Existing projects: ${this.projectList(profileId)}`);
    if (targetProjectId && profileId && this.access && !this.access.projectWritable(profileId, targetProjectId)) throw new Error("This project is shared with you as read-only: you cannot create an agent in it.");
    if (!targetProjectId && caller?.projectId) {
      targetProjectId = caller.projectId;
    }

    const project = targetProjectId && this.projects ? this.projects.get(targetProjectId) : null;

    let targetCwd = cwd ? path.resolve(cwd) : null;
    if (targetCwd && profileId && this.access?.assertDirectory) this.access.assertDirectory(profileId, targetCwd);
    if (!targetCwd) {
      if (caller?.cwd) {
        targetCwd = path.resolve(caller.cwd);
      } else if (project?.rootPath) {
        targetCwd = path.resolve(project.rootPath);
      } else {
        // A member without a project starts from a scratch folder rather than the shared projects root.
        const own = profileId && this.access?.defaultDirectory ? await this.access.defaultDirectory(profileId, name) : null;
        targetCwd = path.resolve(own || this.workspaceRoot);
      }
    }

    let targetYolo = true;
    let targetMode = null;
    if (validPermissionMode(permissionMode)) {
      targetMode = permissionMode;
      targetYolo = targetMode === "full";
    } else if (typeof yolo === "boolean") {
      targetYolo = yolo;
    } else if (caller) {
      targetYolo = caller.yolo ?? caller.runningYolo ?? true;
      // An agent launched by another inherits its mode, not just the boolean.
      targetMode = permissionModeOf({ ...caller, yolo: targetYolo });
    } else if (validPermissionMode(project?.defaultPermissionMode)) {
      targetMode = project.defaultPermissionMode;
      targetYolo = targetMode === "full";
    }
    // A child never gets more than its creator: otherwise a supervised agent spawns a full-access one in a single call.
    if (caller) {
      const ceiling = permissionModeOf({ ...caller, yolo: caller.yolo ?? caller.runningYolo ?? false });
      const wanted = targetMode || (targetYolo ? "full" : "supervised");
      if (PERMISSION_MODES.indexOf(wanted) > PERMISSION_MODES.indexOf(ceiling)) {
        targetMode = ceiling;
        targetYolo = ceiling === "full";
      }
    }

    let targetAssistant = assistant ? String(assistant).trim().toLowerCase() : null;
    if (!targetAssistant && caller?.assistant) {
      targetAssistant = caller.assistant;
    }
    // The created agent inherits its creator's restriction: otherwise the ban is bypassed with one call.
    const inherited = caller?.restrictions || null;
    if (!targetAssistant || ![...["codex", "claude", "claude-design", "antigravity", "shell"], ...GENERIC_ENGINES.filter((id) => !["custom", "acp"].includes(id))].includes(targetAssistant)) {
      if (assistant && inherited) assertEngineAllowed(inherited, targetAssistant);
      targetAssistant = inherited ? RESTRICTABLE_ENGINES.find((engine) => engineAllowed(inherited, engine)) : "codex";
    }
    if (inherited && !assistant && !engineAllowed(inherited, targetAssistant)) targetAssistant = RESTRICTABLE_ENGINES.find((engine) => engineAllowed(inherited, engine));
    let engineFallback = null, engineNote = null;
    // Free to pick: may also move off an engine whose CLI dies at launch (skip: engine -> its error line).
    const choosing = pickByQuota && this.engineQuota && !forkFrom && !claudeAccountId && !codexAccountId && !engineAccountId;
    const requestedEngine = assistant ? targetAssistant : null;
    const owner = profileId || caller?.profileId || null;
    const applyChoice = async (skip = {}) => {
      const allowed = (engine) => {
        if (inherited && !engineAllowed(inherited, engine)) return false;
        if (this.engineQuota.allowed && !this.engineQuota.allowed(engine)) return false;
        try { if (owner && this.access?.assertLimits) this.access.assertLimits(owner, engine); } catch { return false; }
        return true;
      };
      const order = this.engineQuota.priority?.(owner) || undefined;
      const choice = await chooseEngine({ requested: requestedEngine, strict: engineStrict === true, allowed, skip, order, probe: (engine, account) => this.engineQuota.probe(engine, { profileId: owner, ...(engine === targetAssistant && model ? { model } : {}), ...(account ? { account } : {}) }) });
      if (choice.engine !== targetAssistant) model = null; // a model id of one engine means nothing to another
      targetAssistant = choice.engine;
      claudeAccountId = choice.accountId && targetAssistant === "claude" ? choice.accountId : null;
      codexAccountId = choice.accountId && targetAssistant === "codex" ? choice.accountId : null;
      engineFallback = choice.fallback || engineFallback;
      engineNote = choice.allExhausted ? `Every engine is out of quota or fails to start: created on ${targetAssistant}.` : null;
      return choice;
    };
    if (choosing) await applyChoice();
    assertEngineAllowed(inherited, targetAssistant);
    if (profileId && this.access?.assertLimits) this.access.assertLimits(profileId, targetAssistant);
    let requestedModel = model == null || model === "" ? null : String(model).trim();
    if (requestedModel && !/^[a-zA-Z0-9._:/\[\]-]{1,100}$/.test(requestedModel)) {
      throw new Error(`Invalid model "${requestedModel.slice(0, 100)}". List the real ones with: node scripts/noyau-agent.mjs models ${targetAssistant}`);
    }
    if (requestedModel && this.modelCatalog) {
      const { models = [] } = await this.modelCatalog(targetAssistant).catch(() => ({}));
      // An unreadable catalog does not block creation: the CLI then reports an unknown model itself.
      if (models.length) {
        const known = matchModel(targetAssistant, models, requestedModel);
        if (!known) throw Object.assign(new Error(unknownModelMessage(targetAssistant, models, requestedModel)), { statusCode: 400 });
        requestedModel = known;
        if (model) model = known;
      }
    }
    const targetModel = resolveModel(inherited, targetAssistant, requestedModel, { strict: true });

    let targetName = name ? String(name).trim().slice(0, 60) : null;
    if (!targetName) {
      const prefix = targetAssistant === "claude" ? "Claude" : targetAssistant === "antigravity" ? "Antigravity" : targetAssistant === "codex" ? "Codex" : "Agent";
      targetName = `${prefix} ${project?.name || "Sub"}`;
    }

    // Separate git folder: several agents on the same repo work without overwriting each other's files.
    // worktree null: project setting (noyau.json defaultWorktree, then settings).
    const wantWorktree = worktree ?? (this.projectSetup ? await this.projectSetup.defaultWorktree({ projectId: targetProjectId, cwd: targetCwd }) : false);
    let isolated = null;
    if (wantWorktree && !forkFrom) {
      isolated = this.projectSetup
        ? await this.projectSetup.createWorktree({ projectId: targetProjectId, cwd: targetCwd, name: targetName, prompt: prompt || "", repositories: Array.isArray(repositories) ? repositories : null })
        : await createAgentWorktree(targetCwd, targetName);
      targetCwd = isolated.cwd;
    }
    const initialPrompt = [prompt ? cleanString(prompt, 50000) : null, planFirst && prompt && !String(prompt).includes(PLAN_INSTRUCTION) ? PLAN_INSTRUCTION : null, isolated ? worktreePrompt(isolated) : null].filter(Boolean).join("\n\n") || null;
    const finalDescription = description ? cleanString(description, 1000) : (
      initialPrompt ? `Created by ${caller?.name || callerName || "agent"}: ${initialPrompt.slice(0, 100)}` : `Agent ${project?.name || ""}`
    );

    const targetProjectLogo = typeof projectLogo === "boolean"
      ? projectLogo
      : Boolean(targetProjectId || caller?.projectLogo);

    const outside = outsideInput || [callerSessionId, parent && forkSourceId].map((id) => id && this.outsideInputOf?.(id)).find(Boolean) || null;

    const launch = () => this.tmux.create({
      name: targetName,
      assistant: targetAssistant,
      // After a switch the model was dropped: the new engine's default.
      model: model ? targetModel : resolveModel(inherited, targetAssistant, null, { strict: true }),
      ...(engineEffort ? { engineEffort } : {}),
      cwd: targetCwd,
      prompt: initialPrompt,
      yolo: targetYolo,
      permissionMode: targetMode,
      projectLogo: targetProjectLogo,
      projectId: targetProjectId,
      profileId: profileId || caller?.profileId || null,
      shared: Boolean(project?.shared || caller?.shared),
      description: finalDescription,
      ...(forkFrom ? { forkFrom } : {}),
      ...(caller?.isolated ? { isolationRequired: true } : {}),
      ...Object.fromEntries(Object.entries({ claudeAccountId: parent?.claudeAccountId || claudeAccountId, codexAccountId, engineAccountId }).filter(([, value]) => value)),
      ...(inherited ? { restrictions: inherited } : {}),
      // Who made it: a Stop of that agent pauses this one too.
      ...(callerSessionId ? { creatorId: callerSessionId } : {}),
      // Given by the person's own launch (a playbook on full control), never over HTTP.
      ...(screenControl === true ? { screenControl: true } : {}),
      // What the child is told or resumes can carry what outside people wrote to its creator.
      ...(outside ? { outsideInput: outside } : {}),
      // Its consumption counts toward the cap of the mission that created it.
      ...(caller?.missionParent || missionActive(caller?.autonomy) ? { missionParent: caller.missionParent || callerSessionId } : {}),
    });
    const noteCreated = caller && callerSessionId && targetProjectId && prompt
      ? this.countTrial?.observe({ kind: "create", projectId: targetProjectId, profileId, callerSessionId, engine: targetAssistant, text: String(prompt) }) : null;
    let session = await launch();
    // Answer only once the CLI really runs, or died: a dead launch is never reported as a success.
    let outcome = this.tmux.launchOutcome ? await this.tmux.launchOutcome(session.id) : null;
    const failedEngines = {};
    while (outcome?.failed && choosing && engineStrict !== true) {
      failedEngines[targetAssistant] = outcome.error;
      const failedEngine = targetAssistant;
      const next = await applyChoice(failedEngines);
      if (next.allExhausted || next.engine === failedEngine) break;
      // Replaced by an agent on the next engine: the response names the switch.
      await this.tmux.kill(session.id).catch(() => {});
      session = await launch();
      outcome = this.tmux.launchOutcome ? await this.tmux.launchOutcome(session.id) : null;
    }
    if (!outcome?.failed) noteCreated?.(session.id);
    const launchError = outcome?.failed ? { engine: session.assistant, message: outcome.error } : null;
    if (isolated && this.projectSetup) {
      this.projectSetup.adopt(isolated.scope, session.id);
      // Kept for end of turn (runOnSettle) and folder removal.
      const record = this.store?.get(session.id);
      if (record) await this.store.set(session.id, { ...record, worktree: { path: isolated.path, branch: isolated.branch, base: isolated.base, repositories: isolated.repositories } });
    }

    return {
      success: !launchError,
      agent: {
        id: agentIdentity(session.id, session).agentId,
        sessionId: session.id,
        name: session.name,
        assistant: session.assistant,
        model: session.model || null,
        projectId: session.projectId,
        projectName: project?.name || null,
        cwd: session.cwd,
        yolo: session.yolo,
        permissionMode: permissionModeOf(session),
        prompt: initialPrompt,
        ...(parent ? { forkedFrom: parent.name } : {}),
        ...(isolated ? { worktree: isolated.path, branch: isolated.branch, ...(isolated.repositories?.length > 1 ? { repositories: isolated.repositories.map((repo) => repo.rel || repo.name) } : {}), ...(isolated.scripts ? { scripts: isolated.scripts } : {}), ...(isolated.warnings?.length ? { warnings: isolated.warnings } : {}) } : {}),
        state: launchError ? "error" : session.agentState,
      },
      ...(launchError ? { launchError, next: [`The agent is kept with its error. Fix the ${launchError.engine} CLI, then switch its engine or restart it.`] } : {}),
      ...(engineFallback ? { engineFallback } : {}),
      ...(engineNote ? { engineNote } : {}),
    };
  }

  async assignProject(query, projectTarget, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    this.assertOwned(agent, profileId);
    const targetProjectId = this.visibleProjectId(projectTarget, profileId);
    if (!targetProjectId) throw new Error(`Project "${projectTarget}" not found. Existing projects: ${this.projectList(profileId)}`);
    if (profileId && this.access && !this.access.projectWritable(profileId, targetProjectId)) throw new Error("This project is shared with you as read-only.");
    const current = this.store ? this.store.get(agent.sessionId) : null;
    if (!current) throw new Error("Agent not found in store.");
    const project = this.projects.get(targetProjectId);
    const updated = {
      ...current,
      projectId: targetProjectId,
      projectLogo: current.projectLogo !== false,
      shared: Boolean(project?.shared || current.shared),
    };
    await this.store.set(agent.sessionId, updated);
    return {
      success: true,
      agent: {
        id: agent.id,
        name: current.name,
        projectId: targetProjectId,
        projectName: project?.name || null,
      },
    };
  }

  assertOwned(agent, profileId) {
    if (profileId && this.store?.get(agent.sessionId)?.profileId !== profileId) throw new Error(`"${agent.name}" belongs to another account: only its owner can do this.`);
  }

  // Project designated by id or name, among those this account can see only.
  visibleProjectId(raw, profileId) {
    if (!raw || !this.projects) return null;
    if (!profileId || !this.access) return resolveProjectId(raw, this.projects);
    const visible = Object.fromEntries(Object.entries(this.projects.all()).filter(([id]) => this.access.projectVisible(profileId, id)));
    return resolveProjectId(raw, { get: (id) => visible[id] || null, all: () => visible });
  }

  projectList(profileId) {
    if (!this.projects?.all) return "";
    return Object.entries(this.projects.all()).filter(([id]) => !profileId || !this.access || this.access.projectVisible(profileId, id)).map(([id, p]) => `"${p.name}" (${id})`).join(", ") || "none";
  }

  // Same closing as in the app: the conversation is archived first, and nothing stops when it cannot be.
  async stop(query, { profileId = null, callerSessionId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    this.assertOwned(agent, profileId);
    if (this.store && this.store.get(agent.sessionId)?.core) {
      throw new Error("Noyau base agent: cannot be deleted.");
    }
    if (!this.closeAgent) throw new Error("Archiving is unavailable: the agent was not stopped.");
    const closedBy = callerSessionId && callerSessionId !== agent.sessionId ? this.store?.get(callerSessionId)?.name || null : null;
    await this.closeAgent(agent.sessionId, { closedBy });
    return {
      success: true,
      stopped: agent.id,
      name: agent.name,
      archived: true,
    };
  }

  /** Relaunches the agent's CLI on the same conversation, never mid-turn. relaunch(id) and blocker(id) come from the server. */
  async restart(query, { profileId = null, callerSessionId = null, relaunch, blocker }) {
    const agent = await this.resolve(query, { profileId });
    this.assertOwned(agent, profileId);
    if (agent.sessionId === callerSessionId) throw publicError("restart-self", "An agent cannot restart itself: it would cut its own turn.");
    const reason = await blocker(agent.sessionId);
    if (reason) throw Object.assign(new Error(reason), { statusCode: 409 });
    return { success: true, restarted: agent.id, name: agent.name, ...await relaunch(agent.sessionId) };
  }

  // Explicit repair for historical IDs whose predecessor metadata was deleted by old switches.
  async addAlias(query, alias, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const current = this.store?.get(agent.sessionId);
    if (!current) throw new Error("Agent not found.");
    if (profileId && current.profileId !== profileId) throw notOwner();
    if (typeof alias !== "string" || !/^noyau-[a-zA-Z0-9_-]{1,74}$/.test(alias)) throw new Error("Invalid agent alias.");
    const normalized = alias.toLowerCase();
    for (const [sessionId, entry] of Object.entries(this.store.all())) {
      if (sessionId === agent.sessionId) continue;
      const identity = agentIdentity(sessionId, entry, this.store);
      if ([sessionId, identity.agentId, ...identity.agentAliases].some((id) => id.toLowerCase() === normalized)) throw new Error("ID already assigned to another agent.");
    }
    const identity = agentIdentity(agent.sessionId, { ...current, agentAliases: [...(current.agentAliases || []), alias] }, this.store);
    await this.store.set(agent.sessionId, { ...current, ...identity });
    return { success: true, id: identity.agentId, sessionId: agent.sessionId, aliases: identity.agentAliases };
  }

  // Rename keeps the stable id, aliases and memory: only the display name changes.
  async rename(query, name, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const current = this.store?.get(agent.sessionId);
    if (!current) throw new Error("Agent not found.");
    if (profileId && current.profileId !== profileId) throw notOwner();
    const next = String(name ?? "").trim().slice(0, 60);
    if (!next) throw new Error("Name required.");
    const lower = next.toLowerCase();
    for (const [sessionId, entry] of Object.entries(this.store.all())) {
      if (sessionId === agent.sessionId || entry?.profileId !== current.profileId) continue;
      if (String(entry?.name || "").trim().toLowerCase() === lower) throw new Error(`Name "${next}" is already used by another agent.`);
    }
    await this.store.set(agent.sessionId, { ...current, name: next });
    return { success: true, id: agent.id, sessionId: agent.sessionId, previousName: current.name || null, name: next };
  }

  async memoryUsage(query, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Agent memory unavailable.");
    const agent = await this.resolve(query, { profileId });
    const state = await this.memory.read(agent.sessionId, this.store.get(agent.sessionId));
    return { used: state.notes.length, limit: NOTES_LIMIT };
  }

  async memoryNotes(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    return this.memory.listNotes(agent.sessionId, this.store.get(agent.sessionId));
  }

  async mutateMemoryNote(query, id, options, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    const state = await this.memory.mutateNote(agent.sessionId, { ...options, id });
    return { ...state, text: this.memory.render(state) };
  }

  async memoryHistory(query, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    return { versions: await this.memory.history(agent.sessionId, this.store.get(agent.sessionId)) };
  }

  async memoryVersion(query, versionId, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    return this.memory.readVersion(agent.sessionId, versionId, this.store.get(agent.sessionId));
  }

  async deleteMemoryVersion(query, versionId, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    const metadata = this.store.get(agent.sessionId);
    if (profileId && metadata?.profileId !== profileId) throw notOwner();
    return this.memory.deleteVersion(agent.sessionId, versionId, metadata);
  }

  async tidyMemory(query, options = null, { profileId = null } = {}) {
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    if (!options) return this.memory.tidyPreview(agent.sessionId);
    const state = await this.memory.tidy(agent.sessionId, options);
    return { ...state, text: this.memory.render(state) };
  }

  async restoreMemory(query, versionId, { profileId = null, revision, isPerson = false } = {}) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw publicError("memory-revision-required", "A memory revision is required to restore notes.");
    const agent = await this.resolve(query, { profileId });
    const metadata = this.store.get(agent.sessionId);
    if (profileId && metadata?.profileId !== profileId) throw notOwner();
    const version = await this.memory.readVersion(agent.sessionId, versionId, metadata);
    const state = await this.memory.writeNotes(agent.sessionId, { text: version.notes, revision, restore: true, restoreRecords: version.noteRecords, restoreArchive: version.archivedNotes, isPerson });
    return { ...state, text: this.memory.render(state) };
  }

  // view "brief": what an agent needs to go on working, within its budget. Otherwise everything, for the memory screen.
  async readMemory(query, { profileId = null, view = null } = {}) {
    if (!this.memory) throw new Error("Agent memory unavailable.");
    const agent = await this.resolve(query, { profileId });
    const metadata = this.store.get(agent.sessionId);
    await this.memory.prepare(agent.sessionId, metadata);
    const state = await this.memory.read(agent.sessionId, metadata);
    if (view === "brief" && !this.memory.isLegacy()) return { agentId: state.agentId, revision: state.revision, text: await this.memory.brief(agent.sessionId, metadata, { moment: "refresh", state, reader: profileId || metadata?.profileId || null }) };
    const progress = await this.memory.progress?.(agent.sessionId, metadata).catch(() => "") || "";
    return { ...state, text: `${this.memory.render(state, { metadata })}${progress ? `\n${progress}` : ""}` };
  }

  async writeMemory(query, options, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Agent memory unavailable.");
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    let state;
    try { state = await this.memory.writeNotes(agent.sessionId, options); }
    catch (error) {
      // Note rejected because memory is full: compact it, then retry once.
      if (!options?.append || error.publicCode !== "memory-notes-limit") throw error;
      // If the summary fails, the note goes through anyway: the oldest go to the archives instead of refusing everything.
      if (this.memory.compactor) await this.memory.compactNotes(agent.sessionId).catch(() => {});
      state = await this.memory.writeNotes(agent.sessionId, { ...options, revision: undefined, archiveOverflow: true });
    }
    if (options?.append && this.memory.compactor && state.notes.length >= NOTES_LIMIT * 0.85) void this.memory.compactNotes(agent.sessionId).catch(() => {});
    const isProgress = options?.append && !options.isPerson && isProgressText(options.text);
    return { ...state, text: this.memory.render(state), ...(isProgress ? { hint: PROGRESS_HINT } : {}) };
  }

  async compactMemory(query, { profileId = null } = {}) {
    if (!this.memory) throw new Error("Agent memory unavailable.");
    const agent = await this.resolve(query, { profileId });
    if (profileId && this.store.get(agent.sessionId)?.profileId !== profileId) throw notOwner();
    return this.memory.compactNotes(agent.sessionId, this.store.get(agent.sessionId), { minLength: 0 });
  }
}

export function worktreePrompt(isolated) {
  const lines = [`You are working in an isolated git folder (${isolated.path}) on branch ${isolated.branch}${isolated.base ? `, created from ${isolated.base}` : ""}. Commit on this branch; do not touch the repository's main folder. When done, push the branch and notify whoever launched you.`];
  if (isolated.repositories?.length > 1) lines.push(`This folder groups ${isolated.repositories.length} repositories, each on branch ${isolated.branch}: ${isolated.repositories.map((repo) => repo.rel && repo.rel !== "." ? repo.rel : repo.name).join(", ")}. Commit and push in each modified repository.`);
  if (isolated.scripts?.failed) lines.push(`The preparation script "${isolated.scripts.failed.name}" failed (exit code ${isolated.scripts.failed.exitCode}): check it before starting.`);
  for (const warning of isolated.warnings || []) lines.push(warning);
  return lines.join("\n");
}

// git worktree sibling of the repo (.noyau-worktrees/<repo>-<agent>), branch agent/<agent> from HEAD.
export async function createAgentWorktree(cwd, name, run = execFileAsync) {
  const top = (await run("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 5000 }).catch(() => ({ stdout: "" }))).stdout.trim();
  if (!top) throw new Error("Cannot create isolated folder: this folder is not a git repository.");
  const base = (await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: top, timeout: 5000 })).stdout.trim();
  const slug = String(name || "agent").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "agent";
  const root = path.join(path.dirname(top), ".noyau-worktrees");
  await fs.mkdir(root, { recursive: true });
  let suffix = "", attempt = 0, target, branch;
  while (true) {
    branch = `agent/${slug}${suffix}`; target = path.join(root, `${path.basename(top)}-${slug}${suffix}`);
    const taken = await fs.stat(target).then(() => true, () => false) || await run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: top, timeout: 5000 }).then(() => true, () => false);
    if (!taken) break;
    suffix = `-${++attempt + 1}`;
    if (attempt > 20) throw new Error("Cannot create isolated folder: too many folders with the same name.");
  }
  await run("git", ["worktree", "add", "-b", branch, target, "HEAD"], { cwd: top, timeout: 60000 });
  // Read by the review screen: merge into the original branch, not a guessed one.
  await run("git", ["config", `branch.${branch}.noyauBase`, base], { cwd: top, timeout: 5000 }).catch(() => {});
  // git prints the resolved top level (/private/var on macOS): compare it with the resolved folder too.
  const real = await fs.realpath(path.resolve(cwd)).catch(() => path.resolve(cwd));
  return { path: target, branch, base, cwd: path.join(target, path.relative(top, real)) };
}
