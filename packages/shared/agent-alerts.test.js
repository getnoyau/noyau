// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { attentionAsk } from "./agent-alerts.js";

test("a permission prompt asks for approval, anything else is a question", () => {
  assert.equal(attentionAsk("permission_prompt"), "approval");
  assert.equal(attentionAsk("elicitation_dialog"), "question");
});
