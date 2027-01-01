// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { lineDiff, redactSecrets, describeTool } from "./tool-activity.js";

test("secrets masked and diff bounded", () => {
  assert.equal(redactSecrets("API_KEY=abcdef123456 ok"), "API_KEY=[secret redacted] ok"); // gitleaks:allow
  assert.match(redactSecrets("token " + "ghp_" + "abcdefghijklmnopqrstuvwxyz0123"), /\[secret redacted\]/);
  assert.deepEqual(lineDiff("", "a\nb").lines, ["+a", "+b"]);
  assert.equal(describeTool("mcp__notion__search", {}).kind, "mcp");
});
