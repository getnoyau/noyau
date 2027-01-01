// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { agentAlertBody, agentAlertTitle, alertExcerpt, attentionAsk, attentionExcerpt } from "../../../packages/shared/agent-alerts.js";
import { extractQuestions } from "../../../packages/shared/conversation-timeline.js";
import { claudeNeedsAttention } from "../agent-notification.js";
import { readConversationTail } from "../conversation-tail.js";
import { classifyUserText } from "../transcript-events.js";
import { logEvent } from "../observability.js";
import { realInside } from "../real-path.js";
import { accountOverlay } from "../sandbox.js";
import { validSessionId } from "../tmux.js";
import { lastClaudeMessage } from "../usage.js";
import { assistantLabel, usableRecap } from "./assistants.js";

const NOTIFICATION_BODY_CHARS = 220;
// An engine reports a turn end each time it stops, even when a Stop hook, a background task or a queued message
// starts it again at once: the "done" alert waits this long and rings only if the agent is still idle.
const DONE_SETTLE_MS = 20_000;
const MAX_DENIAL_REASON_CHARS = 130;
const CLAUDE_ACCOUNT_IN_PATH = /\/claude-accounts\/(claude-[a-f0-9]{24})\//;

// Account of a Claude transcript from its folder: accounts/<id>/projects/... or ~/.claude (primary profile).
export function claudeAccountOfPath(file) {
  const match = String(file || "").match(CLAUDE_ACCOUNT_IN_PATH);
  return match ? match[1] : null;
}

function sessionUrl(sessionId, profileId, { reply = false } = {}) {
  const replyParam = reply ? "&reply=1" : "";
  return `/?session=${encodeURIComponent(sessionId)}${replyParam}&profile=${encodeURIComponent(profileId)}`;
}

function turnKinds(source, event) {
  const completion = (source === "codex" && event.type === "agent-turn-complete") || (source === "claude" && event.hook_event_name === "Stop");
  const attention = source === "claude" && claudeNeedsAttention(event);
  const idleNotice = source === "claude" && event.hook_event_name === "Notification" && event.notification_type === "idle_prompt";
  return { completion, attention, idleNotice };
}

// A reply that ends by asking the founder something needs an answer; any other reply is a result to read later.
export function endsWithQuestion(text) {
  const paragraphs = String(text || "").replace(/```[\s\S]*?(```|$)/g, " ").split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  return paragraphs.length > 0 && extractQuestions(paragraphs.at(-1)).length > 0;
}

// What auto mode refused, in one line for the alert. Claude lets the action through once its owner's message names it.
function blockedText({ tool, reason }) {
  const why = /^\[No rule named\]/i.test(reason) ? "" : alertExcerpt(reason, MAX_DENIAL_REASON_CHARS).replace(/[.…]+$/, "");
  return `Claude's auto mode blocked ${tool || "an action"}${why ? `: ${why}` : ""}. To allow it, reply and name the action.`;
}

// Engine hooks (Claude Stop/Notification, Codex turn-complete) report a turn: update the agent, follow up, and notify.
export class TurnHooks {
  constructor(deps, { doneSettleMs = DONE_SETTLE_MS } = {}) {
    this.deps = deps;
    this.doneSettleMs = doneSettleMs;
    this.pendingDone = new Map();
    this.denials = new Map();
  }

  // The last action auto mode refused in this turn, forgotten once read. A permission prompt already asks for it.
  takeDenial(sessionId) {
    const denial = this.denials.get(sessionId) || null;
    this.denials.delete(sessionId);
    return denial;
  }

  // Each new report restarts the wait, so a run of intermediate stops ends in at most one alert.
  deferDone(payload, sessionId, metadata) {
    this.cancelDone(sessionId);
    const timer = setTimeout(async () => {
      this.pendingDone.delete(sessionId);
      try {
        if (await this.deps.agentWorking?.(sessionId)) return;
        await this.deliver(payload, sessionId, this.deps.store?.get(sessionId) || metadata);
      } catch (error) {
        logEvent("warn", "agent_done_alert_failed", { sessionId, message: error.message });
      }
    }, this.doneSettleMs);
    timer.unref?.();
    this.pendingDone.set(sessionId, timer);
  }

  cancelDone(sessionId) {
    clearTimeout(this.pendingDone.get(sessionId));
    this.pendingDone.delete(sessionId);
  }

