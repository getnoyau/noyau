// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CommentService } from "./comment-service.js";

async function start(t, deps = {}, senders = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-check-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-26T09:00:00Z") };
  const comments = new CommentService({ file: path.join(dir, "comments.json"), senders, now: () => clock.now, deps: { runStatus: () => "active", chromeWay: () => "extension", ...deps } });
  await comments.load();
  return { comments, clock };
}
const setupOf = (comments, network) => comments.view("p1").networks.find((item) => item.id === network).setup;
const sees = (seen, outcome = "match", inSwitcher = false) => async () => ({ outcome, seen, inSwitcher });

test("the account read in Chrome makes the network ready, and another account takes that away", async (t) => {
  const deps = { checkAccount: sees("Acme") };
  const { comments } = await start(t, deps);
  await comments.setNetwork("p1", "instagram", { isOn: true, handle: "@acme", mode: "browserAuto", confirmRisk: true });
  assert.equal(setupOf(comments, "instagram").code, "neverChecked");
  const { check, view } = await comments.checkNetwork("p1", "instagram");
  assert.deepEqual(check, { outcome: "match", seen: "Acme", inSwitcher: false });
  assert.equal(view.networks.find((item) => item.id === "instagram").setup.state, "ready");
  comments.deps.checkAccount = sees("other", "otherAccount");
  await comments.checkNetwork("p1", "instagram");
  assert.equal(setupOf(comments, "instagram").code, "otherAccount");
  comments.deps.checkAccount = sees("", "signedOut");
  await comments.checkNetwork("p1", "instagram");
  assert.equal(setupOf(comments, "instagram").code, "signedOut");
});
