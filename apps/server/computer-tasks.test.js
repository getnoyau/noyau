// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ComputerTasks } from "./computer-tasks.js";

function setup({ available = true, master = true } = {}) {
  const modes = {};
  const session = { confirmations: { view: () => null }, ask: null, mode: "supervised", planApproved: false, pendingStop: null };
  const screenControl = {
    availability: () => ({ available, message: available ? "" : "This computer has no screen session Noyau can control." }),
    isMasterOn: () => master, setMode: (id, mode) => { modes[id] = mode; session.mode = mode; }, modeOf: (id) => modes[id] || "supervised",
    cardsOf: () => (state.open ? session : null), stop: async () => {},
  };
  const state = { open: false, created: [], enabled: [] };
  const tasks = new ComputerTasks({ screenControl, createAgent: async (input) => { state.created.push(input); return "noyau-agent-voice1"; }, enable: async (id) => { state.enabled.push(id); } });
  return { tasks, session, state, modes };
}

test("a goal starts an agent with the generic frame, never a case for one app", async () => {
  const { tasks, state, modes } = setup();
  const started = await tasks.start({ goal: "augmente la luminosité dans les paramètres", source: "voice", profileId: "owner" });
  assert.deepEqual({ taskId: started.taskId, state: started.state, mode: started.mode }, { taskId: "noyau-agent-voice1", state: "planning", mode: "supervised" });
  assert.match(state.created[0].prompt, /augmente la luminosité/);
  assert.match(state.created[0].prompt, /search the web when you do not know/);
  assert.deepEqual(state.enabled, ["noyau-agent-voice1"]);
  assert.equal(modes["noyau-agent-voice1"], "supervised");
});

test("disabled and unavailable are answers, not errors; autonomous starts running", async () => {
  assert.equal((await setup({ master: false }).tasks.start({ goal: "open the calculator" })).state, "disabled");
  const headless = await setup({ available: false }).tasks.start({ goal: "open the calculator" });
  assert.equal(headless.state, "unavailable");
  assert.match(headless.message, /no screen session/);
  assert.equal((await setup().tasks.start({ goal: "x", mode: "autonomous" })).state, "running");
  await assert.rejects(setup().tasks.start({ goal: "  " }), /Say what the computer should do/);
});

test("the state follows plan approval, asks, stop and the result the agent reports", async () => {
  const { tasks, session, state } = setup();
  const { taskId } = await tasks.start({ goal: "open files" });
  state.open = true;
  assert.equal(tasks.view(taskId).state, "planning");
  session.confirmations.view = () => ({ kind: "plan", summary: "1. Open Files" });
  assert.equal(tasks.view(taskId).state, "needs-approval");
  assert.equal(tasks.view(taskId).plan, "1. Open Files");
  session.confirmations.view = () => null;
  session.planApproved = true;
  assert.equal(tasks.view(taskId).state, "running");
  session.ask = { reason: "Captcha to solve on shop.example", captcha: "recaptcha" };
  assert.equal(tasks.view(taskId).state, "asking");
  session.ask = null;
  tasks.setResult(taskId, "Files is open on Downloads");
  assert.deepEqual(tasks.view(taskId).result, { summary: "Files is open on Downloads" });
  assert.equal(tasks.view(taskId).state, "done");
  assert.equal(tasks.view("nope"), null);
});
