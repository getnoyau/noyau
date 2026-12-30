// SPDX-License-Identifier: AGPL-3.0-only
import { hasConversation } from "../agent-archive-service.js";
import { clearConversationCache, readAgentConversation, storedHistory } from "../agent-conversation.js";
import { paneAgentState } from "../agent-status.js";
import { freshStartPrompt, replaceContext, withoutThread } from "../fresh-start.js";
import { TMUX_GONE, logEvent, swallow } from "../observability.js";
import { projectExecFile } from "../project-exec.js";
import { claudeFiles, antigravityFiles, codexFiles } from "../agent-history-files.js";
import { purgeProviderHistories, truncateHistory } from "../provider-history-purge.js";
import { cutBefore, rewindPrompt } from "../rewind.js";

const GIT_TIMEOUT_MS = 5000;
// After Escape, how many times and how often the pane is read until the turn has stopped.
const STOP_TURN_ATTEMPTS = 8;
const FRESH_STOP_POLL_MS = 500;
const CLEAR_STOP_POLL_MS = 300;
const MAX_REWIND_CHARS = 60_000;
const DONE_TODO_STATUSES = new Set(["done", "archived"]);

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

async function gitOutput(cwd, args) {
  try {
    const { stdout } = await projectExecFile("git", ["-C", cwd, ...args], { timeout: GIT_TIMEOUT_MS });
    return stdout;
  } catch {
    return "";
  }
}

const withoutConversation = (metadata) => ({ ...withoutThread(metadata), conversationHistory: null });

// Contexts emptied, threads cut, history purged: every reset of an agent's conversation goes through here.
export class SessionReset {
  constructor({ agentArchiveService, agentMap, agentMemory, conversationResponses, handover, historyFolders, interruptSession, store, subagentReader, tmux, todosView, usage }) {
    this.agentArchiveService = agentArchiveService;
    this.agentMap = agentMap;
    this.agentMemory = agentMemory;
    this.conversationResponses = conversationResponses;
    this.handover = handover;
    // historyFolders(entry): the folders this agent's own conversations may be in (agent-history-files.js).
    this.historyFolders = historyFolders;
    this.interruptSession = interruptSession;
    this.store = store;
    this.subagentReader = subagentReader;
    this.tmux = tmux;
    this.todosView = todosView;
    this.usage = usage;
  }

  async paneState(id) {
    return paneAgentState(await this.tmux.capture(id).catch(() => ""));
  }

  // Stops the running turn first, so its last messages reach the transcript before the process is replaced.
  async stopRunningTurn(id, pollMs) {
    await this.interruptSession(id).catch(swallow("session.interrupt"));
    for (let attempt = 0; attempt < STOP_TURN_ATTEMPTS; attempt += 1) {
      if (await this.paneState(id) !== "working") return;
      await wait(pollMs);
    }
  }

  // Empties the engine files holding the conversation: Claude transcript, Codex thread, Antigravity logs.
  async truncateTranscripts(metadata, { cwd, panePid }) {
    const { usage } = this;
    const transcriptPath = metadata.transcriptPath || await usage.discoverClaudeTranscript(cwd, metadata.agentSessionId, metadata.claudeAccountId, metadata.profileId);
    const threadId = metadata.threadId || (panePid ? await usage.discoverCodexThread(panePid, metadata) : null);
    const conversationId = metadata.conversationId || (panePid ? await usage.discoverAntigravityConversation(panePid, cwd) : null);
    await this.emptyHistoryFiles({ ...metadata, cwd: metadata.cwd || cwd, transcriptPath, threadId, conversationId });
  }

  async emptyHistoryFiles(entry) {
    const folders = this.historyFolders(entry);
    const files = [...claudeFiles(entry), ...await codexFiles(entry, folders), ...antigravityFiles(entry, folders)];
    for (const file of files) await truncateHistory(file, folders.roots);
  }

