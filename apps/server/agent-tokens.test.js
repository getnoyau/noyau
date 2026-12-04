// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentToken, agentTokenSession, isAgentToken } from "./agent-tokens.js";

test("an agent token names exactly one session and cannot be forged or moved to another", () => {
  const token = agentToken("secret-a", "noyau-atlas-1");
  assert.equal(isAgentToken(token), true);
  assert.equal(agentTokenSession("secret-a", token), "noyau-atlas-1");
  assert.equal(agentTokenSession("secret-b", token), null, "other machine key");
  const [, signature] = token.split(".");
  assert.equal(agentTokenSession("secret-a", `nya_noyau-orbit-2.${signature}`), null, "signature of another session");
  assert.equal(agentTokenSession("secret-a", `${token}x`), null);
  assert.equal(agentTokenSession("secret-a", "nya_../../x.abc"), null);
  assert.equal(agentTokenSession("secret-a", "Bearer"), null);
});
