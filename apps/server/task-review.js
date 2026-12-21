// SPDX-License-Identifier: AGPL-3.0-only
// Second-model review of a board task: when its agent ends a turn with changes, another engine (or model) reads the
// diff against the base branch and returns a verdict with line-anchored findings. "Changes requested" goes back to the
// authoring agent for a bounded number of rounds; "approve" unlocks the merge (or merges when the project allows it).
import crypto from "node:crypto";
import { SessionStore } from "./session-store.js";

// "main": required for a task whose branch goes to the default branch, off otherwise. The default.
export const REVIEW_MODES = ["off", "suggest", "required", "main"];
export const DEFAULT_REVIEW_MODE = "main";
const DEFAULT_BRANCHES = ["main", "master"];
export const REVIEW_STATES = ["running", "approved", "changes", "exhausted", "failed", "unavailable"];
export const SEVERITIES = ["blocker", "major", "minor", "nit"];
export const DEFAULT_MAX_ROUNDS = 3;
const MAX_ROUNDS_LIMIT = 5;
const MAX_FINDINGS = 40;
const MAX_PATCH_CHARS = 120_000;
const ENGINES = ["claude", "codex", "antigravity"];
const MODEL = /^[a-zA-Z0-9._:/-]{1,100}$/;

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const engineOf = (value) => String(value || "").split(":")[0];

/** Project setting `taskReview`, cleaned. Every review spends another engine's quota: only work bound for the default branch by default. */
export function reviewSettings(input) {
  const value = input && typeof input === "object" ? input : {};
  const rounds = Number(value.maxRounds);
  const engine = ENGINES.includes(value.engine) ? value.engine : null;
  return {
    mode: REVIEW_MODES.includes(value.mode) ? value.mode : DEFAULT_REVIEW_MODE,
    maxRounds: Number.isInteger(rounds) && rounds >= 1 && rounds <= MAX_ROUNDS_LIMIT ? rounds : DEFAULT_MAX_ROUNDS,
    autoMerge: value.autoMerge === true,
    engine,
    model: engine && MODEL.test(String(value.model || "")) ? String(value.model) : null,
  };
}

/** A task branch targets the default branch when its base is main/master, or when it is worked on main/master itself. */
export function targetsDefaultBranch({ base = null, branch = null } = {}) {
  const name = String(base || branch || "").replace(/^origin\//, "");
  return DEFAULT_BRANCHES.includes(name);
}

/** Mode applied to one change: "main" resolves to required or off from where the branch goes. */
export function effectiveReviewMode(mode, diff) {
  if (mode !== "main") return mode;
  return diff?.targetsDefault ? "required" : "off";
}

/**
 * Reviewer for a task: never the author's own engine and model.
 * available: engines with confirmed quota other than the author's, best first ("claude:<account>" names a Claude account).
 * preferred: the project's choice; honoured when it differs from the author and is available (or is the author's engine with another model).
 */
export function pickReviewer({ author = {}, available = [], preferred = {} } = {}) {
  const authorEngine = engineOf(author.engine);
  const usable = available.filter((id) => ENGINES.includes(engineOf(id)) && engineOf(id) !== authorEngine);
  if (preferred.engine) {
    if (preferred.engine === authorEngine) {
      if (preferred.model && preferred.model !== author.model) return { engine: authorEngine, model: preferred.model };
    } else {
      const match = usable.find((id) => engineOf(id) === preferred.engine);
      if (match) return { engine: match, model: preferred.model || null };
    }
  }
  return usable.length ? { engine: usable[0], model: null } : null;
}

function cleanFinding(raw) {
  if (!raw || typeof raw !== "object") return null;
  const message = text(raw.message || raw.comment || raw.body || raw.issue, 600);
  if (!message) return null;
  const file = text(raw.file || raw.path, 300).replace(/^[ab]\//, "") || null;
  const line = Number.parseInt(raw.line ?? raw.startLine ?? raw.start_line, 10);
  const end = Number.parseInt(raw.endLine ?? raw.end_line, 10);
  const severity = String(raw.severity || "").toLowerCase();
  return {
    file: file && !file.split("/").includes("..") ? file : null,
    line: file && line > 0 ? line : null,
    endLine: file && line > 0 && end > line ? end : null,
    severity: SEVERITIES.includes(severity) ? severity : severity === "critical" || severity === "high" ? "blocker" : severity === "medium" ? "major" : severity === "low" ? "minor" : "minor",
    message,
  };
}

function normalizeVerdict(raw) {
  const value = String(raw ?? "").toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (["approve", "approved", "pass", "lgtm", "ok"].includes(value)) return "approve";
  if (["changes", "changes_requested", "request_changes", "needs_changes", "reject", "rejected"].includes(value)) return "changes";
  return null;
}

// The reviewer answers with one JSON object, possibly fenced or surrounded by prose: the last parsable object wins.
function jsonObjects(reply) {
  const found = [];
  const source = String(reply || "");
  for (let start = source.indexOf("{"); start !== -1; start = source.indexOf("{", start + 1)) {
    let depth = 0, inString = false, escaped = false;
    for (let index = start; index < source.length; index += 1) {
      const char = source[index];
      if (inString) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === "\"") inString = false; continue; }
      if (char === "\"") inString = true;
      else if (char === "{") depth += 1;
      else if (char === "}" && --depth === 0) {
        try { found.push(JSON.parse(source.slice(start, index + 1))); start = index; } catch { /* not JSON: keep scanning */ }
        break;
      }
    }
  }
  return found;
}

