// SPDX-License-Identifier: AGPL-3.0-only
// The command that lends Chrome to a Claude agent, when computer control replaces it and when it does not.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ChromeLock } from "../chrome-profiles.js";
import { closeServer, onTeardown } from "../test-support/teardown.js";
import { agentToolRoutes } from "./agent-tools.js";

const AGENT = "noyau-agent-one";

async function chromeCommand(t, options) {
  const chromeLock = new ChromeLock({ memory: async () => 8000, renderers: async () => 1 });
  const app = express();
  app.use(express.json(), (request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(agentToolRoutes({ chromeLock, sessionOwned: () => true, ensureChromeForAccount: async () => ({ ok: false, reason: "no profile here" }), tmux: { run: async () => ({ stdout: "" }) }, ...options }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  onTeardown(t, () => closeServer(server));
  const call = async (action) => (await fetch(`http://127.0.0.1:${server.address().port}/api/agent-tools/chrome`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ callerSessionId: AGENT, action }) })).json();
  return { call, chromeLock };
}

test("Chrome is not lent to an agent that drives it through the screen, and what it held can still be given back", async (t) => {
  let isReplaced = false;
  const { call, chromeLock } = await chromeCommand(t, { replacesChrome: () => isReplaced, store: { get: () => ({ assistant: "claude" }) } });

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

test("an account on a long-lived sign-in gets the reason at once, without a place in the queue; the usual sign-in keeps Chrome", async (t) => {
  let claudeAccountId = "token-account";
  const { call, chromeLock } = await chromeCommand(t, { lacksChrome: async (accountId) => accountId === "token-account", store: { get: () => ({ assistant: "claude", claudeAccountId }) } });
  const refused = await call("acquire");
  assert.deepEqual([refused.ok, refused.isUnsupported, refused.next.length], [false, true, 1]);
  assert.match(refused.next[0], /long-lived sign-in.*noyau-browser open <url> --chrome/);
  assert.equal(chromeLock.status(AGENT).holder, null);
  assert.equal((await call("release")).ok, true);
  claudeAccountId = "login-account";
  await call("acquire");
  assert.equal(chromeLock.status(AGENT).held, true);
});
