// SPDX-License-Identifier: AGPL-3.0-only
// Checkpoints for playbook runs: proofs, a watchdog that resumes at the first step whose check fails, steps the founder did by
// hand, failures that end in one precise question, and a single notice when a run stops moving. Mixed into PlaybookService.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { publicPageStatus } from "./git-url-guard.js";
import { depths, isOver, plan } from "../../packages/shared/playbook-plan.js";
import { parseCommentProfileUrl } from "./comments/account-candidates.js";

const list = (value) => (Array.isArray(value) ? value : []);
const MIN = 60_000;
export const TIMINGS = { idleMs: 5 * MIN, stuckMs: 20 * MIN, reopenGapMs: 3 * MIN, tickMs: MIN };
export const FAILURES_BEFORE_QUESTION = 2;
const finished = (state) => ["done", "skipped"].includes(state);

// What a proof says it is: a page that answers, a vault entry, a file of the project, or the agent's own words.
export function proofKind(proof) {
  const text = String(proof || "").trim();
  if (/^https?:\/\//i.test(text)) return { kind: "url", value: text };
  if (/^vault:/i.test(text)) return { kind: "vault", value: text.replace(/^vault:/i, "").trim() };
  if (/^file:/i.test(text)) return { kind: "file", value: text.replace(/^file:/i, "").trim() };
  return { kind: "text", value: text };
}

// The first step still to do, in the order the plan runs them: where a run resumes, never from the start.
export function checkpointOf(book, run) {
  const steps = plan(book, run.settings).steps;
  const depth = depths(steps);
  const order = new Map(steps.map((step, index) => [step.id, index]));
  return [...steps]
    .filter((step) => step.kind !== "access" && !step.later && !finished(run.steps?.[step.id]?.state))
    .sort((a, b) => depth.get(a.id) - depth.get(b.id) || order.get(a.id) - order.get(b.id))[0] || null;
}

// Which parts of a step's check do not hold, in words the agent and the founder can act on.
export function failingChecks(detect, facts) {
  const out = [];
  if (list(detect?.files).length && facts.hasFolder === false) return ["the project has no folder: the owner chooses it on the run's screen"];
  for (const name of list(detect?.secrets)) if (!facts.secrets.has(name)) out.push(`vault entry ${name} is missing`);
  if (list(detect?.files).length && !list(detect.files).some((file) => facts.files.has(file))) out.push(`none of the files exists: ${detect.files.join(", ")}`);
  for (const url of list(detect?.urls)) if (!facts.urls?.has(url)) out.push(`${url} does not answer`);
  if (detect?.credential && !facts.credential) out.push("the account login is not in the vault");
  if (detect?.account && !facts.account?.ready) out.push("the brand account is not ready");
  if (detect?.comments && !facts.comments?.[detect.comments]) out.push({ network: "no network is turned on for comments", topics: "no subject is saved with noyau-comments.mjs topics", round: "no round of comments has ended yet" }[detect.comments] || "the comments are not set up");
  if (detect?.automation && !facts.automations.has(detect.automation)) out.push(`automation ${detect.automation} does not exist`);
  if (detect?.agent) out.push("no agent of the project matches");
  if (detect?.chrome && !facts.chrome) out.push("Chrome is not connected");
  if (detect?.cloudflare) out.push("the Cloudflare resource is missing");
  return out;
}

// [] when the check passes, else the reasons (never empty for a check that fails: the detectStep verdict decides, the words explain).
function failures(service, detect, facts) {
  if (service.detects(detect, facts)) return [];
  const why = failingChecks(detect, facts);
  return why.length ? why : ["its check does not pass yet"];
}

export const checkpointMethods = {
  // Page answers: any status below 400 within 5 seconds. The address may come from an agent's proof: it must never tell
  // which services answer on the local network.
  async urlOk(url) {
    if (this.deps.checkUrl) return Boolean(await Promise.resolve(this.deps.checkUrl(url)).catch(() => false));
    try {
      const status = await (this.deps.pageStatus || publicPageStatus)(url, { signal: AbortSignal.timeout(5000) });
      // A page behind a bot wall still exists (401, 403, 429, LinkedIn's 999); only a missing or broken one fails.
      return status < 400 || [401, 403, 429, 999].includes(status);
    } catch { return false; }
  },

  async urlFacts(book) {
    const wanted = [...new Set(book.steps.flatMap((step) => list(step.detect?.urls)))].slice(0, 12);
    const ok = await Promise.all(wanted.map((url) => this.urlOk(url)));
    return new Set(wanted.filter((_, index) => ok[index]));
  },

  // The proof an agent gives for a step that has no check of its own. Words are accepted only where the playbook says the step cannot be checked.
  async verifyProof(run, step, proof, facts) {
    const given = proofKind(proof);
    if (step.detect) {
      const failing = failures(this, step.detect, facts);
      return failing.length ? { ok: false, reason: `its check does not pass yet: ${failing.join("; ")}` } : { ok: true, kind: "check" };
    }
    if (step.access) {
      const item = list(this.book(run.playbookId).access).find((entry) => entry.id === step.access);
      const missing = list(item?.fields).filter((field) => !field.optional && !facts.secrets.has(field.name)).map((field) => field.name);
      return missing.length ? { ok: false, reason: `vault entry ${missing.join(", ")} is missing` } : { ok: true, kind: "vault" };
    }
    if (given.kind === "url") return (await this.urlOk(given.value)) ? { ok: true, ...given } : { ok: false, reason: `${given.value} does not answer` };
    if (given.kind === "vault") return facts.secrets.has(given.value) ? { ok: true, ...given } : { ok: false, reason: `vault entry ${given.value} is missing` };
    if (given.kind === "file") {
      const root = this.deps.project?.(run.projectId)?.rootPath;
      if (!root) return { ok: false, reason: `this project has no folder, so file ${given.value} cannot be checked: the owner chooses it on the run's screen` };
      const target = root ? path.resolve(root, given.value) : null;
      const inside = target && (target === path.resolve(root) || target.startsWith(path.resolve(root) + path.sep));
      return inside && await fs.stat(target).then(() => true, () => false) ? { ok: true, ...given } : { ok: false, reason: `file ${given.value} does not exist in the project` };
    }
    // A step that waits for the founder's approval is checked by that approval: the agent only submits its work.
    if (this.gateOf(run, step) === "approve") return { ok: true, kind: "approval" };
    // Only a step that asks for a proof is refused without one. A step that declares nothing (a playbook written by someone else,
    // before checks existed) keeps the agent's note, as the catalogue test keeps the shipped playbooks from relying on that.
    if (step.check === "proof") return { ok: false, reason: "this step needs a proof that can be checked: a URL, file:<path> or vault:<name>" };
    if (given.value) return { ok: true, ...given };
    return step.check === "text" ? { ok: false, reason: "say in a few words what proves this step is done" } : { ok: true, kind: "none" };
  },

  // The profiles this project's account playbooks made or completed: the last address of each run that Noyau saw answer when its agent closed
  // a step. A step reopened, skipped or closed by somebody's word proves none, and neither does an address of another network.
  provenProfiles(projectId) {
    const proven = this.runsOf(projectId).flatMap((run) => {
      const network = this.books.get(run.playbookId)?.form?.network;
      const steps = network ? Object.values(run.steps || {}) : [];
      const shown = steps
        .filter(({ state, by, proof }) => state === "done" && by === "agent" && proof?.kind === "url" && parseCommentProfileUrl(proof.value)?.network === network)
        .sort((a, b) => (b.at || 0) - (a.at || 0));
      return shown.length ? [shown[0].proof.value] : [];
    });
    return [...new Set(proven)];
  },

  // A failure the agent reports. The first one asks it to try another way; the second opens one question for the founder.
  async recordFailure(run, step, note) {
    const state = run.steps[step.id];
    state.attempts = (state.attempts || 0) + 1;
    if (state.attempts < FAILURES_BEFORE_QUESTION) {
      state.hint = "Try another way to reach the same result. If it fails again, the founder is asked.";
      return;
    }
    state.hint = "The founder has been asked what to do. Wait for the answer.";
    await this.openFailureQuestion(run, step, note);
  },

  async openFailureQuestion(run, step, note) {
    run.questions ||= [];
    if (run.questions.some((item) => !item.answer && item.kind === "failure" && item.stepId === step.id)) return null;
    const title = String(step.title?.en || step.title?.fr || step.id);
    const options = ["Retry", "I did it myself", ...(step.optional || step.when ? ["Skip this step"] : [])];
    const item = {
      id: `pbq-${crypto.randomBytes(5).toString("hex")}`, stepId: step.id, kind: "failure", by: null, askedAt: this.now(), answer: null, actedAt: null,
      question: `Step "${title}" failed twice${note ? `: ${String(note).slice(0, 300)}` : ""}. What should happen?`.slice(0, 500), options,
    };
    run.questions.push(item);
    await this.save(run);
    await Promise.resolve(this.deps.notifyQuestion?.(run, item)).catch(() => {});
    return item;
  },

  // The founder's answer to a failure question. Retry reopens the step; "I did it myself" runs the check; skip drops it.
  async settleFailure(run, question, answer) {
    const step = run.steps[question.stepId];
    if (!step) return;
    const choice = answer.option;
    if (choice === "Skip this step") Object.assign(step, { state: "skipped", by: "founder", at: this.now() });
    else if (choice === "I did it myself") {
      const facts = await this.facts(run);
      const shaped = plan(this.book(run.playbookId), run.settings).steps.find((item) => item.id === question.stepId);
      const failing = shaped?.detect ? failures(this, shaped.detect, facts) : [];
      if (failing.length) Object.assign(step, { state: "todo", at: this.now(), note: `Founder says done, but ${failing.join("; ")}.`, attempts: 0 });
      else Object.assign(step, { state: "done", by: "founder", at: this.now() });
    } else Object.assign(step, { state: "todo", at: this.now(), attempts: 0 });
    delete step.hint;
    await this.save(run);
  },

  // The run's agents that are not alive are restarted with the same call as the "Resume agent" button; a quota limit goes through the
  // automatic account switch. One try per checkpoint: the resume message is then retried by the tick until the agent hears it.
  async revive(run, watch, open, now) {
    const down = [];
    for (const id of new Set(Object.values(run.agentIds || {}))) {
      const state = await Promise.resolve(this.deps.agentState?.(id)).catch(() => null);
      if (state && ["stopped", "limited", "error"].includes(state)) down.push({ id, state });
    }
    if (!down.length) { run.agentDown = false; watch.agentDownNotified = false; return; }
    // A restart that worked and an agent that died again is a new outage, not a failed restart: it is restarted again, three times per checkpoint at most.
    const again = watch.restartedFor === open.id && !watch.restartFailed && (watch.restarts || 0) < 3 && now - (watch.restartedAt || 0) >= this.timings.tickMs * 2;
    if (watch.restartedFor === open.id && !again) {
      // Already tried for this checkpoint: still down means the restart did not work.
      run.agentDown = true;
      if (!watch.agentDownNotified) {
        watch.agentDownNotified = true;
        await Promise.resolve(this.deps.notifyAgentDown?.(run, { stepId: open.id, title: String(open.title?.en || open.id), state: down[0].state })).catch(() => {});
      }
      return;
    }
    watch.restarts = watch.restartedFor === open.id ? (watch.restarts || 0) + 1 : 1;
    watch.restartedFor = open.id;
    watch.restartedAt = now;
    let failed = false;
    for (const { id, state } of down) {
      try { await this.deps.restartAgent?.(run.profileId, id, { state }); } catch { failed = true; }
    }
    watch.resumePending = true;
    watch.restartFailed = failed;
    run.agentDown = failed;
    if (failed && !watch.agentDownNotified) {
      watch.agentDownNotified = true;
      await Promise.resolve(this.deps.notifyAgentDown?.(run, { stepId: open.id, title: String(open.title?.en || open.id), state: down[0].state })).catch(() => {});
    }
  },

  // One pass over a run: steps done by hand, done steps whose check keeps failing, the checkpoint, the resume message, the stuck notice.
  // startup: the server just came back, so the agents are told where to resume even if nothing looks stuck.
  async checkpoint(run, { startup = false } = {}) {
    if (run.status !== "active" || !run.launchedAt) return { changed: false };
    const book = this.book(run.playbookId);
    this.upgrade(run, book);
    const now = this.now();
    const timing = this.timings;
    const facts = await this.facts(run);
    const steps = plan(book, run.settings).steps;
    const byHand = [];
    const reopened = [];
    for (const step of steps) {
      const state = run.steps[step.id] ||= { state: "todo", by: null, at: null, note: "" };
      if (!step.detect) continue;
      const failing = failures(this, step.detect, facts);
      if (state.state === "skipped") continue;
      if (state.state !== "done") {
        if (!failing.length && step.kind !== "access" && this.gateOf(run, step) !== "approve") {
          Object.assign(state, { state: "done", by: "inventory", at: now, note: state.note || "Checked: done." });
          delete state.hint;
          byHand.push(step);
        }
        continue;
      }
      // A page down for a minute must not undo work: the check has to fail twice, a few minutes apart.
      if (!failing.length || state.by === "founder") { delete state.checkFail; continue; }
      if (!state.checkFail) state.checkFail = { since: now, reason: failing.join("; ") };
      else if (now - state.checkFail.since >= timing.reopenGapMs) {
        Object.assign(state, { state: "todo", by: "inventory", at: now, note: `Reopened: its check failed twice (${failing.join("; ")}).`, attempts: 0 });
        delete state.checkFail;
        reopened.push(step);
      }
    }
    const open = checkpointOf(book, run);
    const signature = steps.map((step) => `${step.id}:${run.steps[step.id].state}`).join("|") + `|q${list(run.questions).filter((item) => !item.answer).length}`;
    const watch = run.watch ||= { signature, at: now };
    const progressed = watch.signature !== signature;
    if (progressed) Object.assign(watch, { signature, at: now, notified: false, nudged: false });
    if (progressed) { run.stuck = false; run.agentDown = false; watch.agentDownNotified = false; }
    run.checkpoint = open ? { stepId: open.id, at: progressed || !run.checkpoint ? now : run.checkpoint.at } : null;
    if (shapedDone(steps, run)) run.status = "done";
    await this.save(run);

    const title = (step) => `"${String(step.title?.en || step.id)}" (${step.id})`;
    const lines = [];
    if (byHand.length) lines.push(`${byHand.map(title).join(", ")} ${byHand.length > 1 ? "were" : "was"} done by hand: its check passes, do not redo ${byHand.length > 1 ? "them" : "it"}.`);
    if (reopened.length) lines.push(`${reopened.map(title).join(", ")} ${reopened.length > 1 ? "were" : "was"} reopened: ${reopened.length > 1 ? "their checks" : "its check"} failed twice.`);
    const openQuestions = list(run.questions).some((item) => !item.answer);
    const founderTurn = !open || this.owner(run, open) === "founder" || (run.steps[open.id].state === "waiting") || openQuestions;
    // The agent itself is gone (session stopped, crashed, out of quota): Noyau restarts it, once per checkpoint, no founder click.
    // Only a restart that fails reaches the founder.
    if (open && !founderTurn) await this.revive(run, watch, open, now);
    const resumeText = `[Noyau] Run ${run.id}: ${lines.join(" ")} Resume at step ${open ? title(open) : ""}; the steps before it are verified done, never start again. Re-read noyau-playbook status ${run.id}.`.replace(/\s+/g, " ");
    if (startup) Object.assign(watch, { at: now, nudged: false, resumePending: true });
    if (open && !founderTurn && (lines.length || watch.resumePending)) {
      // The agent that is gone (crash, quota, restart) hears it as soon as it is back: the message is retried each tick until someone gets it.
      const sent = await this.tellAgents(run, resumeText);
      watch.resumePending = sent === 0;
    } else if (open && !founderTurn && now - watch.at >= timing.idleMs && !watch.nudged) {
      // Nothing moved for a while: the agent is told once where to pick up (it may have lost the thread).
      const sent = await this.tellAgents(run, `[Noyau] Run ${run.id} has not moved for ${Math.max(1, Math.round((now - watch.at) / MIN))} minutes. Resume at step ${title(open)}; the steps before it are verified done. Re-read noyau-playbook status ${run.id}.`);
      watch.nudged = true;
      watch.agentReached = sent > 0;
    }
    if (open && !founderTurn && now - watch.at >= timing.stuckMs && !watch.notified) {
      watch.notified = true;
      await Promise.resolve(this.deps.notifyStuck?.(run, { stepId: open.id, title: String(open.title?.en || open.id), minutes: Math.round((now - watch.at) / MIN) })).catch(() => {});
    }
    run.stuck = Boolean(watch.notified);
    await this.store.set(run.id, run);
    return { changed: progressed, byHand: byHand.map((step) => step.id), reopened: reopened.map((step) => step.id), checkpoint: run.checkpoint };
  },

  // Every run in progress, one after the other under its project's lock. Called at start and on each tick.
  async checkpointAll(options = {}) {
    for (const run of Object.values(this.store.all())) {
      if (run.status !== "active" || !run.launchedAt) continue;
      try { await this.serial(run.projectId, () => this.checkpoint(this.store.get(run.id) || run, options)); } catch (error) { console.error(`playbook checkpoint ${run.id}: ${error.message}`); /* one broken run never stops the others */ }
    }
  },

  startWatchdog() {
    this.stopWatchdog();
    void this.checkpointAll({ startup: true });
    this.watchdog = setInterval(() => void this.checkpointAll(), this.timings.tickMs);
    this.watchdog.unref?.();
  },

  stopWatchdog() {
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
  },
};

const shapedDone = (steps, run) => steps.length > 0 && isOver(run, steps);