  // Same agent, empty context: requests, last answer and displayed history all survive.
  // Shared by the button and the automatic restart: same prompt, same loading, same banner.
  async startFresh(id, { profile, auto = false }) {
    const { store, tmux } = this;
    const current = store.get(id);
    if (!current) throw new Error("Noyau session not found.");
    if (current.assistant === "shell") throw new Error("A terminal has no context to refresh.");
    const wasWorking = await this.paneState(id) === "working" || current.agentState === "working";
    const subagents = await this.subagentReader.list(current.transcriptPath).catch(() => []);
    if (wasWorking) await this.stopRunningTurn(id, FRESH_STOP_POLL_MS);
    const { messages } = await readAgentConversation(current, { handover: this.handover, agentMap: this.agentMap, working: false });
    const [gitStatus, gitLog, todoView] = await Promise.all([
      gitOutput(current.cwd, ["status", "--short"]),
      gitOutput(current.cwd, ["log", "--oneline", "-5"]),
      current.projectId ? this.todosView(profile).catch(() => null) : null,
    ]);
    const todos = (todoView?.todos || []).filter((todo) => todo.projectId === current.projectId && !DONE_TODO_STATUSES.has(todo.status));
    const buildPrompt = () => freshStartPrompt({ messages, name: current.name, transcriptPath: current.transcriptPath || null, wasWorking, gitStatus, gitLog, todos, subagents });
    const { delivered } = await replaceContext({ id, tmux, store, messages, paneState: paneAgentState, auto, buildPrompt });
    delivered.catch((error) => logEvent("warn", "agent_fresh_restart_failed", { sessionId: id, message: error.message }));
  }

  // "Edit from here": fresh context, displayed history cut before the request, rewritten text sent.
  // Returns { status, body } for the route.
  async rewind(id, { text: rawText, at, original }) {
    const { store, tmux } = this;
    const current = store.get(id);
    if (!current) throw new Error("Noyau session not found.");
    if (current.assistant === "shell") throw new Error("A terminal has no conversation to resume.");
    const text = String(rawText || "").trim();
    if (!text || text.length > MAX_REWIND_CHARS) return { status: 400, body: { error: "Demande vide ou trop longue." } };
    if (await this.paneState(id) === "working" || current.agentState === "working") await this.stopRunningTurn(id, FRESH_STOP_POLL_MS);
    const readHistory = readAgentConversation(current, { handover: this.handover, agentMap: this.agentMap, working: false });
    const { messages = [] } = await readHistory.catch(async () => ({ messages: await storedHistory(current) }));
    const cut = cutBefore(messages, { at, text: original });
    if (!cut) return { status: 409, body: { error: "This message is no longer in the agent's history." } };
    const gitStatus = current.cwd ? await gitOutput(current.cwd, ["status", "--short"]) : "";
    const now = Date.now();
    const history = [...cut.before, { direction: "in", kind: "founder", text, at: new Date(now).toISOString() }];
    const marker = { kind: "rewind", manual: true, dropped: cut.dropped, at: new Date(now - 1).toISOString() };
    const buildPrompt = () => rewindPrompt({ before: cut.before, original: cut.original.text, text, name: current.name, transcriptPath: current.transcriptPath || null, gitStatus });
    const { delivered } = await replaceContext({ id, tmux, store, messages: history, paneState: paneAgentState, marker, buildPrompt });
    delivered.catch((error) => logEvent("warn", "agent_rollback_failed", { sessionId: id, message: error.message }));
    return { status: 200, body: { ok: true, dropped: cut.dropped } };
  }

  // Returns { restartError }: the conversation is gone either way, but an agent left stopped must be reported.
  async clearConversation(id) {
    const { store, tmux } = this;
    const current = store.get(id);
    if (!current) throw new Error("Noyau session not found.");
    if (current.assistant === "shell") throw new Error("A terminal has no conversation to clear.");
    const session = (await tmux.list()).find((item) => item.id === id);
    if (await this.paneState(id) === "working" || current.agentState === "working") await this.stopRunningTurn(id, CLEAR_STOP_POLL_MS);
    if (current.cwd) await this.agentMemory.clearContext(id, current).catch(swallow("session.clearContext"));
    await this.truncateTranscripts(current, { cwd: current.cwd, panePid: session?.panePid });
    const updated = withoutConversation(store.get(id) || current);
    delete updated.contextEvents;
    delete updated.contextTransition;
    updated.agentState = "available";
    updated.agentStateUpdatedAt = new Date().toISOString();
    await store.set(id, updated);
    clearConversationCache();
    for (const key of this.conversationResponses.keys()) {
      if (key.includes(`|${id}|`)) this.conversationResponses.delete(key);
    }
    const restart = { id, assistant: current.assistant, model: current.model, cwd: current.cwd, threadId: null, yolo: Boolean(current.yolo), resume: false };
    let restartError = null;
    await tmux.restartAgent(restart).catch((error) => {
      swallow("agent.clear.restart", { ignoreMatch: TMUX_GONE })(error);
      // Already stopped before the request: there was nothing to restart.
      if (session) restartError = new Error(`The conversation was cleared, but the agent could not restart: ${error.message}`);
    });
    await tmux.clearHistory(id).catch(() => {});
    return { restartError };
  }

