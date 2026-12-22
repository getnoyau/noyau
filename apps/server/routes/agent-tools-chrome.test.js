// SPDX-License-Identifier: AGPL-3.0-only
// The command that lends Chrome to a Claude agent, when computer control replaces it and when it does not.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ChromeLock } from "../chrome-profiles.js";
import { closeServer, onTeardown } from "../test-support/teardown.js";
import { agentToolRoutes } from "./agent-tools.js";

const AGENT = "noyau-agent-one";

test("Chrome is not lent to an agent that drives it through the screen, and what it held can still be given back", async (t) => {
  let isReplaced = false;
  const chromeLock = new ChromeLock({ memory: async () => 8000, renderers: async () => 1 });
  const app = express();
  app.use(express.json(), (request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(agentToolRoutes({
    chromeLock, replacesChrome: () => isReplaced, sessionOwned: () => true, store: { get: () => ({ assistant: "claude" }) },
    ensureChromeForAccount: async () => ({ ok: false, reason: "no profile here" }), tmux: { run: async () => ({ stdout: "" }) },
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  onTeardown(t, () => closeServer(server));
  const call = async (action) => (await fetch(`http://127.0.0.1:${server.address().port}/api/agent-tools/chrome`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ callerSessionId: AGENT, action }) })).json();

  await call("acquire");
  assert.equal(chromeLock.status(AGENT).held, true, "lent as before with the option off");
  isReplaced = true;
  const refused = await call("acquire");
  assert.deepEqual([refused.ok, refused.isReplaced], [false, true]);
  assert.match(refused.next[0], /noyau-browser open <url>/);
  assert.equal((await call("release")).released, true);
  await call("acquire");
  assert.equal(chromeLock.status(AGENT).holder, null);
});
