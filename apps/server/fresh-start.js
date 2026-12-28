// SPDX-License-Identifier: AGPL-3.0-only
import { RESUME_MARKER } from "./resume-marker.js";
import { fitText } from "./memory/context-blocks.js";
import { permissionModeOf } from "../../packages/shared/permission-modes.js";
// Whole blocks with both ends kept, and a mark saying how much is missing: a list or a table is never cut in the middle.
const clip = (text, max) => fitText(String(text || "").trim(), max, { note: (omitted) => `[… ${omitted} more characters]` });

const HEADER = `${RESUME_MARKER} The founder restarted you with a fresh context. Resume your own work.`;

export function freshStartPrompt({ messages = [], name = "this agent", maxRequests = 20, transcriptPath = null, previousHistory = false, todos = [], gitStatus = "", gitLog = "", wasWorking = false, subagents = [] }) {
  const requests = messages.filter((message) => message.direction === "in" && message.kind !== "agent" && message.kind !== "incident" && !message.pending);
  const fromAgents = messages.filter((message) => message.direction === "in" && message.kind === "agent").slice(-5);
  const lastFinalIndex = messages.findLastIndex((message) => message.direction === "out" && message.final !== false);
  const since = messages.slice(lastFinalIndex + 1);
  const unanswered = since.filter((message) => message.direction === "in");
  const notes = since.filter((message) => message.direction === "out");
  const interrupted = subagents.filter((item) => item.running);
  const inProgress = wasWorking || unanswered.length > 0 || notes.length > 0 || interrupted.length > 0;
  const lines = [HEADER, `You are still ${name}. Your agent memory is available; preserve the work already done.`];
  lines.push(inProgress
    ? "Work was in progress when your context was cleared. Check the repository, tasks and files first. Do not repeat completed work. Resume immediately and finish without waiting for more instructions."
    : "No work appeared to be in progress. Check the current state and finish any outstanding requests below. Otherwise, summarize your status in one sentence and wait.");
  if (unanswered.length) lines.push("", "First priority — unanswered requests:", ...unanswered.map((message) => `- ${message.kind === "incident" ? "Incident reported by Noyau: " : message.kind === "agent" || message.kind === "notice" ? `${message.from || "Agent"}: ` : ""}${clip(message.text, 2000)}`));
  // Background subagents live inside the replaced process: they die with it and nothing else remembers their brief.
  if (interrupted.length) lines.push("", "The restart stopped these subagents before they finished. Check their work, then restart them or finish it yourself:", ...interrupted.map((item) => [
    `- ${item.description || item.id}${item.worktreePath ? ` (worktree: ${item.worktreePath})` : ""}`,
    `  Full instructions: ${clip(item.prompt, 8000)}`,
    ...(item.lastText ? [`  Last update: ${clip(item.lastText, 800)}`] : []),
  ].join("\n")));
  if (notes.length) lines.push("", "Your latest progress updates:", ...notes.slice(-8).map((message) => `- ${clip(message.text, 600)}`));
  if (todos.length) lines.push("", "Open project tasks:", ...todos.slice(0, 25).map((todo) => `- ${todo.ref ? `${todo.ref} ` : ""}${clip(todo.text, 200)}`));
  if (String(gitStatus).trim()) lines.push("", "Uncommitted changes at restart:", clip(gitStatus, 2500));
  if (String(gitLog).trim()) lines.push("", "Recent commits:", clip(gitLog, 600));
  if (requests.length) lines.push("", "Founder requests, oldest first:", ...requests.slice(-maxRequests).map((message, index) => `${index + 1}. ${clip(message.text, 1200)}`));
  if (fromAgents.length) lines.push("", "Recent messages from other agents:", ...fromAgents.map((message) => `- ${message.from || "Agent"}: ${clip(message.text, 500)}`));
  const answers = messages.filter((message) => message.direction === "out" && message.final !== false);
  if (answers.length) lines.push("", "Your last final reply:", clip(answers.at(-1).text, 3000));
  if (transcriptPath) lines.push("", `Previous transcript: read excerpts if a detail is missing. This JSONL file is very long; never read it in full: ${transcriptPath}`);
  return lines.join("\n");
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// An agent's entry without the fields that point at its engine conversation. The account guard goes with them:
// it accepts reports from the session named here alone, so without a name it would refuse every one.
export function withoutThread(entry) {
  const { threadId, agentSessionId, transcriptPath, conversationId, accountSessionGuard, ...kept } = entry;
  return kept;
}

// Same agent, empty context: shared by /fresh and mission cycles, each provides its own message.
// The displayed history is kept apart (conversationHistory) and is never sent back to the model here.
// `marker` replaces the "fresh" separator (rollback: dated at the cut point).
export async function replaceContext({ id, tmux, store, messages, paneState, buildPrompt, auto = false, wait = pause, marker = null }) {
  const current = store.get(id);
  await tmux.restartAgent({ id, assistant: current.assistant, model: current.model, cwd: current.cwd, threadId: null, yolo: Boolean(current.yolo), resume: false });
  const kept = withoutThread(store.get(id) || current);
  await store.set(id, { ...kept, conversationHistory: messages, runningYolo: Boolean(current.yolo), runningPermissionMode: permissionModeOf(current), contextTransition: { kind: "fresh", ...(auto ? { auto: true } : {}), startedAt: new Date().toISOString() }, agentState: "working", agentStateUpdatedAt: new Date().toISOString() });
  // Resolved once the message is posted: the HTTP caller answers before, the new process takes a few seconds to start.
  return { delivered: (async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await wait(1000);
      if (attempt >= 3 && paneState(await tmux.capture(id).catch(() => "")) === "available") break;
    }
    await tmux.submit(id, buildPrompt());
    const latest = store.get(id) || {};
    await store.set(id, { ...latest, contextTransition: null, contextEvents: [...(latest.contextEvents || []), marker || { kind: "fresh", ...(auto ? { auto: true } : {}), at: new Date().toISOString() }].slice(-30) });
  })().catch(async (error) => {
    await store.set(id, { ...store.get(id), contextTransition: null });
    throw error;
  }) };
}

// Puts back the conversation a review had set aside, at the agent's usual engine and model. Written before the restart:
// if that fails, the pending flag makes the next tick relaunch the agent on the thread saved here.
export async function restoreContext({ id, tmux, store, parked }) {
  const kept = withoutThread(store.get(id));
  const { history, thread, ...fields } = parked;
  await store.set(id, { ...kept, ...fields, conversationHistory: history, contextTransition: null, autonomy: { ...kept.autonomy, parked: null }, restrictionRestartPending: true });
  await tmux.restartAgent({ id, assistant: parked.assistant, model: parked.model, cwd: kept.cwd, threadId: thread, yolo: Boolean(kept.yolo), resume: Boolean(thread) });
  await store.set(id, { ...store.get(id), restrictionRestartPending: false });
}