/** { verdict: "approve" | "changes" | null, summary, findings } from the reviewer's reply. */
export function parseVerdict(reply) {
  const parsed = jsonObjects(reply).reverse().find((item) => item && normalizeVerdict(item.verdict));
  if (!parsed) return { verdict: null, summary: "", findings: [] };
  const findings = (Array.isArray(parsed.findings) ? parsed.findings : []).map(cleanFinding).filter(Boolean).slice(0, MAX_FINDINGS);
  return { verdict: normalizeVerdict(parsed.verdict), summary: text(parsed.summary, 400), findings };
}

export function countFindings(findings = []) {
  const counts = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
  for (const finding of findings) counts[finding.severity] = (counts[finding.severity] || 0) + 1;
  return counts;
}

/** What the task carries (todo.aiReview): enough for a card badge; findings stay in the review store. */
export function compactReview(record) {
  if (!record) return null;
  return {
    state: record.state,
    mode: record.mode,
    round: record.round,
    maxRounds: record.maxRounds,
    reviewer: record.reviewer ? { engine: engineOf(record.reviewer.engine), model: record.reviewer.model || null } : null,
    head: record.head || null,
    counts: countFindings(record.findings),
    summary: record.summary || "",
    mergeBlocked: record.mode === "required" && record.state !== "approved",
    at: record.at,
  };
}

export function reviewPrompt({ task, branch, base, files = [], patch = "", round = 1, maxRounds = DEFAULT_MAX_ROUNDS, previous = [] }) {
  const clipped = patch.length > MAX_PATCH_CHARS ? `${patch.slice(0, MAX_PATCH_CHARS)}\n[diff truncated]` : patch;
  const earlier = previous.length ? `\nFindings from the previous round (check they are fixed):\n${previous.map((item) => `- ${item.file ? `${item.file}${item.line ? `:${item.line}` : ""} ` : ""}${item.message}`).join("\n")}\n` : "";
  return [
    "You are the second reviewer of a change written by another AI agent. Review the diff below before it is merged.",
    "Check the change against the task brief below: does it do what was asked, completely and without breaking anything else? Ignore style.",
    "Look for correctness bugs, security problems, data loss, broken behaviour and missing tests for risky logic.",
    "Approve unless you found at least one blocker or major issue.",
    `Task brief: ${text(task, 500) || "(no title)"}`,
    `Branch ${branch || "(current)"} against ${base || "the base branch"} · review round ${round} of ${maxRounds} · ${files.length} file(s) changed.`,
    earlier,
    "Reply with one JSON object and nothing else:",
    "{\"verdict\":\"approve\"|\"changes\",\"summary\":\"one plain sentence a non-developer understands\",\"findings\":[{\"file\":\"path/in/repo\",\"line\":12,\"endLine\":14,\"severity\":\"blocker\"|\"major\"|\"minor\"|\"nit\",\"message\":\"what is wrong and how to fix it\"}]}",
    "Use line numbers of the new version of the file (the + side of the diff).",
    "",
    "```diff",
    clipped,
    "```",
  ].join("\n");
}

