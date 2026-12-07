// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createPlansDemo } from "./plans-demo.js";

test("demo plans: an overnight run, a plan waiting for tonight with its morning summary, a draft that launches", () => {
  const now = new Date(2026, 11, 7, 10, 0).getTime();
  const route = createPlansDemo({ now: () => now });
  const { plans, engines } = route("GET", "/api/plans");
  assert.deepEqual(plans.map((plan) => plan.state), ["running", "waiting", "draft", "done"]);
  assert.ok(engines.every((engine) => engine.available));
  const [running, waiting, draft] = plans;
  assert.equal(running.schedule.mode, "window");
  assert.ok(running.parts.some((part) => part.state === "running") && running.parts.some((part) => part.state === "review"));
  assert.equal(new Date(waiting.resumeAt).getHours(), 23);
  assert.equal(waiting.summaries[0].kind, "morning");
  assert.equal(waiting.summaries[0].failed.length, 1);
  assert.equal(route("POST", `/api/plans/${draft.id}/launch`).plan.state, "waiting");
  assert.equal(route("POST", `/api/plans/${running.id}/pause`).plan.state, "paused");
  assert.equal(route("POST", "/api/plans/propose", { text: "Add a CSV export. Then write its tests." }).plan.parts.length, 2);
  assert.equal(route("GET", "/api/other"), undefined);
});
