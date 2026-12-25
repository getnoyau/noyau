// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { navigationTarget, playbookNavigation } from "./bridge.js";

test("navigationTarget allows playbooks and playbookNavigation validates playbook + project", () => {
  assert.equal(navigationTarget("noyau-social", { view: "playbooks" }), "playbooks");
  assert.deepEqual(
    playbookNavigation({ view: "playbooks", playbook: "useful-comments", project: "proj_1-abc" }),
    { id: "useful-comments", projectId: "proj_1-abc", preferRun: true },
  );
  assert.deepEqual(
    playbookNavigation({ view: "playbooks", playbook: "useful-comments", project: "../evil" }),
    { id: "useful-comments", projectId: null, preferRun: true },
  );
  assert.equal(playbookNavigation({ view: "playbooks", playbook: "../bad" }), null);
  assert.equal(playbookNavigation({ view: "settings", playbook: "useful-comments" }), null);
});
