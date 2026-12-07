// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserDemo } from "./browser-demo.js";

test("demo mission browser: the checkout agent has its browser open with steps and a recording", () => {
  const route = createBrowserDemo({ now: () => 1_800_000_000_000 });
  const opened = route("GET", "/api/sessions/demo-atlas-checkout/browser");
  assert.equal(opened.open, true);
  assert.equal(opened.state.controller, "agent");
  assert.deepEqual(opened.state.steps.map((step) => step.action), ["navigate", "click", "type"]);
  assert.equal(opened.recordings.length, 1);
  assert.equal(route("GET", "/api/sessions/other/browser").open, false);
  assert.equal(route("POST", "/api/sessions/other/browser/open").url, "http://localhost:5173/checkout");
  assert.equal(route("GET", "/api/sessions/demo-atlas-checkout/dev-servers").servers[0].port, 5173);
  assert.equal(route("GET", "/api/plans"), undefined);
  assert.equal(route.response("GET", "/api/plans"), null);
});
