// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { connectorAccess, GOOGLE_TOOL_PARAMS, GOOGLE_TOOLS, wantedGoogleScopes } from "./google-connectors.js";

const SCOPE = "https://www.googleapis.com/auth/";

test("read-only scopes by default, write scopes only where the member allows writes", () => {
  assert.deepEqual(wantedGoogleScopes({ gmail: { enabled: true }, calendar: { enabled: false, write: true }, drive: { enabled: true, write: true } }),
    ["openid", "email", `${SCOPE}gmail.readonly`, `${SCOPE}drive.readonly`, `${SCOPE}drive.file`]);
  assert.deepEqual(connectorAccess("drive", [`${SCOPE}drive.file`]), { read: false, write: true }, "drive.file alone does not read the whole drive");
});

test("every tool has its parameters, and every write is either a draft or approved first", () => {
  for (const tool of GOOGLE_TOOLS) {
    assert.ok(GOOGLE_TOOL_PARAMS[tool.name], tool.name);
    if (tool.write && tool.name !== "gmail_draft") assert.equal(tool.approval, true, tool.name);
    if (!tool.write) assert.equal(tool.approval, false, tool.name);
  }
});
