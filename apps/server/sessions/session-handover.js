// SPDX-License-Identifier: AGPL-3.0-only
import { antigravityFamily } from "../../../packages/shared/antigravity-family.js";
import crypto from "node:crypto";
import { readAgentConversation, storedHistory } from "../agent-conversation.js";
import { permissionModeOf } from "../../../packages/shared/permission-modes.js";
import { assistantLabel } from "./assistants.js";
import { currentGoal, handoverGoalLine } from "../agent-goal.js";
import { agentIdentity } from "../agent-identity.js";
import { logEvent } from "../observability.js";

const MAX_CONTEXT_EVENTS = 30;
// Rough size of what the new agent was handed: about four characters per token.
const CHARS_PER_TOKEN = 4;
// Messages of each side kept in the displayed history: all that the conversation view can show.
const HISTORY_DEPTH = 200;

// What the thread's switch card shows: both models, what was carried and its size.
export function switchDetails({ metadata = {}, created = {}, model = null, prompt = "", carried = null, packet = null, claudeAccountId }) {
  const details = {};
  if (metadata.model) details.fromModel = metadata.model;
  const toModel = model || created?.model || null;
  if (toModel) details.toModel = toModel;
  if (carried) details.carried = carried;
  if (carried !== "none" && prompt) details.contextTokens = Math.round(String(prompt).length / CHARS_PER_TOKEN);
  if (packet) details.packet = { id: packet.id, included: packet.included.length, omitted: packet.omitted.length, shortened: packet.shortened.length };
  if (claudeAccountId !== undefined) {
    details.fromAccount = metadata.claudeAccountId || null;
    details.toAccount = claudeAccountId || null;
  }
  return details;
}

// Moving an agent to another engine or account: the new session starts from the old one's transcript.
export class SessionHandover {
  constructor({ store, tmux, handover, agentMap, agentMemory, usage, providerState, primaryProfileId, codexHome = () => null, context = null, journal = null }) {
    // context: HandoverContext. journal: SwitchJournal. Without them a switch works as before, from the transcript alone.
    this.context = context;
    this.journal = journal;
    this.codexHome = codexHome;
    this.store = store;
    this.tmux = tmux;
    this.handover = handover;
    this.agentMap = agentMap;
    this.agentMemory = agentMemory;
    this.usage = usage;
    this.providerState = providerState;
    this.primaryProfileId = primaryProfileId;
  }

  // Lowest remaining quota of the session's engine, or null when it cannot be told.
  async sourceQuotaRemaining(session, metadata) {
    if (session.assistant === "claude" && metadata.claudeAccountId) return null;
    if (session.assistant === "codex") {
      const info = await this.usage.get({ ...session, ...metadata }, await this.tmux.capture(session.id));
      return Number.isFinite(info?.rateRemainingPercent) ? info.rateRemainingPercent : null;
    }
    const provider = this.providerState.get(session.assistant === "claude-design" ? "claude" : session.assistant);
    const windows = session.assistant === "antigravity"
      ? (antigravityFamily(provider, metadata.model ?? session.model)?.windows || []).map((window) => window.remainingPercent)
      : [provider?.fiveHour?.remainingPercent, provider?.sevenDay?.remainingPercent];
    const values = windows.filter((value) => Number.isFinite(value));
    return values.length ? Math.min(...values) : null;
  }

  // summary: recap written by the source agent, when it was asked for one. isRemote: the receiver cannot read this server's memory.
  async prompt({ session, metadata, target, summary = "", isRemote = false }) {
    // The goal set with /goal survives the change of engine: the next agent is told to keep pursuing it.
    const goalLine = handoverGoalLine(await this.goal(metadata));
    const agentName = metadata?.name || session?.name || "";
    const stableId = session?.id ? agentIdentity(session.id, metadata || {}, this.store).agentId : metadata?.agentId || "";
    const identityLine = agentName
      ? `\n\nYour Noyau identity did not change: you ARE "${agentName}"${stableId ? ` (stable ID: ${stableId})` : ""}. You were switched from ${assistantLabel(session.assistant)} to ${assistantLabel(target)} — do NOT message "${agentName}" or this ID via noyau-agent, that is you.`
      : "";
    if (this.context && !this.agentMemory.isLegacy()) {
      try {
        const packet = await this.context.build({ session, metadata, source: assistantLabel(session.assistant), target: assistantLabel(target), goal: goalLine, identity: identityLine, summary, isRemote });
        if (packet) return { prompt: packet.prompt, history: true, packet };
      } catch (error) { logEvent("warn", "agent_handover_packet_failed", { sessionId: session.id, message: error.message }); }
    }
    if (summary) return { prompt: `You are taking over from another agent. Use this summary as context, verify the state of the repository before making changes, and wait for the user's next request.\n\nHANDOVER SUMMARY:\n${summary}`, history: false };
    const transcript = await this.handover.prompt({
      assistant: session.assistant,
      target,
      threadId: metadata.threadId,
      agentSessionId: metadata.agentSessionId,
      claudeAccountId: metadata.claudeAccountId,
      codexAccountId: metadata.codexAccountId,
      profileId: metadata.profileId,
      conversationId: metadata.conversationId,
      cwd: session.cwd,
      strict: true,
    });
    if (transcript) return { prompt: `${transcript}${goalLine}${identityLine}`, history: true };
    return {
      prompt: `You are taking over from a ${assistantLabel(session.assistant)} agent in ${session.cwd}. No readable history was found. Inspect the repository, git log, and changed files to understand the current state, then wait for the user's next request.${goalLine}${identityLine}`,
      history: false,
    };
  }

