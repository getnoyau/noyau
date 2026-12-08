// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isCalmState, visibleStateLabel } from "../apps/web/src/shell/state-words.js";

test("calm states hide their generic word: the dot says it", () => {
  for (const [state, label] of [["working", "Working"], ["working", "Travaille"], ["working", "api.workingAgentState"], ["available", "Available"], ["available", "Disponible"], [undefined, ""]]) {
    assert.equal(visibleStateLabel(state, label), "", `${state} ${label}`);
  }
});

test("specific labels and states that need the user keep their word", () => {
  assert.equal(visibleStateLabel("working", "Compacting context"), "Compacting context");
  assert.equal(visibleStateLabel("working", "Waiting for its subagents"), "Waiting for its subagents");
  assert.equal(visibleStateLabel("waiting", "Waiting for reply"), "Waiting for reply");
  assert.equal(visibleStateLabel("limited", "Limit reached"), "Limit reached");
  assert.equal(visibleStateLabel("asleep", "Asleep"), "Asleep");
  assert.equal(isCalmState("error"), false);
});
