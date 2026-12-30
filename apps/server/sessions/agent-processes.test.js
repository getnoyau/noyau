// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AgentProcesses } from "./agent-processes.js";

// 1 init, 10 tmux server, 20 pane, 21 CLI; 30 left behind by the agent, attached to init.
const table = new Map([[1, { pid: 1, ppid: 0 }], [10, { pid: 10, ppid: 1 }], [20, { pid: 20, ppid: 10 }], [21, { pid: 21, ppid: 20 }], [30, { pid: 30, ppid: 1 }]]);
const make = ({ owners = [], commands = {}, underCli = [], processes = table } = {}) => new AgentProcesses({
  allPanePids: async () => [20], table: async () => processes, owners: async () => new Map(owners), underCli: async () => underCli, commandOf: async (pid) => commands[pid] || "",
});

test("a server left running in the background is the agent's; its CLI and the tmux server are not", async () => {
  const owners = [[10, "a"], [20, "a"], [21, "a"], [30, "a"]];
  assert.equal(await make({ owners, commands: { 30: "node server.js" } }).hasWork("a", {}, { panePid: 20 }), true);
  assert.equal(await make({ owners, commands: { 30: "node server.js" } }).hasWork("b", {}, { panePid: 20 }), false);
  assert.equal(await make({ owners: owners.slice(0, 3), commands: { 10: "tmux", 21: "claude" } }).hasWork("a", {}, { panePid: 20 }), false);
});

test("a command under the CLI counts, except once the agent sleeps", async () => {
  const processes = make({ underCli: [{ pid: 22 }] });
  assert.equal(await processes.hasWork("a", {}, { panePid: 20 }), true);
  assert.equal(await processes.hasWork("a", { hibernatedAt: "2026-12-29T00:00:00Z" }, { panePid: 20 }), false);
});

test("a process list that cannot be read is an error, never an empty answer", async () => {
  await assert.rejects(make({ processes: new Map() }).hasWork("a", {}, { panePid: 20 }), /could not be read/);
});
