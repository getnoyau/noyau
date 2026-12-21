// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { delegateBrief, isVoiceStartedAgent, delegateDescription, VOICE_AGENTS_PER_DAY } from "../../../packages/shared/voice-delegate-brief.js";
import { VoiceAssistant } from "./loop.js";
import { startedToday } from "./tools/delegate.js";
import { loadGroups } from "./registry.js";

const groups = await loadGroups();
const NOW = new Date("2026-12-21T10:00:00");
const known = { agents: [], projects: [{ id: "p1", name: "Harbor" }, { id: "p2", name: "Quivote" }, { id: "p3", name: "Harbour Docs" }], pages: [] };
const storeOf = (days) => ({ owner: () => "me", sessionVisible: () => true, store: { all: () => Object.fromEntries(days.map((day, index) => [`a${index}`, { description: delegateDescription("x"), createdAt: `${day}T08:00:00` }])) } });
const sentences = ["affiche-moi les prévisions de vente dans une semaine", "montre-moi la marge par client", "fais-moi un tableau des désabonnements", "show me the sales forecast for next week", "show me the margin per customer", "build me a table of cancellations"];

function run(replies, deps = storeOf([])) {
  let index = 0;
  const complete = async () => JSON.stringify(replies[index++]);
  return new VoiceAssistant({ complete, groups, data: {}, deps, now: () => NOW }).run("x", { known });
}

test("each request with no source produces exactly one delegate card, never an answer", async () => {
  for (const sentence of sentences) {
    const result = await run([{ tool: "delegate", args: { goal: sentence, output: "dashboard" } }]);
    assert.equal(result.propose.kind, "delegate-agent");
    assert.equal(result.propose.values.goal, sentence);
    assert.equal(result.propose.values.engine, "claude");
    assert.equal(result.propose.values.output, "dashboard");
    assert.equal(result.propose.values.projectId, null);
  }
});

test("output defaults to report; an unknown output falls back to it", async () => {
  assert.equal((await run([{ tool: "delegate", args: { goal: "a forecast" } }])).propose.values.output, "report");
  assert.equal((await run([{ tool: "delegate", args: { goal: "a forecast", output: "pdf" } }])).propose.values.output, "report");
});

test("a named project is resolved by the host; an unsure one offers the closest three", async () => {
  const sure = (await run([{ tool: "delegate", args: { goal: "forecast", project: "Quivote" } }])).propose.values;
  assert.equal(sure.projectId, "p2");
  assert.equal(sure.isProjectSure, true);
  const unsure = (await run([{ tool: "delegate", args: { goal: "forecast", project: "Harbour" } }])).propose.values;
  assert.equal(unsure.isProjectSure, false);
  assert.deepEqual(unsure.projectOptions.map((option) => option.value), ["p1", "p3", "p2"]);
  assert.equal(unsure.projectId, "p1");
});

test("the brief carries the sentence and project name only and matches the output form", () => {
  const goal = "show me the margin per customer";
  assert.match(delegateBrief({ goal, projectName: "Harbor", output: "report" }), /noyau-board\.mjs report/);
  assert.match(delegateBrief({ goal, projectName: "Harbor", output: "dashboard" }), /noyau-board\.mjs kpi/);
  assert.match(delegateBrief({ goal, projectName: "Harbor", output: "html" }), /HTML page/);
  assert.match(delegateBrief({ goal, projectName: null, output: "report" }), /no project/);
  assert.match(delegateBrief({ goal, projectName: "Harbor", output: "report" }), /Request \(spoken to Noyau\): show me the margin per customer\nProject: Harbor\./);
});

test("at the daily limit the card is blocked; yesterday's agents and other agents do not count", async () => {
  const today = Array(VOICE_AGENTS_PER_DAY).fill("2026-12-21");
  assert.match((await run([{ tool: "delegate", args: { goal: "forecast" } }], storeOf(today))).propose.values.blocked, /Limit reached/);
  assert.equal((await run([{ tool: "delegate", args: { goal: "forecast" } }], storeOf(today.map(() => "2026-12-20")))).propose.values.blocked, undefined);
  const deps = storeOf(["2026-12-21"]);
  deps.store.all = () => ({ x: { description: "other", createdAt: "2026-12-21T08:00:00" } });
  assert.equal(startedToday(deps, NOW), 0);
  assert.equal(startedToday({ owner: () => null }, NOW), 0);
  assert.equal(isVoiceStartedAgent("other"), false);
});
