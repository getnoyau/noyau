// SPDX-License-Identifier: AGPL-3.0-only
// Threads driven from outside (CLI `noyau thread`, MCP, automations): one thread = one Noyau agent.
// Everything goes through AgentCommunicationService, so through the same profile rules as the interface.
import { httpError as fail } from "./http-error.js";

const BUSY = new Set(["working"]);
const DEFAULT_POLL_MS = 1_500;
// An agent that has still neither worked nor replied after this delay did not take the message in.
const START_GRACE_MS = 90_000;
const MAX_WAIT_MS = 300_000;
const MAX_REPLY = 20_000;

const lastOf = (messages, role) => messages.filter((message) => message.role === role).at(-1) || null;
const countOf = (messages, role) => messages.filter((message) => message.role === role).length;

// Text from an outside client: its origin is shown, and no slash command or skill is triggered at the start.
export function labelOutsideMessage(text, callerName) {
  const body = String(text).replace(/^\s*[/$@]/, (match) => `​${match.trim()}`);
  return `[Message from “${callerName}” received by Noyau]:\n${body}`;
}

export class ThreadService {
  constructor({ agents, store, tmux, agentStatus, resolveProject = null, now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), pollMs = DEFAULT_POLL_MS, startGraceMs = START_GRACE_MS }) {
    Object.assign(this, { agents, store, tmux, agentStatus, resolveProject, now, sleep, pollMs, startGraceMs });
  }

  summary(agent) {
    const stored = this.store?.get(agent.sessionId) || {};
    return {
      id: agent.id,
      sessionId: agent.sessionId,
      name: agent.name,
      assistant: agent.assistant,
      model: stored.model || null,
      project: agent.projectName ? { id: agent.projectId, name: agent.projectName } : null,
      cwd: agent.cwd || null,
      status: agent.status || null,
      statusLabel: agent.statusLabel || null,
      supervised: !(stored.yolo ?? stored.runningYolo ?? true),
      activityAt: agent.activityAt || null,
      workedAt: agent.workedAt || null,
    };
  }

  async list(profileId, { project = null } = {}) {
    const agents = await this.agents.list({ profileId });
    const needle = project ? String(project).toLowerCase() : null;
    return agents
      .filter((agent) => !needle || agent.projectId === project || agent.projectName?.toLowerCase() === needle)
      .map((agent) => this.summary(agent));
  }

  async resolve(profileId, id) {
    return this.agents.resolve(id, { profileId });
  }

  // Tokens that are not "full" only drive threads that ask for permission before acting.
  assertDrivable(agent, { full }) {
    if (full) return;
    const stored = this.store?.get(agent.sessionId) || {};
    if (stored.yolo ?? stored.runningYolo ?? true) throw fail("This thread acts without asking for permission. A full-access token is required.", 403);
  }

  async state(sessionId) {
    const session = (await this.tmux.list()).find((item) => item.id === sessionId);
    if (!session) return { state: "stopped", label: "Stopped" };
    const visible = await this.tmux.captureVisible(sessionId).catch(() => "");
    try {
      return this.agentStatus.status(sessionId, visible, session, this.store?.get(sessionId) || {});
    } catch {
      return { state: "available", label: "Disponible" };
    }
  }

  async messages(profileId, id) {
    const context = await this.agents.context(id, { profileId });
    return { agent: context.agent, messages: context.messages || [] };
  }

  async show(profileId, id, { limit = 15 } = {}) {
    const agent = await this.resolve(profileId, id);
    const [{ messages }, status] = await Promise.all([this.messages(profileId, agent.sessionId), this.state(agent.sessionId)]);
    const last = lastOf(messages, "assistant");
    return {
      thread: { ...this.summary(agent), status: status.state, statusLabel: status.label },
      lastReply: last ? last.text.slice(0, MAX_REPLY) : null,
      turns: countOf(messages, "assistant"),
      messages: messages.slice(-Math.max(1, Math.min(50, limit))).map((message) => ({ role: message.role, text: message.text.slice(0, 4000) })),
    };
  }

  async start(profileId, { prompt, project = null, cwd = null, name = null, assistant = null, model = null, worktree = false, yolo = null, callerName = null, full = false, screenControl = false, outsideInput = null } = {}) {
    const text = String(prompt || "").trim();
    if (!text) throw fail("Instructions are required to start a thread.");
    // Only the projects the profile can see: agent creation itself accepts any project.
    const projectId = project && this.resolveProject ? this.resolveProject(profileId, project) : project;
    if (project && !projectId) throw fail(`Project “${project}” not found.`, 404);
    const created = await this.agents.create({
      name, assistant: assistant || "claude", model, projectId, cwd: full ? cwd : null, prompt: text,
      // Limited token: the thread will ask for permission before each action, whatever the default.
      yolo: full ? (typeof yolo === "boolean" ? yolo : null) : false,
      worktree: Boolean(worktree), callerName: callerName || null, profileId,
      ...(full && screenControl === true ? { screenControl: true } : {}),
      ...(outsideInput ? { outsideInput } : {}),
      description: `Started by ${callerName || "a script"}: ${text.slice(0, 100)}`,
    });
    const agent = created.agent;
    return { thread: { id: agent.id, sessionId: agent.sessionId, name: agent.name, assistant: agent.assistant, model: agent.model, project: agent.projectName ? { id: agent.projectId, name: agent.projectName } : null, cwd: agent.cwd, supervised: !agent.yolo, worktree: agent.worktree || null, branch: agent.branch || null }, after: 0 };
  }

  async send(profileId, id, { message, callerName = null, outside = false, full = false, byPerson = false } = {}) {
    const text = String(message || "").trim();
    if (!text) throw fail("Message required.");
    const agent = await this.agents.resolveForMessage(id, { profileId });
    // resolve() only checks visibility: a read share watches the thread, it never types into it.
    const access = this.agents.access;
    if (profileId && access && !access.sessionWritable(profileId, agent.sessionId)) throw fail(`“${agent.name}” is shared with you as read-only. You cannot send it messages.`, 403);
    this.assertDrivable(agent, { full });
    const { messages } = await this.messages(profileId, agent.sessionId);
    const after = countOf(messages, "assistant");
    const body = outside ? labelOutsideMessage(text, callerName || "external client") : text;
    let isAnswered = false;
    const delivery = this.tmux.submit(agent.sessionId, body, { byPerson, durable: true, awaitArrival: true, isAnswered: () => isAnswered, sender: { profileId } });
    delivery.catch((error) => { if (isAnswered) console.warn(`[threads] message to ${agent.id} not delivered: ${error.message}`); });
    let timer;
    const outcome = await Promise.race([delivery.then((sent) => (sent?.arrived === false ? "held" : "sent")), new Promise((resolve) => { timer = setTimeout(() => resolve("held"), 5_000); })]).finally(() => clearTimeout(timer));
    isAnswered = true;
    if (outcome === "held") await this.tmux.outbox?.saved();
    return { thread: { id: agent.id, sessionId: agent.sessionId, name: agent.name }, held: outcome === "held", after };
  }

  async stop(profileId, id, { full = false } = {}) {
    const agent = await this.resolve(profileId, id);
    this.assertDrivable(agent, { full });
    return this.agents.stop(agent.sessionId, { profileId });
  }

  // Waits for the end of the current turn. `after` = number of replies already there before sending.
  async wait(profileId, id, { after = null, timeoutMs = 60_000 } = {}) {
    const agent = await this.resolve(profileId, id);
    const started = this.now();
    const deadline = started + Math.max(1_000, Math.min(MAX_WAIT_MS, Number(timeoutMs) || 60_000));
    const baseline = Number.isInteger(after) && after >= 0 ? after : null;
    let seenWorking = false;
    for (;;) {
      const status = await this.state(agent.sessionId);
      if (status.state === "stopped") return this.outcome(agent, "stopped", null);
      if (BUSY.has(status.state)) seenWorking = true;
      else {
        const { messages } = await this.messages(profileId, agent.sessionId).catch(() => ({ messages: [] }));
        const fresh = baseline === null || countOf(messages, "assistant") > baseline;
        if (seenWorking || fresh || this.now() - started >= this.startGraceMs) {
          const kind = status.state === "waiting" ? "waiting" : status.state === "limited" ? "limited" : fresh || seenWorking ? "done" : "idle";
          const reply = fresh || seenWorking ? lastOf(messages, "assistant") : null;
          return this.outcome(agent, kind, reply, status);
        }
      }
      if (this.now() >= deadline) return this.outcome(agent, "timeout", null, status);
      await this.sleep(this.pollMs);
    }
  }

  outcome(agent, status, reply, state = null) {
    return {
      thread: { id: agent.id, sessionId: agent.sessionId, name: agent.name },
      status,
      statusLabel: state?.label || null,
      reply: reply ? reply.text.slice(0, MAX_REPLY) : null,
    };
  }
}
