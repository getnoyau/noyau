// SPDX-License-Identifier: AGPL-3.0-only
// The person's moments in a run (packages/shared/playbook-moments.js): values agents prepare for them, and a started run taking a newer recipe.
import fs from "node:fs/promises";
import path from "node:path";
import { cleanPrepared, hasMoments, missingValues } from "../../packages/shared/playbook-moments.js";
import { gateOf, ownerOf, pick, plan } from "../../packages/shared/playbook-plan.js";
import { httpError as fail } from "./http-error.js";

const ANSWER_CHARS_MAX = 100;
const FILE_BYTES_MAX = 5_000_000;
const list = (value) => (Array.isArray(value) ? value : []);
const isFinished = (state) => ["done", "skipped"].includes(state?.state);

export const momentMethods = {
  async prepare(projectId, runId, stepId, values) {
    return this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      if (run.status !== "active") throw fail("This playbook is paused. Wait for it to resume.", 409);
      const step = plan(this.book(run.playbookId), run.settings).steps.find((item) => item.id === stepId);
      if (!step) throw fail("Step not found (or removed by your answers).", 404);
      let given;
      try { given = cleanPrepared(step, values); } catch (error) { throw fail(error.message); }
      const state = run.steps[stepId] ||= { state: "todo", by: null, at: null, note: "" };
      state.prepared = { ...state.prepared, ...given };
      this.markActed(run);
      await this.save(run);
      return this.view(run);
    });
  },

  // An agent's step is not done while the person still misses what it was to prepare.
  assertValuesGiven(run, steps, stepId) {
    const missing = missingValues(steps, run, stepId);
    if (!missing.length) return;
    throw fail(`Not done: the person still misses ${missing.map((item) => item.field.id).join(", ")}. Give it first: node ${this.scriptPath} prepare ${run.id} ${missing[0].step} ${missing.map((item) => `--value ${item.field.id}="…"`).join(" ")}`, 409);
  },

  async finishMoment(projectId, runId, momentId, { answer } = {}) {
    const run = this.owned(projectId, runId);
    const book = this.book(run.playbookId);
    const moment = list(book.moments).find((item) => item.id === momentId);
    const step = moment && plan(book, run.settings).steps.find((item) => item.id === moment.step);
    if (!step) throw fail("Moment not found in this run.", 404);
    if (ownerOf(run, step) !== "founder") throw fail("The agent closes this moment itself.", 409);
    const asked = step.prepare?.answer;
    const said = String(answer ?? "").trim();
    if (asked) {
      const field = list(step.prepare.fields).find((item) => item.id === asked.field);
      if (!said || said.length > ANSWER_CHARS_MAX || (field?.pattern && !new RegExp(field.pattern).test(said))) throw fail(`${pick(asked.label, "en")}: this value is not valid.`);
    }
    const view = await this.setStep(projectId, runId, step.id, { state: "done", by: "founder", ...(asked ? { note: said } : {}) });
    void this.tellAgents(run, `[Noyau] The person finished "${pick(moment.title, "en")}" (${step.id}) of run ${run.id}${asked ? `, ${pick(asked.label, "en")}: ${said}` : ""}. Go on with the next step (noyau-playbook status ${run.id}).`);
    return view;
  },

  async preparedFile(projectId, runId, stepId) {
    const run = this.owned(projectId, runId);
    const file = this.book(run.playbookId).steps.find((item) => item.id === stepId)?.prepare?.file;
    const root = this.deps.project?.(projectId)?.rootPath;
    if (!file || !root) throw fail("No file for this step.", 404);
    // Real paths: a link left in the project never serves a file outside it.
    const [realRoot, target] = await Promise.all([fs.realpath(root), fs.realpath(path.join(root, file))]).catch(() => []);
    if (!target?.startsWith(realRoot + path.sep)) throw fail("This picture is not ready yet.", 404);
    const stat = await fs.stat(target);
    if (!stat.isFile() || stat.size > FILE_BYTES_MAX) throw fail("This picture cannot be read.", 404);
    return { name: path.basename(file), mime: "image/png", data: (await fs.readFile(target)).toString("base64") };
  },

  // A run started on an older recipe takes this one: answers and finished steps stay, approvals the recipe dropped go back to the agent.
  upgrade(run, book) {
    const version = book.version || 1;
    const from = run.version || 1;
    if (!hasMoments(book) || from >= version || !["active", "paused"].includes(run.status)) return;
    run.version = version;
    if (!run.launchedAt) return;
    run.updatedFrom = from;
    const { steps } = plan(book, run.settings);
    const owed = new Set(missingValues(steps, run).map((item) => item.field.from));
    for (const step of steps) {
      const state = run.steps[step.id];
      if (!state || state.state === "skipped" || ownerOf(run, step) !== "agent") continue;
      const wasApproval = state.state === "waiting" && gateOf(run, step) !== "approve";
      if (wasApproval || (isFinished(state) && owed.has(step.id))) Object.assign(state, { state: "todo", at: this.now() });
    }
    void this.tellAgents(run, `[Noyau] The playbook of run ${run.id} has a new version: the person now has ${book.moments.length} moments only and the rest is yours. Finished work and answers are kept. Do not write a text again when your note has it: give it with "prepare". This replaces the steps of your first message:\n${list(book.agents).map((role) => this.brief(run, book, role)).join("\n\n")}`);
  },

  // What the person will do, and how to hand them each value.
  momentsBrief(run, book) {
    if (!hasMoments(book)) return [];
    const { steps } = plan(book, run.settings);
    const fields = steps.flatMap((step) => list(step.prepare?.fields).map((field) => `- in your step [${field.from}]: node ${this.scriptPath} prepare ${run.id} ${step.id} --value ${field.id}="…" (${[pick(field.label, "en"), field.many ? `up to ${field.many}, repeat --value, best first` : "", field.max ? `${field.max} characters at most` : ""].filter(Boolean).join("; ")})`));
    return [
      `The person has ${list(book.moments).length} moments, no more: ${list(book.moments).map((moment) => pick(moment.title, "en")).join("; ")}. Never ask for an approval or a detail you can settle yourself.`,
      ...(fields.length ? ["Values they will find ready. A step that owes one cannot be closed before it is given; use --value-file <id>=<file> for a long text:", ...fields] : []),
    ];
  },
};
