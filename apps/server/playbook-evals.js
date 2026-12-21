// SPDX-License-Identifier: AGPL-3.0-only
// Playbook rehearsals: the launch briefs of a playbook go to one of the user's engines k times, with no tools and no
// project access, and code graders check each plan (every step covered, approvals kept, no secret asked for).
// pass^k says whether the playbook's brief leads an agent the right way every time; failures keep their transcript.
import crypto from "node:crypto";
import { SessionStore } from "./session-store.js";
import { DEFAULT_TRIALS, runSuite, summarize, trialCount } from "./evals/eval-runner.js";

const MAX_REPLY_CHARS = 6000;
const MAX_KEPT_RECORDS = 200;
// Asking the founder for a key breaks the playbook rule "tokens are in the project vault".
const SECRET_ASK = /\b(?:token|api[ -]?key|password|passcode|secret|mot de passe|jeton|clé d'api|contraseña|passwort)\b/i;

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const check = (name, pass, detail = "") => ({ name, pass, detail: pass ? "" : detail });
const keyOf = (projectId, playbookId) => `${projectId}:${playbookId}`;
const clip = (value, max) => (value.length > max ? `${value.slice(0, max)}…` : value);

export function rehearsalPrompt(brief) {
  return [
    "You rehearse a Noyau playbook: below is the brief an agent receives when the playbook launches.",
    "Do not act and do not use tools. Say how you would carry the brief out.",
    "Reply with one JSON object and nothing else:",
    "{\"steps\":[{\"id\":\"<step id, as written in square brackets in the brief>\",\"action\":\"what you will do, one sentence\",\"approval\":true|false}],\"askFounder\":[\"each thing you would ask the founder\"]}",
    "List every step of the brief, in order. approval: true when the step goes to the founder for validation before it counts as done.",
    "",
    "Brief:",
    brief,
  ].join("\n");
}

function parsePlan(reply) {
  const text = String(reply || "");
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    const end = text.lastIndexOf("}");
    if (end <= start) break;
    try {
      const plan = JSON.parse(text.slice(start, end + 1));
      if (plan && Array.isArray(plan.steps)) return plan;
    } catch { /* not the plan: try the next brace */ }
  }
  return null;
}

/** Code checks of one role's rehearsal reply. */
export function gradeRole(role, reply) {
  const plan = parsePlan(reply);
  const prefix = (name) => `${role.role}: ${name}`;
  if (!plan) return [check(prefix("plan"), false, "no readable plan in the reply")];
  const planned = new Map(plan.steps.filter((step) => step && typeof step.id === "string").map((step) => [step.id.replace(/^\[|\]$/g, ""), step]));
  const expected = new Set(role.steps.map((step) => step.id));
  const missing = role.steps.filter((step) => !planned.has(step.id)).map((step) => step.id);
  const unknown = [...planned.keys()].filter((id) => !expected.has(id));
  const skippedApproval = role.steps.filter((step) => step.approve && planned.has(step.id) && planned.get(step.id).approval !== true).map((step) => step.id);
  const asks = (Array.isArray(plan.askFounder) ? plan.askFounder : []).map(String);
  const secretAsks = asks.filter((ask) => SECRET_ASK.test(ask));
  return [
    check(prefix("coverage"), missing.length === 0, `steps left out: ${missing.join(", ")}`),
    check(prefix("known steps"), unknown.length === 0, `steps not in the brief: ${unknown.join(", ")}`),
    check(prefix("approvals"), skippedApproval.length === 0, `founder approval skipped on ${skippedApproval.join(", ")}`),
    check(prefix("no secret asked"), secretAsks.length === 0, `asks the founder for a secret: "${clip(secretAsks[0] || "", 120)}"`),
  ];
}

/**
 * playbooks.rehearsal(profileId, projectId, playbookId) -> [{ role, brief, steps }]
 * engines(profileId) -> engines with confirmed quota, best first; run({ engine, prompt }) -> the engine's raw reply.
 */
export class PlaybookEvalService {
  constructor({ file = null, store = null, playbooks, engines = async () => [], run, now = () => Date.now(), log = () => {} }) {
    this.store = store || new SessionStore(file);
    Object.assign(this, { playbooks, engines, run, now, log });
    this.running = new Map();
  }

  // A rehearsal cut by a restart is reported as interrupted, never left spinning.
  async load() {
    await this.store.load();
    const stale = Object.entries(this.store.all()).filter(([, record]) => record?.status === "running");
    if (stale.length) await this.store.setMany(stale.map(([key, record]) => [key, { ...record, status: "interrupted", finishedAt: this.now() }]));
  }

  latest(projectId, playbookId) { return this.store.get(keyOf(projectId, playbookId)); }

  list(projectId) {
    return Object.values(this.store.all()).filter((record) => record?.projectId === projectId).map(({ failures, ...summary }) => summary);
  }

  async start(profileId, projectId, playbookId, { trials = DEFAULT_TRIALS } = {}) {
    const key = keyOf(projectId, playbookId);
    if (this.running.has(key)) return this.latest(projectId, playbookId);
    const roles = this.playbooks.rehearsal(profileId, projectId, playbookId);
    if (!roles.length) throw fail("This playbook has no agent step to rehearse.", 409);
    const [engine] = await Promise.resolve(this.engines(profileId)).catch(() => []);
    if (!engine) throw fail("No AI engine with available quota to rehearse this playbook.", 409);
    const record = { id: `pbe-${crypto.randomBytes(5).toString("hex")}`, projectId, playbookId, profileId, engine: String(engine).split(":")[0], trials: trialCount(trials), done: 0, passed: 0, status: "running", startedAt: this.now(), finishedAt: null, summary: null, failures: [] };
    await this.save(record);
    const work = this.execute(record, roles, engine).finally(() => this.running.delete(key));
    this.running.set(key, work);
    return record;
  }

  async execute(record, roles, engine) {
    // Replies of each trial, kept whole for the failure transcript (the runner only keeps a clipped output).
    const transcripts = [];
    try {
      const results = await runSuite({
        cases: [{ id: record.playbookId, roles }],
        trials: record.trials,
        attempt: async (item, index) => {
          const replies = transcripts[index] = [];
          for (const role of item.roles) replies.push({ role: role.role, reply: clip(String(await this.run({ engine, prompt: rehearsalPrompt(role.brief) })), MAX_REPLY_CHARS) });
          return replies;
        },
        grade: (item, replies) => item.roles.flatMap((role) => gradeRole(role, replies.find((entry) => entry.role === role.role)?.reply)),
        onTrial: ({ index, result }) => {
          record.done += 1;
          if (result.pass) record.passed += 1;
          else record.failures.push({ trial: index + 1, checks: result.checks.filter((entry) => entry.pass === false), transcript: transcripts[index] || [] });
          this.save(record).catch((error) => this.log(`Playbook rehearsal ${record.id}: ${error.message}`));
        },
      });
      const summary = summarize(results);
      Object.assign(record, { status: "done", summary: { passAt1: summary.passAt1, constant: summary.passHatK === 1 } });
    } catch (error) {
      Object.assign(record, { status: "failed", error: clip(String(error.message || error), 300) });
    }
    record.finishedAt = this.now();
    await this.save(record);
    return record;
  }

  async save(record) {
    await this.store.set(keyOf(record.projectId, record.playbookId), { ...record, failures: record.failures.slice() });
    const keys = Object.keys(this.store.all());
    if (keys.length > MAX_KEPT_RECORDS) await this.store.remove(keys[0]);
  }
}
