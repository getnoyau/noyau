// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { closeServer } from "../test-support/teardown.js";
import { summarizeCall } from "../tool-activity.js";
import { sessionPromptRoutes } from "./session-prompts.js";

const screen = (command, purpose) => ["─".repeat(80), " Bash command", "", `   ${command}`, `   ${purpose}`, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"].join("\n");
const call = (id, command, detail) => ({ id, kind: "command", name: "Bash", command, detail, status: "running" });

async function serve(t) {
  const state = { pane: screen("npm test", "Run the tests"), calls: [call("a", "npm test", "Run the tests"), call("b", "rm -rf ./orders", "Run the tests")], sent: [] };
  const tmux = { capture: async () => state.pane, captureVisible: async () => state.pane, invalidateReads() {}, sendKeys: async (id, keys) => { state.sent.push(keys); } };
  const app = express();
  app.use(express.json(), (request, response, next) => { request.profile = { id: "alex" }; next(); });
  app.use(sessionPromptRoutes({ promptWatcher: {}, sessionOwned: () => true, sessionVisible: () => true, sessionWritable: () => true, store: new Map(), tmux, toolCalls: async () => state.calls }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => { server.once("listening", resolve); });
  t.after(() => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}/api/sessions/noyau-agent-a1`;
  const read = async () => (await (await fetch(`${base}/prompt`)).json()).prompt;
  const answer = async (body) => (await fetch(`${base}/prompt-answer`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status;
  return { state, read, answer };
}
const yes = (prompt) => ({ fingerprint: prompt.fingerprint, asked: prompt.asked?.key, option: 1, labels: prompt.options.map((option) => option.label) });

test("a yes read for one command never allows the next one, whose choices have the same names", async (t) => {
  const { state, read, answer } = await serve(t);
  const shown = await read();
  state.pane = screen("rm -rf ./orders", "Run the tests");
  assert.equal(await answer(yes(shown)), 409);
  // A client that does not know what is asked about is held to the same rule.
  assert.equal(await answer({ ...yes(shown), asked: undefined }), 409);
  assert.deepEqual(state.sent, []);
  assert.equal(await answer(yes(await read())), 200);
  assert.deepEqual(state.sent, [[{ key: "Enter" }]]);
});

test("the open permission carries the exact command, apart from the agent's words", async (t) => {
  const { read } = await serve(t);
  const { asked } = await read();
  assert.deepEqual([asked?.text, asked?.purpose], ["npm test", "Run the tests"]);
});

test("a question whose choices are unchanged still takes its answer once wrapped again", async (t) => {
  const { state, read, answer } = await serve(t);
  state.pane = "Which colour?\n❯ 1. Red\n  2. Blue\nEnter to select · Esc to cancel\n";
  const shown = await read();
  assert.equal(await answer({ ...yes(shown), fingerprint: "older" }), 200);
});

test("an allowed command runs from the answer, not from the question", async (t) => {
  const { state, read, answer } = await serve(t);
  state.calls = [{ ...call("allowed", "npm test", "Run the tests"), at: Date.now() - 600_000 }];
  assert.equal(await answer(yes(await read())), 200);
  assert.ok(Date.now() - summarizeCall(state.calls[0]).startedAt < 5_000);
});
