// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { KnownDevices } from "./known-device.js";
import { createSignInGate } from "./sign-in-gate.js";
import { removeTempDir } from "./test-support/teardown.js";

async function gateFor(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-gate-"));
  t.after(() => removeTempDir(dir));
  let at = Date.now(); let count = 0;
  const devices = new KnownDevices({ file: path.join(dir, "known-devices.json"), secret: "secret", now: () => at });
  await devices.load();
  const told = [];
  const gate = createSignInGate({
    devices, approvals: { cancel() {} }, loginSessions: { create: async (profileId, session) => ({ id: `s${count += 1}`, profileId, ...session }) }, credentials: [],
    fromInternet: () => true, isEnabled: () => true, addressOf: () => "203.0.113.9", now: () => at, notify: (_profileId, entry, options) => { told.push([entry.title, options.push]); },
  });
  const enter = async (input) => { const { deviceId } = await gate.enter({ headers: {} }, null, "sam", { method: "password", ...input }); await new Promise((resolve) => setImmediate(resolve)); return deviceId; };
  return { gate, enter, told, advance: (ms) => { at += ms; } };
}

test("an approval rings only when the device that gave it is new itself", async (t) => {
  const { enter, told, advance } = await gateFor(t);
  const first = await enter({});
  advance(25 * 3_600_000);
  told.length = 0;
  const second = await enter({ approvedBy: first });
  assert.deepEqual(told, [["New device signed in", false]], "the owner has just allowed it: kept in the inbox");
  told.length = 0;
  await enter({ approvedBy: second });
  assert.deepEqual(told, [["New device signed in", true]], "a new device let another one in: it rings");
});