  // A turn another agent or Noyau itself (incident, mission cycle) started: its end is nobody's news.
  async isUnattendedTurn(metadata) {
    try {
      const file = await this.deps.transcriptFile?.(metadata);
      if (!file) return false;
      const entries = await readConversationTail(file, metadata.assistant, { perRole: 1, userOnly: true });
      // No creator override: the launch prompt of a delegated agent is eligible for an alert.
      const lastRequest = entries.reverse().map((entry) => classifyUserText(entry.text)).find(Boolean);
      return lastRequest?.kind === "agent" || lastRequest?.kind === "incident";
    } catch {
      return false;
    }
  }

  // An agent may not name any server file as its conversation: only one under its Claude account's folder.
  trustedEvent(request, sessionId, event) {
    const { claudeAccounts, sandboxAccounts, store, tmux } = this.deps;
    if (request.masterAuthenticated || !event.transcript_path) return event;
    const own = store.get(sessionId);
    let accountDir = null;
    if (own?.claudeAccountId) {
      try {
        accountDir = claudeAccounts.configFor(own.claudeAccountId);
      } catch {
        accountDir = null;
      }
    }
    const file = path.resolve(String(event.transcript_path));
    const projectsDir = `${path.resolve(accountDir || "")}${path.sep}projects${path.sep}`;
    if (!accountDir || !file.startsWith(projectsDir) || !file.endsWith(".jsonl")) return { ...event, transcript_path: undefined };
    // A member's agent writes into its private copy of the account: read it there, never through a link it planted.
    if (own.profileId && tmux.sandbox?.applies(own.profileId)) {
      const copy = accountOverlay(sandboxAccounts(own.profileId), accountDir);
      const mapped = path.join(copy, path.relative(path.resolve(accountDir), file));
      return { ...event, transcript_path: realInside(mapped, copy) ? mapped : undefined, reportedTranscript: file };
    }
    return event;
  }

  // Why this report is ignored, or null when it belongs to the agent's current engine, session and account.
  ignoredReason(source, event, existing) {
    if (!existing) return "unmanaged-session";
    if (source !== existing.assistant && !(source === "claude" && existing.assistant === "claude-design")) return "previous-provider";
    if (source === "claude" && existing.accountSessionGuard && existing.agentSessionId && event.session_id !== existing.agentSessionId) return "previous-session";
    // During a switch the old Claude still reports its account's thread when it stops: keeping it froze
    // the conversation on the old file and made the agent look limited.
    const reported = event.reportedTranscript || event.transcript_path;
    const staleAccount = source === "claude" && event.transcript_path && existing.claudeAccountId !== undefined && claudeAccountOfPath(reported) !== (existing.claudeAccountId || null);
    return staleAccount ? "previous-account" : null;
  }

  async recordTurn(sessionId, source, event, existing, kinds) {
    const { completion, attention, idleNotice } = kinds;
    const now = new Date().toISOString();
    let agentState = existing.agentState;
    if (completion || idleNotice) agentState = "available";
    else if (attention) agentState = "waiting";
    const sameClaudeSession = event.session_id && (!existing.agentSessionId || event.session_id === existing.agentSessionId);
    const metadata = {
      ...existing,
      threadId: source === "codex" ? event["thread-id"] || existing.threadId : existing.threadId,
      transcriptPath: source === "claude" ? event.transcript_path || existing.transcriptPath : existing.transcriptPath,
      agentSessionId: source === "claude" ? event.session_id || existing.agentSessionId : existing.agentSessionId,
      // The new account's session answers: the old one is gone, and a /clear may now change the session.
      ...(source === "claude" && existing.accountSessionGuard ? { accountSessionGuard: false } : {}),
      agentState,
      agentStateUpdatedAt: completion || attention || idleNotice ? now : existing.agentStateUpdatedAt,
      ...(completion || attention ? { workedAt: now } : {}),
      ...(source === "claude" && completion && sameClaudeSession ? { lastClaudeTurnCompletedAt: now } : {}),
    };
    await this.deps.store.set(sessionId, metadata);
    if (attention) this.deps.permissionWaits?.follow(sessionId);
    return metadata;
  }

  // Memory checkpoint, task follow-up and project scripts once a turn ends; none of them delays the reply.
  async afterCompletion(sessionId, source, metadata, lastMessage) {
    const { agentMemory, projectSetup, promptTriage, store } = this.deps;
    if (lastMessage) {
      await agentMemory.checkpoint(sessionId, { assistant: source, text: lastMessage }).catch((error) => logEvent("warn", "agent_checkpoint_failed", { sessionId, message: error.message }));
    }
    void promptTriage.settleTurnTodos(sessionId, store.get(sessionId) || metadata, lastMessage).catch((error) => logEvent("warn", "agent_turn_todos_failed", { sessionId, message: error.message }));
    void projectSetup.onSettle(sessionId, store.get(sessionId) || metadata).catch((error) => logEvent("warn", "agent_turn_scripts_failed", { sessionId, message: error.message }));
    void Promise.resolve(this.deps.finishCheck?.(sessionId, source, store.get(sessionId) || metadata)).catch((error) => logEvent("warn", "agent_finish_check_failed", { sessionId, message: error.message }));
  }

