// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { currentStep, errorKey, needOfHelper, setupSteps } from "./setup-steps.js";

const helper = { installed: false, problem: "", permissions: null, job: null, service: { reason: "" } };
const computer = { available: false, reason: "macos-helper", enabled: false, allAgents: false };
const allowed = { ...helper, installed: true, permissions: { screen: true, accessibility: true, input: false } };
const at = (extra) => currentStep(setupSteps({ computer, helper, ...extra }))?.id;

test("one step at a time, resuming at the first missing thing", () => {
  assert.equal(at(), "helper");
  assert.equal(at({ helper: { ...helper, service: { reason: "option-missing" } } }), "service");
  assert.equal(at({ helper: { ...allowed, permissions: { screen: false, accessibility: false } } }), "screen-recording");
  assert.equal(at({ helper: { ...allowed, permissions: { screen: true, accessibility: false } } }), "accessibility");
  assert.equal(at({ helper: allowed }), "input");
  assert.equal(at({ helper: allowed, skipped: ["input"] }), "switch");
  const on = { ...computer, enabled: true };
  assert.equal(at({ computer: on, helper: allowed, skipped: ["input"] }), "all-agents");
  assert.equal(at({ computer: on, helper: allowed, skipped: ["input", "all-agents"] }), "check");
  assert.equal(at({ computer: on, helper: allowed, skipped: ["input", "all-agents"], isChecked: true }), undefined);
  assert.equal(currentStep(setupSteps({ computer: { available: false, reason: "wayland-consent" }, helper: null })).id, "unavailable");
});

test("what is missing and what failed are said by key, never by the server's sentence", () => {
  assert.equal(needOfHelper(null), null);
  assert.equal(needOfHelper(helper), "helper");
  assert.equal(needOfHelper(allowed), null);
  assert.equal(errorKey({ body: { code: "screen-helper-needs-tools" } }), "computerSetup.error.needsTools");
  assert.equal(errorKey(new Error("Screen control is reserved for the computer owner.")), "computerSetup.error.generic");
});
