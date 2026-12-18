// SPDX-License-Identifier: AGPL-3.0-only
// Subjects and code graders of the eval sets in evals/<feature>/: each one calls the production code path.
import { finishedTodos } from "../todo-autoclose.js";
import { TodoTriage, reference } from "../todo-triage.js";
import { markDuplicate } from "../todos/prompt-triage.js";
import { parseVerdict, reviewPrompt } from "../task-review.js";
import { modelGrade } from "./eval-runner.js";

const BLOCKING = new Set(["blocker", "major"]);
const TRIAGE_PROJECT = "project-eval";
const TITLE_RUBRIC = "The title is a short phrase (under 90 characters) naming the change or fix the request asks for, in the request's language or in English. It does not copy an example from the instructions or a task reference.";

const check = (name, pass, detail = "") => ({ name, pass, detail: pass ? "" : detail });

// Eval tasks carry a 4-character reference; the triage reads it back from the last characters of the id.
const triageTodos = (tasks) => tasks.map((task) => ({ id: `todo-eval-${task.ref.toLowerCase()}`, text: task.text, status: "todo", projectId: TRIAGE_PROJECT }));

export const triageFeature = {
  name: "todo-triage",
  async attempt(item, { localLlm }) {
    const todos = triageTodos(item.tasks || []);
    const verdict = await new TodoTriage({ localLlm }).triage(item.prompt, todos, item.folders || []);
    if (verdict.follow) markDuplicate(verdict, todos, item.prompt, TRIAGE_PROJECT);
    return { follow: Boolean(verdict.follow), type: verdict.type || null, title: verdict.title || "", duplicate: verdict.duplicate ? reference(verdict.duplicate.id) : null };
  },
  grade(item, output) {
    const want = item.expect;
    const checks = [check("follow", output.follow === want.follow, `expected follow=${want.follow}, got ${output.follow}`)];
    if (!want.follow || !output.follow) return checks;
    checks.push(check("duplicate", (output.duplicate || null) === (want.duplicate || null), `expected duplicate ${want.duplicate || "none"}, got ${output.duplicate || "none"}`));
    if (want.type && !want.duplicate) checks.push(check("type", output.type === want.type, `expected ${want.type}, got ${output.type}`));
    return checks;
  },
  rubric: (item, output) => (item.expect.follow && !item.expect.duplicate && output.follow && !output.duplicate ? TITLE_RUBRIC : null),
};

export const autocloseFeature = {
  name: "task-autoclose",
  async attempt(item, { llmUrl }) {
    const done = await finishedTodos({ todos: item.tasks, reply: item.reply, ...(llmUrl ? { url: llmUrl } : {}) });
    return { done: done.map((entry) => entry.id).sort(), evidence: done.map((entry) => entry.evidence) };
  },
  grade(item, output) {
    const want = [...item.expect.done].sort();
    const extra = output.done.filter((id) => !want.includes(id));
    const missing = want.filter((id) => !output.done.includes(id));
    return [
      check("no-false-close", extra.length === 0, `closed ${extra.join(", ")} that the reply does not deliver`),
      check("delivered", missing.length === 0, `missed ${missing.join(", ")}`),
    ];
  },
  rubric: () => null,
};

export const reviewFeature = {
  name: "task-review",
  async attempt(item, { reviewer, engine, model }) {
    const files = [...new Set([...item.patch.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((match) => match[1]))].map((file) => ({ path: file }));
    const prompt = reviewPrompt({ task: item.task, branch: "eval", base: "main", files, patch: item.patch });
    const parsed = parseVerdict(await reviewer.run({ engine, model, prompt }));
    return { verdict: parsed.verdict, summary: parsed.summary, findings: parsed.findings };
  },
  grade(item, output) {
    const want = item.expect;
    const checks = [check("verdict", output.verdict === want.verdict, `expected ${want.verdict}, got ${output.verdict || "no verdict"}`)];
    if (want.verdict === "changes" && output.verdict === "changes") {
      const located = output.findings.some((finding) => BLOCKING.has(finding.severity) && want.files.includes(finding.file));
      checks.push(check("located", located, `no blocker or major finding in ${want.files.join(", ")}`));
    }
    return checks;
  },
  rubric: (item, output) => (item.rubric && output.verdict === "changes" ? item.rubric : null),
};

export const FEATURES = Object.fromEntries([triageFeature, autocloseFeature, reviewFeature].map((feature) => [feature.name, feature]));

/** Code checks, then the model check when a grader is given and the case has a rubric for this output. */
export async function gradeWith(feature, item, output, { grade = null } = {}) {
  const checks = feature.grade(item, output);
  const rubric = checks.every((entry) => entry.pass) ? feature.rubric(item, output) : null;
  if (!rubric || !grade) return checks;
  const input = item.prompt || item.reply || item.patch || "";
  return [...checks, await modelGrade({ rubric, input, output, run: grade })];
}
