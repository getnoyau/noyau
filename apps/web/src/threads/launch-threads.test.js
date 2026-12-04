// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { threadLaunchPlans, launchThreads } from "./launch-threads.js";

test("one plan per engine, named for team grouping", () => {
  assert.deepEqual(threadLaunchPlans({ name: "Refonte", assistant: "codex" }, ["codex"]), [{ name: "Refonte", assistant: "codex" }]);
  const plans = threadLaunchPlans({ name: "Refonte", prompt: "x" }, ["codex", "claude", "codex"], (id) => id.toUpperCase());
  assert.deepEqual(plans.map((plan) => [plan.assistant, plan.name, plan.prompt]), [["codex", "Refonte · CODEX", "x"], ["claude", "Refonte · CLAUDE", "x"]]);
});

test("launchThreads keeps going after a failure", async () => {
  const api = async (_path, { body }) => { const plan = JSON.parse(body); if (plan.assistant === "bad") throw new Error("absent"); return { session: { id: plan.assistant } }; };
  const { created, errors } = await launchThreads(api, [{ assistant: "a" }, { assistant: "bad" }, { assistant: "b" }]);
  assert.deepEqual(created.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(errors, [{ assistant: "bad", message: "absent" }]);
});
