// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TmuxController } from "../apps/server/tmux.js";

const id = "noyau-jeton1";

async function fixture(t, entry = {}, { live = [] } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tmux-env-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const data = { [id]: { cwd: directory, assistant: "claude", ...entry } };
  const store = { get: (key) => data[key] || null, all: () => data, async set(key, value) { data[key] = value; }, async setMany() {}, async remove(key) { delete data[key]; } };
  const tokens = { current: "TOKEN-old" };
  const controller = new TmuxController({ store, workspaceRoot: directory, agentToken: (session) => `${tokens.current}.${session}`, agentEnv: { NOYAU_URL: "http://127.0.0.1:4242" } });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  controller.list = async () => live;
  controller.waitReady = async () => true;
  return { controller, commands, tokens, store, directory };
}
const sessionEnv = (commands, session) => Object.fromEntries(commands.filter((args) => args[0] === "set-environment" && args[2] === `=${session}`).map((args) => [args[3], args[4]]));
const paneEnv = (args) => Object.fromEntries(args.flatMap((value, index) => (args[index - 1] === "-e" ? [value.split(/=(.*)/s).slice(0, 2)] : [])));

test("restart: respawn-pane gets the fresh token and the tmux session environment follows", async (t) => {
  const { controller, commands, tokens, store } = await fixture(t);
  tokens.current = "TOKEN-fresh";
  await controller.restartAgent({ id, assistant: "claude", cwd: store.get(id).cwd, threadId: "conv-1" });
  const respawn = commands.findLast((args) => args[0] === "respawn-pane");
  assert.equal(paneEnv(respawn).NOYAU_AGENT_TOKEN, `TOKEN-fresh.${id}`);
  assert.deepEqual(sessionEnv(commands, id), { NOYAU_SESSION_ID: id, NOYAU_URL: "http://127.0.0.1:4242", NOYAU_AGENT_TOKEN: `TOKEN-fresh.${id}` });
  // The session update comes after the pane is relaunched, never before.
  assert.ok(commands.indexOf(respawn) < commands.findIndex((args) => args[0] === "set-environment"));
});

test("hibernation wake: the agent wakes with a fresh token in its pane and its session", async (t) => {
  const { controller, commands, tokens, store } = await fixture(t, { agentSessionId: "conv-2" });
  await controller.hibernate(id);
  assert.ok(store.get(id).hibernatedAt);
  // Token rotated while the agent slept (server restarted with a new secret).
  tokens.current = "TOKEN-fresh";
  controller.wake = (session) => controller.restartAgent({ id: session, assistant: "claude", cwd: store.get(session).cwd, threadId: store.get(session).agentSessionId });
  assert.equal(await controller.wakeIfAsleep(id), true);
  assert.equal(store.get(id).hibernatedAt, null);
  const respawn = commands.findLast((args) => args[0] === "respawn-pane");
  assert.equal(paneEnv(respawn).NOYAU_AGENT_TOKEN, `TOKEN-fresh.${id}`);
  assert.equal(sessionEnv(commands, id).NOYAU_AGENT_TOKEN, `TOKEN-fresh.${id}`);
});

test("respawns that carry no agent variables (sleep screen) leave the session environment alone", async (t) => {
  const { controller, commands } = await fixture(t);
  await controller.hibernate(id);
  assert.deepEqual(commands.filter((args) => args[0] === "set-environment"), []);
});

test("startup: every live Noyau session gets the fresh token, foreign sessions are left out", async (t) => {
  const { controller, commands, tokens } = await fixture(t, {}, { live: [{ id }, { id: "perso" }] });
  tokens.current = "TOKEN-fresh";
  assert.deepEqual(await controller.refreshSessionEnvs(), { refreshed: 1, failed: 0 });
  assert.equal(sessionEnv(commands, id).NOYAU_AGENT_TOKEN, `TOKEN-fresh.${id}`);
  assert.deepEqual(sessionEnv(commands, "perso"), {});
});

test("a failed session update is counted and logged without the token", async (t) => {
  const { controller } = await fixture(t, {}, { live: [{ id }] });
  controller.run = async () => { throw new Error("tmux set-environment failed: no such session"); };
  const warnings = [];
  t.mock.method(console, "warn", (line) => warnings.push(line));
  assert.deepEqual(await controller.refreshSessionEnvs(), { refreshed: 0, failed: 1 });
  assert.equal(warnings.length, 1);
  assert.ok(!warnings[0].includes("TOKEN"));
});