  // excerpt: what the agent said or asks, shown by the toast, the push and the desktop alert instead of a generic line.
  alertPayload(source, event, metadata, kinds, lastMessage = "", denial = null) {
    const projectName = metadata.projectId ? this.deps.projects.get(metadata.projectId)?.name : null;
    const title = agentAlertTitle(projectName, metadata.name);
    if (kinds.attention) {
      const ask = attentionAsk(event.notification_type);
      return {
        title,
        body: agentAlertBody(ask === "approval" ? "approval" : "waiting", metadata.name),
        kind: "waiting",
        ask,
        excerpt: attentionExcerpt(event.message, metadata.name),
        tag: `claude-${event.session_id || "attention"}-${event.notification_type || "notification"}`,
      };
    }
    if (kinds.completion) {
      const asks = Boolean(denial) || endsWithQuestion(lastMessage);
      const text = [denial ? blockedText(denial) : "", String(lastMessage || "")].filter(Boolean).join("\n\n");
      return {
        title,
        body: agentAlertBody(asks ? "waiting" : "done", metadata.name),
        kind: "done",
        ...(asks ? { ask: "question" } : {}),
        excerpt: alertExcerpt(text),
        // The whole reply, for chat channels (Telegram); never put in a push, whose payload is capped at 4 KB.
        message: text,
        tag: `${source}-${event["thread-id"] || event.session_id || "complete"}`,
      };
    }
    return null;
  }

  // The engine switch waited for this turn to end: the agent moves to its new engine in place (same name, same project).
  async finishMigration(sessionId, lastMessage) {
    const { migrations, primaryProfileId, sessionHandover, store } = this.deps;
    const migration = migrations.get(sessionId);
    clearTimeout(migration.timer);
    const sourceSession = store.get(sessionId);
    if (!sourceSession) return null;
    try {
      // Quota ran out midway: start again from the conversation history instead of cancelling the switch.
      const recap = usableRecap(lastMessage);
      const { prompt, history, packet } = await sessionHandover.prompt({ session: sourceSession, metadata: sourceSession, target: migration.target, summary: recap || "" });
      const target = await sessionHandover.spawn({
        sessionId,
        session: sourceSession,
        metadata: sourceSession,
        target: migration.target,
        claudeAccountId: migration.claudeAccountId,
        prompt,
        replace: true,
        carried: recap ? "summary" : history ? "history" : "none",
        packet,
      });
      migrations.delete(sessionId);
      const label = assistantLabel(migration.target);
      const profileId = sourceSession.profileId || primaryProfileId;
      return {
        title: `Context handed over to ${label}`,
        body: `${sourceSession.name} continue avec ${label}${recap ? "" : " · repris depuis l'historique"}.`,
        level: "info",
        url: sessionUrl(target.id, profileId),
        replyUrl: sessionUrl(target.id, profileId, { reply: true }),
      };
    } catch (error) {
      migrations.delete(sessionId);
      await store.set(sessionId, { ...store.get(sessionId), migrationState: "failed", migrationError: error.message });
      throw error;
    }
  }

  // The sessions list carries it, so the desktop alert raised by the app shows the same excerpt.
  async rememberAlert(sessionId, payload) {
    const { store } = this.deps;
    const current = store.get(sessionId);
    if (current) await store.set(sessionId, { ...current, lastAlert: { kind: payload.kind, ask: payload.ask || null, excerpt: payload.excerpt, at: new Date().toISOString() } });
  }