  async clearLiveSession(session) {
    const { store, tmux } = this;
    const metadata = store.get(session.id) || {};
    if (metadata.cwd) await this.agentMemory.clearContext(session.id, metadata);
    await this.truncateTranscripts(metadata, { cwd: session.cwd, panePid: session.panePid });
    const updated = withoutConversation(metadata);
    updated.agentState = "available";
    updated.agentStateUpdatedAt = new Date().toISOString();
    await store.set(session.id, updated);
    const restart = { id: session.id, assistant: session.assistant, cwd: session.cwd, threadId: null, yolo: Boolean(metadata.yolo), resume: false };
    await tmux.restartAgent(restart).catch(swallow("agent.clear.restart", { ignoreMatch: TMUX_GONE }));
    await tmux.clearHistory(session.id);
  }

  // Archives of this profile lose their context and transcripts; the others are kept as they are.
  async purgeArchives(profileId) {
    const remaining = [];
    let purged = 0;
    for (const item of await this.agentArchiveService.read()) {
      if (item.profileId !== profileId) {
        remaining.push(item);
        continue;
      }
      if (item.cwd) await this.agentMemory.clearContext(item.id, item);
      purged += 1;
      await this.emptyHistoryFiles({ ...item.settings, ...item, isolated: item.isolated || Boolean(item.settings?.isolationRequired), conversationId: null });
    }
    if (purged > 0) await this.agentArchiveService.write(remaining);
    return purged;
  }

  // Only the profile's own agents: a shared agent always belongs to its owner.
  async clearProfileHistory(profileId, { ownsSession, purgeMachineHistory }) {
    const sessions = (await this.tmux.list()).filter((session) => ownsSession(session.id));
    await this.agentMemory.clearProfileContext(profileId);
    for (const session of sessions) await this.clearLiveSession(session);
    const purgedArchives = await this.purgeArchives(profileId);
    // Engine history folders are shared by the whole machine: they are emptied only when there is a single account.
    const purgedProviderFiles = purgeMachineHistory() ? await purgeProviderHistories() : 0;
    return { clearedSessions: sessions.length, purgedArchives, purgedProviderFiles };
  }

  // Keeps the conversation thread before closing, or a restore would start from scratch.
  // The only way an agent is closed with its conversation kept: no archive, no closing.
  // needsConversation: null, and nothing closed, when no conversation could be found to keep.
  async archive(id, { needsConversation = false, ...details } = {}) {
    const current = this.store.get(id);
    if (!current) throw new Error("Noyau session not found.");
    if (current.core) throw new Error("Noyau base agent: cannot be archived.");
    await this.agentMemory.capture(id, current).catch(swallow("archive.memory"));
    const entry = { ...current, ...await this.conversationIds(id, current) };
    if (needsConversation && !hasConversation({ ...entry, settings: entry, hasHistory: (await storedHistory(entry)).length > 0 })) return null;
    const archived = await this.agentArchiveService.archive(id, entry, details);
    await this.tmux.kill(id);
    return archived;
  }

  // Codex and Antigravity do not say which conversation they opened: it is looked up while they still run.
  async conversationIds(id, current) {
    const key = { codex: "threadId", antigravity: "conversationId" }[current.assistant];
    if (!key || current[key]) return {};
    const live = (await this.tmux.list()).find((item) => item.id === id);
    if (!live?.panePid) return {};
    const found = await (key === "threadId" ? this.usage.discoverCodexThread(live.panePid, current) : this.usage.discoverAntigravityConversation(live.panePid, live.cwd)).catch(() => null);
    return found ? { [key]: found } : {};
  }
}
