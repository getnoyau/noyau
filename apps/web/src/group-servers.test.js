// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { findActive, followGroup, rememberGroups, serverGroups } from "./group-servers.js";
import { knownServers, rememberServer } from "./known-servers.js";

const memory = () => { const items = new Map(); return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)), removeItem: (key) => items.delete(key) }; };
const DESK = "https://192.168.1.10:4243";
const LAPTOP = "https://192.168.1.11:4243";
const MINI = "https://192.168.1.12:4243";
const member = (id, host, role = "takeover") => ({ id, name: id, pin: `pin-${id}`, role, addresses: [{ host, port: 4243 }] });
const answer = ({ self = "desk", activeId = "desk", epoch = 1, standby = false } = {}) => ({ groups: [{ groupId: "g", epoch, self, activeId, standby, members: [member("desk", "192.168.1.10"), member("laptop", "192.168.1.11"), member("nas", "192.168.1.13", "keep"), member("mini", "192.168.1.12")] }] });

function phone() {
  const storage = memory();
  rememberServer(DESK, { name: "desk" }, storage);
  rememberGroups(DESK, answer(), storage);
  return storage;
}

test("the phone remembers the computers that may take over, never one that only keeps a copy", () => {
  const storage = phone();
  assert.deepEqual(knownServers(storage).map((server) => server.origin), [DESK, MINI, LAPTOP]);
  assert.deepEqual(serverGroups(storage)[0].members.map((item) => item.id), ["desk", "laptop", "mini"]);
  rememberGroups(DESK, answer({ epoch: 3, activeId: "mini" }), storage);
  rememberGroups(DESK, answer({ epoch: 2 }), storage);
  assert.equal(serverGroups(storage)[0].epoch, 3);
});

test("the active member is the one that says so at the highest epoch, over its listed certificate", async () => {
  const storage = phone();
  const trusted = [];
  const answers = { [LAPTOP]: answer({ self: "laptop", activeId: "laptop", epoch: 2 }), [MINI]: answer({ self: "mini", activeId: "mini", epoch: 3 }) };
  const found = await findActive(DESK, { storage, token: "t", trust: async (origin, pin) => trusted.push([origin, pin]), ask: async (origin, token) => (assert.equal(token, "t"), answers[origin]) });
  assert.equal(found, MINI);
  assert.deepEqual(trusted.sort(), [[LAPTOP, "pin-laptop"], [MINI, "pin-mini"]]);
});

test("another certificate, a computer on its own data, a standby or a refused session is not followed", async () => {
  const storage = phone();
  let asked = 0;
  assert.equal(await findActive(DESK, { storage, token: "t", trust: async () => { throw new Error("certificate"); }, ask: async () => { asked++; } }), null);
  assert.equal(asked, 0);
  const trust = async () => {};
  for (const reply of [answer({ self: "laptop" }), answer({ self: "laptop", activeId: "laptop", standby: true }), null]) {
    assert.equal(await findActive(DESK, { storage, token: "t", trust, ask: async () => reply }), null);
  }
  assert.equal(await findActive(DESK, { storage, token: null, trust, ask: async () => assert.fail("no session to offer") }), null);
});

test("the phone stays on a computer that answers, and moves from one that is away or on standby", async () => {
  const storage = phone();
  const options = { storage, server: DESK, token: "t", trust: async () => {}, ask: async (origin) => (origin === LAPTOP ? answer({ self: "laptop", activeId: "laptop", epoch: 2 }) : null) };
  assert.equal(await followGroup({ ...options, lost: false, read: async () => answer() }), null);
  assert.equal(await followGroup({ ...options, lost: true, read: async () => assert.fail("away") }), LAPTOP);
  assert.equal(await followGroup({ ...options, lost: false, read: async () => answer({ activeId: "laptop", standby: true, epoch: 2 }) }), LAPTOP);
});