/** The message sent back to the authoring agent when the reviewer asks for changes. */
export function feedbackMessage(record, task) {
  const lines = record.findings.filter((item) => item.severity !== "nit").map((item) => `- [${item.severity}] ${item.file ? `${item.file}${item.line ? `:${item.line}` : ""}: ` : ""}${item.message}`);
  return [
    `Noyau second review (round ${record.round} of ${record.maxRounds}, by ${engineOf(record.reviewer?.engine)}${record.reviewer?.model ? ` ${record.reviewer.model}` : ""}) asks for changes on the task "${text(task, 200)}".`,
    record.summary ? `Summary: ${record.summary}` : null,
    ...lines,
    "Fix these points on the same branch, commit, then end your turn: the review runs again automatically.",
  ].filter(Boolean).join("\n");
}

const ACTOR = { author: "Noyau", kind: "agent" };

/**
 * Review engine. Dependencies are injected so the same code runs against the server or a test double:
 * - settings(projectId): raw `taskReview` of the project
 * - diff({ todo, session }): { base, branch, head, files: [{ path }], patch } of the task branch against its base, or null
 * - engines({ todo, session }): engines with confirmed quota other than the author's, best first
 * - run({ engine, model, prompt, session, todo }): the reviewer's raw reply
 * - sendToAuthor({ sessionId, message }): delivers the findings to the authoring agent
 * - merge({ todo }): merges the task's PR (only called with autoMerge and a PR)
 */
export class TaskReviewService {
  constructor({ file = null, store = null, settings = () => null, diff = async () => null, engines = async () => [], run, sendToAuthor = async () => {}, merge = async () => {}, now = () => Date.now(), log = () => {} }) {
    this.store = store || new SessionStore(file);
    Object.assign(this, { settingsOf: settings, diff, engines, run, sendToAuthor, merge, now, log });
    this.running = new Map();
  }

  load() { return this.store.load(); }
  get(todoId) { return this.store.get(todoId) || null; }
  settings(projectId) { return reviewSettings(projectId ? this.settingsOf(projectId) : null); }

  async save(service, todo, record) {
    await this.store.set(todo.id, record);
    await service.update(todo.id, { aiReview: compactReview(record) }).catch((error) => this.log(`Task review ${todo.id}: ${error.message}`));
    return record;
  }

  /** A task moved to review at the end of its agent's turn. One review at a time per task; resolves with the record. */
  onTaskReady({ service, todo, session, force = false }) {
    if (this.running.has(todo.id)) return this.running.get(todo.id);
    const work = this.review({ service, todo, session, force }).finally(() => this.running.delete(todo.id));
    this.running.set(todo.id, work);
    return work;
  }

