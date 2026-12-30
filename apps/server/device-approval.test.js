// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { APPROVAL_TTL_MS, DeviceApprovals } from "./device-approval.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
function make() {
  const clock = { at: 1_000_000 }; const alerts = [];
  const approvals = new DeviceApprovals({ now: () => clock.at, notify: (entry) => { alerts.push(entry); } });
  const open = (profileId = "alex") => approvals.open({ profileId, device: "Safari · iOS", address: "203.0.113.x", method: "password" });
  return { approvals, open, alerts, clock };
}

test("the whole life of a request looks the same, real or not", async () => {
  const { approvals, open, clock, alerts } = make();
  const real = open(); const fake = open(null); const refused = open("sam");
  await settle();
  approvals.decide({ profileId: "sam", id: approvals.list("sam")[0].id, approve: false });
  for (const item of [real, fake, refused]) {
    assert.deepEqual(Object.keys(item), Object.keys(real));
    assert.equal(item.expiresAt, clock.at + APPROVAL_TTL_MS);
    assert.deepEqual(approvals.collect(item.request), { status: "waiting" });
  }
  clock.at += APPROVAL_TTL_MS;
  for (const item of [real, fake, refused]) assert.deepEqual(approvals.collect(item.request), { status: "expired" });
  assert.equal(alerts.length, 2);
});

test("a flood: three waiting, three alerts an hour, the others look the same", async () => {
  const { approvals, open, alerts, clock } = make();
  const all = [];
  for (let index = 0; index < 30; index += 1) all.push(open());
  await settle();
  assert.equal(approvals.list("alex").length, 3);
  assert.equal(alerts.length, 3);
  for (const item of all) assert.deepEqual(approvals.collect(item.request), { status: "waiting" });
  clock.at += APPROVAL_TTL_MS; open(); await settle();
  assert.equal(alerts.length, 3, "still the same hour");
  assert.equal(approvals.list("alex").length, 1, "but the card is there");
  clock.at += 3_600_000; open(); await settle();
  assert.equal(alerts.length, 4);
});

test("an allowed request that expires, or whose end time is changed, opens nothing", async () => {
  const { approvals, open, clock } = make();
  const item = open(); await settle();
  approvals.decide({ profileId: "alex", id: approvals.list()[0].id, approve: true });
  const [random, at, proof] = item.request.split(".");
  assert.deepEqual(approvals.collect(`${random}.${Number(at) + 1}.${proof}`), { status: "expired" });
  clock.at += APPROVAL_TTL_MS;
  assert.deepEqual(approvals.collect(item.request), { status: "expired" });
  assert.throws(() => approvals.decide({ code: item.code, approve: true }), /no longer waiting/);
  for (const value of [null, "", "x", "..", {}]) assert.equal(approvals.collect(value).status, "expired");
});