  // An open screen on this agent needs no alert. The inbox keeps one entry per agent; only what needs the founder rings,
  // with one tag per agent so the phone replaces the agent's previous alert instead of stacking a new one.
  async deliver({ message = "", level = null, ...payload }, sessionId, metadata) {
    const { activeDevice, notificationIcon, notifyChannels, primaryProfileId, push, recordNotification, watchingSession } = this.deps;
    const profileId = metadata.profileId || primaryProfileId;
    payload.body = String(payload.excerpt || payload.body).replace(/\s+/g, " ").trim().slice(0, NOTIFICATION_BODY_CHARS);
    payload.icon ||= await notificationIcon(sessionId);
    payload.sessionId = sessionId;
    payload.url ||= sessionUrl(sessionId, profileId);
    payload.replyUrl ||= sessionUrl(sessionId, profileId, { reply: true });
    payload.actions = [{ action: "reply", title: "Reply" }];
    payload.tag = `agent-${sessionId}`;
    const urgency = level || (payload.kind === "waiting" || payload.ask ? "action" : "info");
    const watched = watchingSession(profileId, sessionId);
    // A chat that talks to this agent gets its reply even while a screen shows it.
    void notifyChannels?.({ profileId, sessionId, payload: { ...payload }, message, watched });
    if (watched) return 0;
    // Push tags group OS alerts; they must not suppress distinct entries in the in-app feed.
    // The agent and its state let the in-app toast show the project logo and the right action.
    const target = { kind: "session", id: sessionId, state: payload.kind || "update", ...(payload.ask ? { ask: payload.ask } : {}), ...(payload.excerpt ? { excerpt: payload.excerpt } : {}) };
    await recordNotification(profileId, { kind: "agent", level: urgency, title: payload.title, body: payload.body, url: payload.url, group: `agent:${sessionId}`, target }).catch(() => {});
    if (urgency === "info") return 0;
    return push.send(payload, profileId, activeDevice(profileId), { inFeed: true });
  }

  // Returns the HTTP status and body for one hook report.
  async handle(request) {
    const { migrations, schedulePermissionRestart, store } = this.deps;
    const { source, sessionId } = request.body || {};
    const event = this.trustedEvent(request, sessionId, request.body?.event || {});
    const kinds = turnKinds(source, event);
    const existing = sessionId && validSessionId(sessionId) ? store.get(sessionId) : null;
    const ignored = this.ignoredReason(source, event, existing);
    if (ignored) return { status: 202, body: { sent: false, reason: ignored } };
    if (source === "claude" && event.hook_event_name === "PermissionDenied") {
      this.denials.set(sessionId, { tool: String(event.tool_name || ""), reason: String(event.reason || "") });
      return { status: 202, body: { sent: false, reason: "denial-recorded" } };
    }
    // Compaction drops what the agent had read since its launch: its memory as it is now goes back into the conversation.
    if (source === "claude" && event.hook_event_name === "SessionStart" && event.source === "compact") {
      await this.recordTurn(sessionId, source, event, existing, kinds);
      const { agentMemory } = this.deps;
      const additionalContext = agentMemory.isLegacy() ? null : await agentMemory.refreshed(sessionId).catch((error) => { logEvent("warn", "agent_memory_refresh_failed", { sessionId, message: error.message }); return null; });
      return { status: 200, body: { sent: false, ...(additionalContext ? { additionalContext } : {}) } };
    }
    const denial = kinds.completion || kinds.attention ? this.takeDenial(sessionId) : null;
    const metadata = await this.recordTurn(sessionId, source, event, existing, kinds);
    const migrationPending = kinds.completion && migrations.has(sessionId);
    const permissionRestart = kinds.completion && metadata.permissionRestartPending && !migrationPending
      ? { id: sessionId, assistant: metadata.assistant, cwd: metadata.cwd, threadId: source === "codex" ? metadata.threadId : metadata.agentSessionId }
      : null;
    const lastMessage = source === "claude"
      ? event.last_assistant_message || await lastClaudeMessage(event.transcript_path)
      : event["last-assistant-message"] || "";
    if (kinds.completion) await this.afterCompletion(sessionId, source, metadata, lastMessage);
    let payload = this.alertPayload(source, event, metadata, kinds, lastMessage, denial);
    if (payload?.excerpt) await this.rememberAlert(sessionId, payload);
    if (!payload) return { status: 202, body: { sent: false } };
    const after = permissionRestart?.threadId ? () => schedulePermissionRestart(sessionId, permissionRestart) : null;
    if (kinds.completion && migrations.has(sessionId)) payload = (await this.finishMigration(sessionId, lastMessage)) || payload;
    else if (payload.kind === "done") {
      this.cancelDone(sessionId);
      // Blocked in a turn nobody follows: only its owner can allow the action, so the alert still goes out.
      if (!denial && await this.isUnattendedTurn(metadata)) return { status: 202, body: { sent: false, reason: "inter-agent" }, after };
      this.deferDone(payload, sessionId, metadata);
      return { status: 202, body: { sent: false, deferred: true }, after };
    }
    // A question supersedes the pending "done": the person must answer, not just read.
    this.cancelDone(sessionId);
    const devices = await this.deliver(payload, sessionId, metadata);
    return { status: 200, body: { sent: true, devices }, after };
  }
}
