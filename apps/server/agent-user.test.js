// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentUserStatus, parseAgentUserConfig, resolveAgentUser } from "./agent-user.js";

const CONFIG = { version: 1, user: "noyau-agent", uid: 991, home: "/var/lib/noyau-agent", noyauUser: "lea", noyauUid: 1000, tmuxSocket: "/run/noyau-agent/tmux.sock", runnerSocket: "/run/noyau-agent/runner.sock", enabledAt: "2026-12-01T00:00:00Z" };
const reader = (value) => async () => { if (value instanceof Error) throw value; return typeof value === "string" ? value : JSON.stringify(value); };
const missing = Object.assign(new Error("missing"), { code: "ENOENT" });

test("the configuration is strictly checked", () => {
  assert.equal(parseAgentUserConfig(JSON.stringify(CONFIG)).runDir, "/run/noyau-agent");
  for (const bad of [{ ...CONFIG, version: 2 }, { ...CONFIG, uid: 1000 }, { ...CONFIG, user: "Bad User" }, { ...CONFIG, tmuxSocket: "run/x" }, { ...CONFIG, home: "/var/../etc" }, { ...CONFIG, uid: 0 }]) {
    assert.throws(() => parseAgentUserConfig(JSON.stringify(bad)), /Invalid/);
  }
  assert.throws(() => parseAgentUserConfig("{"), /Could not read the agent user configuration/);
});

test("off unless configured for this Noyau; a broken configuration fails closed", async () => {
  assert.equal((await resolveAgentUser({ readFile: reader(missing), uid: 1000, env: {} })).mode, "off");
  assert.equal((await resolveAgentUser({ readFile: reader(CONFIG), uid: 1000, env: {} })).mode, "isolated");
  assert.equal((await resolveAgentUser({ readFile: reader(CONFIG), uid: 1000, env: { NOYAU_AGENT_USER: "0" } })).reason, "forced-off");
  assert.equal((await resolveAgentUser({ readFile: reader(CONFIG), uid: 1001, env: {} })).reason, "other-user");
  assert.equal((await resolveAgentUser({ readFile: reader({ ...CONFIG, enabled: false }), uid: 1000, env: {} })).reason, "disabled");
  assert.equal((await resolveAgentUser({ readFile: reader("not json"), uid: 1000, env: {} })).mode, "error");
  assert.equal((await resolveAgentUser({ readFile: reader(Object.assign(new Error("denied"), { code: "EACCES" })), uid: 1000, env: {} })).mode, "error");
});

test("status checks the runner's uid and the tmux server", async () => {
  const resolved = await resolveAgentUser({ readFile: reader(CONFIG), uid: 1000, env: {} });
  const ok = await agentUserStatus(resolved, { call: async () => ({ uid: 991, user: "noyau-agent" }), tmuxCheck: async () => {}, uid: 1000 });
  assert.equal(ok.active, true);
  assert.equal(ok.user, "noyau-agent");
  const impostor = await agentUserStatus(resolved, { call: async () => ({ uid: 1000 }), tmuxCheck: async () => {}, uid: 1000 });
  assert.equal(impostor.active, false);
  const down = await agentUserStatus(resolved, { call: async () => { throw new Error("ECONNREFUSED"); }, uid: 1000 });
  assert.equal(down.runner, false);
  const off = await agentUserStatus(await resolveAgentUser({ readFile: reader(missing), uid: 1000, env: {} }), { uid: 1000 });
  assert.deepEqual([off.mode, off.active], ["off", false]);
});