  /** What another engine would receive if the agent moved now; nothing is written. */
  async preview({ session: id, metadata, onPart }) {
    if (!this.context) return "";
    const label = assistantLabel(metadata.assistant);
    const goal = handoverGoalLine(await this.goal(metadata));
    const packet = await this.context.build({ session: { id, assistant: metadata.assistant, cwd: metadata.cwd }, metadata, source: label, target: "the next engine", goal, isPreview: true, onPart });
    return packet?.prompt || "";
  }

  goal(metadata) {
    return currentGoal(metadata, { codexHome: metadata?.assistant === "codex" ? this.codexHome(metadata.codexAccountId || null) : null });
  }

  // Switches engine from the local transcript, without asking the source agent for a recap.
  async switchFromTranscript({ session, metadata, target, claudeAccountId = undefined, model = null, effort = null }) {
    const { prompt, history, packet } = await this.prompt({ session, metadata, target });
    const created = await this.spawn({ sessionId: session.id, session, metadata, target, prompt, replace: true, claudeAccountId, model, effort, carried: history ? "history" : "none", packet });
    return { history, created };
  }

  // replace: the new session takes the old one's id and displayed history; otherwise both stay, linked.
  // carried: what the new agent receives ("history", "summary" or "none"); null when the caller does not know.
  async spawn({ sessionId, session, metadata, target, prompt, replace = false, claudeAccountId = undefined, model = null, effort = null, preSpawn = null, carried = null, packet = null }) {
    const conversationHistory = replace ? await this.capturedHistory(sessionId, metadata) : [];
    const undo = replace && this.journal ? await this.journal.begin(sessionId, { metadata, history: await storedHistory(metadata), target }) : null;
    if (undo) await this.journal.planned(undo, { conversationHistory, contextTransition: null, contextEvents: [...(metadata.contextEvents || []), { kind: "switch", from: session.assistant, to: target, at: undo.at }].slice(-MAX_CONTEXT_EVENTS) });
    const goal = await this.goal(metadata);
    const switchesAccount = claudeAccountId !== undefined;
    const launch = {
      name: replace ? metadata.name || session.name : `${metadata.name || session.name} · ${assistantLabel(target)}`,
      assistant: target,
      ...(model ? { model } : {}),
      ...(effort ? { engineEffort: { engine: target, level: effort } } : model ? { engineEffort: null } : {}),
      ...(switchesAccount ? { claudeAccountId, model: model || (session.assistant === target ? metadata.model || null : null), newClaudeSessionId: crypto.randomUUID() } : {}),
      cwd: session.cwd,
      replaceId: replace ? sessionId : null,
      migratedFrom: replace ? metadata.migratedFrom : sessionId,
      description: metadata.description,
      yolo: Boolean(metadata.yolo),
      permissionMode: permissionModeOf(metadata),
      projectLogo: Boolean(metadata.projectLogo),
      projectId: metadata.projectId || null,
      profileId: metadata.profileId || this.primaryProfileId,
      shared: Boolean(metadata.shared),
      favorite: Boolean(metadata.favorite),
      prompt,
      preSpawn,
    };
    let created;
    try { created = await this.tmux.create(launch); }
    catch (error) {
      if (undo) await this.journal.failed(undo, error).catch((failure) => logEvent("error", "agent_switch_rollback_failed", { sessionId, message: failure.message }));
      throw error;
    }
    const switchedAt = new Date().toISOString();
    const update = { ...this.store.get(created.id), contextTransition: null, switchedFrom: session.assistant, switchedAt, goal: goal ? { objective: goal.objective, at: goal.at } : null };
    if (replace) {
      update.conversationHistory = conversationHistory;
      const event = { kind: "switch", from: session.assistant, to: target, at: switchedAt, ...switchDetails({ metadata, created: this.store.get(created.id), model, prompt, carried, packet, claudeAccountId: switchesAccount ? claudeAccountId : undefined }) };
      update.contextEvents = [...(metadata.contextEvents || []), event].slice(-MAX_CONTEXT_EVENTS);
    }
    if (switchesAccount) {
      update.accountHandoverSource = { accountId: metadata.claudeAccountId || null, agentSessionId: metadata.agentSessionId || null, transcriptPath: metadata.transcriptPath || null };
    }
    await this.store.set(created.id, update);
    if (undo) {
      await this.journal.committed(undo);
      void this.journal.watch(undo, switchedAt);
    }
    // A Stop pressed on the old agent while the new one was starting counts for the new one.
    const paused = replace ? null : this.store.get(sessionId)?.screenPaused;
    if (paused) await this.store.setHeld?.(created.id, "screenPaused", paused);
    if (!replace) await this.store.set(sessionId, { ...this.store.get(sessionId), migrationState: "complete", migrationTarget: target, migratedTo: created.id });
    return { ...this.store.get(created.id), id: created.id, managed: true };
  }

  async capturedHistory(sessionId, metadata) {
    await this.agentMemory.capture(sessionId, metadata);
    const conversation = await readAgentConversation(metadata, { handover: this.handover, agentMap: this.agentMap, depth: HISTORY_DEPTH })
      .catch(async () => ({ messages: await storedHistory(metadata) }));
    return conversation.messages;
  }
}
