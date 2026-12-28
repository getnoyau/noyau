// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { helperAlerts } from "./helper-alerts.js";
import { systemNotifier } from "./system-notify.js";

const fakeHelper = (answers) => {
  const sent = [];
  const client = {
    request: async (cmd, fields) => {
      sent.push({ cmd, ...fields });
      const answer = answers[cmd];
      if (!answer) throw Object.assign(new Error("Unknown command."), { code: "bad-request" });
      return { result: Array.isArray(answer) ? answer.shift() : answer };
    },
    close: () => {},
  };
  return { sent, helper: helperAlerts({ env: {}, installed: () => true, connect: async () => ({ client }) }) };
};

const mac = (helper) => {
  const commands = [];
  const exec = async (command) => { commands.push(command); return "\"HIDIdleTime\" = 9000000000"; };
  return { commands, notifier: systemNotifier({ platform: "darwin", env: {}, exec, helper }) };
};
const message = { key: "confirm:1", title: "Noyau", body: "Waiting", url: "https://localhost:4242/?a=1" };

test("the helper's notification, idle time and removal are used when it has them", async () => {
  const { sent, helper } = fakeHelper({ notify: { ok: true }, dismiss: { ok: true }, idle: { ms: 1234 } });
  const { commands, notifier } = mac(helper);
  assert.deepEqual(await notifier.notify(message), { ok: true });
  assert.equal(await notifier.idleMs(), 1234);
  await notifier.dismiss("confirm:1");
  assert.deepEqual(commands, []);
  assert.deepEqual(sent, [{ cmd: "notify", ...message, sound: true }, { cmd: "idle" }, { cmd: "dismiss", key: "confirm:1" }]);
});

test("an older helper, or none, leaves the computer's own channels", async () => {
  for (const helper of [fakeHelper({}).helper, helperAlerts({ env: {}, installed: () => false }), null]) {
    const { commands, notifier } = mac(helper);
    assert.deepEqual(await notifier.notify(message), { ok: true });
    assert.equal(await notifier.idleMs(), 9000);
    await notifier.dismiss("confirm:1");
    assert.deepEqual(commands, ["/usr/bin/osascript", "/usr/sbin/ioreg"]);
  }
});

test("notifications refused for Noyau stay refused: no other way around", async () => {
  const { commands, notifier } = mac(fakeHelper({ notify: { ok: false, reason: "denied" } }).helper);
  assert.deepEqual(await notifier.notify(message), { ok: false, reason: "denied" });
  assert.deepEqual(commands, []);
});

test("macOS is asked for notifications on the owner's test only", async () => {
  const undecided = () => [{ ok: false, reason: "notDetermined" }, { ok: true }];
  const quiet = fakeHelper({ notify: undecided(), requestPermissions: {} });
  await mac(quiet.helper).notifier.notify(message);
  assert.deepEqual(quiet.sent.map((item) => item.cmd), ["notify"]);

  const clicked = fakeHelper({ notify: undecided(), requestPermissions: {} });
  const { commands, notifier } = mac(clicked.helper);
  assert.deepEqual(await notifier.notify({ ...message, mayAsk: true }), { ok: true });
  assert.deepEqual(clicked.sent.map((item) => item.cmd), ["notify", "requestPermissions", "notify"]);
  assert.equal(clicked.sent[1].only, "notifications");
  assert.deepEqual(commands, []);
});
