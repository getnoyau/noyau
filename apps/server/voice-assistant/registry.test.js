// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { RESERVED, checkTool, loadGroups, loadSources } from "./registry.js";

test("every tool file found in tools/ is valid and tool names are unique", async () => {
  const groups = await loadGroups();
  const names = groups.flatMap((group) => group.tools.map((tool) => tool.name));
  assert.ok(names.includes("navigate") && names.includes("tasks_list"));
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.ok(!RESERVED.includes(name));
});

test("a tool must be well formed: snake_case name, description, args, run, and not the loop's own name", () => {
  const good = { name: "my_tool", description: "Does one useful thing.", args: {}, run: async () => ({}) };
  assert.equal(checkTool(good, "x"), good);
  assert.throws(() => checkTool({ ...good, name: "MyTool" }, "x"), /invalid tool name/);
  assert.throws(() => checkTool({ ...good, name: "answer" }, "x"), /reserved/);
  assert.throws(() => checkTool({ ...good, description: "" }, "x"), /description/);
  assert.throws(() => checkTool({ ...good, args: null }, "x"), /args/);
  assert.throws(() => checkTool({ ...good, run: null }, "x"), /run/);
});

test("data sources are discovered by file and read the services they are given", async () => {
  const deps = {
    owner: () => "p1",
    profile: () => ({ id: "p1" }),
    todosView: async () => ({ todos: [{ id: "t1", text: "Call" }] }),
    reminders: { list: (profileId) => [{ id: `r-${profileId}`, at: 1 }] },
    store: { all: () => ({ s1: { name: "Atlas", projectId: "pr1", agentState: "working" }, s2: { name: "Hidden" } }) },
    projects: { get: (id) => (id === "pr1" ? { name: "Harbor" } : null) },
    sessionVisible: (_profile, id) => id === "s1",
  };
  const data = await loadSources(deps);
  // Inclusion, not equality: every feature adds its own sources.
  for (const name of ["agents", "reminders", "tasks"]) assert.equal(typeof data[name], "function", name);
  assert.deepEqual(await data.tasks(), [{ id: "t1", text: "Call" }]);
  assert.deepEqual(await data.reminders(), [{ id: "r-p1", at: 1 }]);
  assert.deepEqual(await data.agents(), [{ id: "s1", name: "Atlas", state: "working", project: "Harbor" }]);
  // Nobody holds the voice: nothing is read.
  const nobody = await loadSources({ ...deps, owner: () => null, profile: () => null });
  assert.deepEqual(await nobody.tasks(), []);
  assert.deepEqual(await nobody.agents(), []);
});