  // force: the founder asked for a new review; an exhausted chain starts again at round 1.
  async review({ service, todo, session, force = false }) {
    const settings = this.settings(todo.projectId);
    if (settings.mode === "off" || !session) return null;
    const stored = this.get(todo.id);
    const previous = force && stored ? { ...stored, fingerprint: null, ...(stored.state === "exhausted" ? { state: "restart", round: 1 } : {}) } : stored;
    const diff = await this.diff({ todo, session });
    if (!diff?.files?.length) return null;
    const mode = effectiveReviewMode(settings.mode, diff);
    if (mode === "off") return null;
    // The same change is never reviewed twice; a new change after "changes" opens the next round.
    const fingerprint = crypto.createHash("sha256").update(`${diff.head || ""}\0${diff.patch || ""}`).digest("hex").slice(0, 16);
    if (previous && previous.fingerprint === fingerprint && ["approved", "changes", "exhausted"].includes(previous.state)) return previous;
    if (previous?.state === "exhausted") return previous;
    const round = previous?.state === "changes" ? previous.round + 1 : previous?.state === "approved" ? 1 : Math.max(1, previous?.round || 1);
    const base = { todoId: todo.id, projectId: todo.projectId || null, sessionId: session.id || todo.sessionId || null, mode, maxRounds: settings.maxRounds, round, fingerprint, head: diff.head || null, branch: diff.branch || null, base: diff.base || null, author: { engine: session.assistant || null, model: session.model || null }, findings: [], summary: "" };
    const reviewer = pickReviewer({ author: base.author, available: await this.engines({ todo, session }).catch(() => []), preferred: settings });
    if (!reviewer) return this.save(service, todo, { ...base, state: "unavailable", reviewer: null, summary: "No other AI engine with available quota to review this change.", at: new Date(this.now()).toISOString() });
    await this.save(service, todo, { ...base, state: "running", reviewer, at: new Date(this.now()).toISOString() });
    let parsed;
    try {
      const reply = await this.run({ engine: reviewer.engine, model: reviewer.model, session, todo, prompt: reviewPrompt({ task: todo.text, branch: diff.branch, base: diff.base, files: diff.files, patch: diff.patch || "", round, maxRounds: settings.maxRounds, previous: previous?.state === "changes" ? previous.findings : [] }) });
      parsed = parseVerdict(reply);
    } catch (error) {
      this.log(`Task review ${todo.id}: ${error.message}`);
      return this.save(service, todo, { ...base, state: "failed", reviewer, summary: text(error.message, 300), at: new Date(this.now()).toISOString() });
    }
    if (!parsed.verdict) return this.save(service, todo, { ...base, state: "failed", reviewer, summary: "The reviewer did not return a readable verdict.", at: new Date(this.now()).toISOString() });
    const record = { ...base, reviewer, summary: parsed.summary, findings: parsed.findings, at: new Date(this.now()).toISOString() };
    if (parsed.verdict === "approve") {
      record.state = "approved";
      await this.save(service, todo, record);
      await service.addComment(todo.id, { text: `Second review (${engineOf(reviewer.engine)}): approved.${parsed.summary ? ` ${parsed.summary}` : ""}`, ...ACTOR });
      if (settings.autoMerge && todo.pr?.number && ["OPEN", "DRAFT"].includes(todo.pr.state || "OPEN")) {
        await this.merge({ todo }).then(
          () => service.addComment(todo.id, { text: `PR #${todo.pr.number} merged after the second review.`, ...ACTOR }),
          (error) => service.addComment(todo.id, { text: `Automatic merge of PR #${todo.pr.number} failed: ${text(error.message, 200)}`, ...ACTOR }),
        );
      }
      return record;
    }
    // Changes requested: back to the author while rounds remain, otherwise the founder decides.
    const last = round >= settings.maxRounds;
    record.state = last ? "exhausted" : "changes";
    await this.save(service, todo, record);
    if (last) {
      await service.addComment(todo.id, { text: `Second review still asks for changes after ${round} round${round === 1 ? "" : "s"}: your decision is needed.`, ...ACTOR });
    } else if (record.sessionId) {
      await this.sendToAuthor({ sessionId: record.sessionId, message: feedbackMessage(record, todo.text) }).catch((error) => this.log(`Task review ${todo.id} feedback: ${error.message}`));
      await service.addComment(todo.id, { text: `Second review asks for changes (round ${round} of ${settings.maxRounds}): sent back to the agent.`, ...ACTOR });
    }
    return record;
  }

  /** Refusal message when the project requires an approved review before merging this task, null when merging is allowed. */
  mergeRefusal(todos = []) {
    for (const todo of todos) {
      if (!["required", "main"].includes(this.settings(todo.projectId).mode)) continue;
      const record = this.get(todo.id);
      if (record?.state !== "approved") return `The second AI review has not approved "${text(todo.text, 80)}" yet: merging is locked for this project.`;
    }
    return null;
  }
}
