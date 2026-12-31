// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { TmuxController } from "./tmux.js";

const ID = "noyau-claude-a";
function controllerWith(entry = {}) {
  const data = { [ID]: { assistant: "claude", cwd: os.tmpdir(), agentSessionId: "thread", autoRestore: true, ...entry } };
  const store = { all: () => data, get: (id) => data[id] || null, set: async (id, value) => { data[id] = value; } };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  return { controller, commands, data };
}

test("the agent counts as asleep before its CLI stops, and a relaunch waits for the end of the stop", async () => {
  const { controller, commands, data } = controllerWith();
  let stop;
  controller.run = (args) => { commands.push(args); return new Promise((resolve) => { stop = () => resolve({ stdout: "" }); }); };
  const sleeping = controller.hibernate(ID);
  await new Promise(setImmediate);
  assert.ok(data[ID].hibernatedAt, "a message sent now wakes the agent instead of going to a dying screen");
  controller.isCliMissing = async () => false;
  let isStarted = false;
  controller.memoryLaunch = async () => { isStarted = true; throw new Error("far enough"); };
  const waking = controller.respawnAgent({ id: ID, assistant: "claude", threadId: "thread" }).catch((error) => error.message);
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.equal(isStarted, false);
  stop();
  assert.equal(await sleeping, true);
  assert.equal(await waking, "far enough");
});

test("an agent needed at the last moment is not stopped, and a stop that fails leaves it awake", async () => {
  const { controller, commands, data } = controllerWith();
  assert.equal(await controller.hibernate(ID, { isStillIdle: () => false }), false);
  assert.equal(commands.length, 0);
  assert.equal(data[ID].hibernatedAt, undefined);
  controller.run = async () => { throw new Error("no pane"); };
  await assert.rejects(controller.hibernate(ID), /no pane/);
  assert.equal(data[ID].hibernatedAt, null);
});

test("Antigravity sleeps and comes back asleep after a restart when its conversation is known", async () => {
  const known = controllerWith({ assistant: "antigravity", agentSessionId: undefined, conversationId: "c1" });
  assert.equal(await known.controller.hibernate(ID), true);
  known.commands.length = 0;
  await known.controller.restoreOne(ID);
  assert.ok(known.commands[0].includes("sh") && !known.commands[0].includes("--conversation"));
  const unknown = controllerWith({ assistant: "antigravity", agentSessionId: undefined });
  assert.equal(await unknown.controller.hibernate(ID), false);
});
