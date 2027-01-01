// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutomationService } from "../automations.js";
import { NotificationGateway } from "../native-push-service.js";
import { CommentService } from "../comments/comment-service.js";
import { TelegramService } from "../telegram/telegram-service.js";
import { createOutgoingHold, HOLD_FILE } from "./outgoing-hold.js";

async function folder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-hold-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("held services start only when the person turns outgoing actions on, and stay on after a restart", async (t) => {
  const dir = await folder(t);
  await fs.writeFile(path.join(dir, HOLD_FILE), JSON.stringify({ since: "2026-12-27T00:00:00.000Z" }));
  const hold = createOutgoingHold(dir);
  const started = [];
  hold.start("automations", () => started.push("automations"));
  hold.start("reminders", () => started.push("reminders"));
  assert.deepEqual(started, []);
  assert.throws(() => hold.assertAllowed(), { code: "outgoing-paused" });
  await hold.release();
  assert.deepEqual(started, ["automations", "reminders"]);
  hold.start("later", () => started.push("later"));
  assert.equal(started.at(-1), "later");
  assert.equal(createOutgoingHold(dir).held(), false);
});

test("a damaged hold file still holds, and one that cannot be read", async (t) => {
  const dir = await folder(t);
  await fs.writeFile(path.join(dir, HOLD_FILE), "{half");
  assert.equal(createOutgoingHold(dir).held(), true);
  await fs.rm(path.join(dir, HOLD_FILE));
  await fs.mkdir(path.join(dir, HOLD_FILE));
  assert.equal(createOutgoingHold(dir).held(), true);
});

test("while held: no comment is published or claimed, no alert sent, no bot started, no automation fired", async (t) => {
  const dir = await folder(t);
  const comments = new CommentService({ file: path.join(dir, "comments.json"), outgoingHeld: () => true });
  await comments.load();
  await assert.rejects(comments.executeServerSend("p1", "c1", { allowedModes: ["auto"] }), /paused since a restore/);
  await assert.rejects(comments.claimCard("p1", "c1"), /paused since a restore/);

  const sent = [];
  const channel = { send: async () => { sent.push("push"); return 1; }, devices: () => [] };
  const push = new NotificationGateway(channel, channel, null, { muted: () => true });
  assert.equal(await push.send({ title: "x" }, "u1"), 0);
  assert.deepEqual(sent, []);

  const telegram = new TelegramService({ dir: path.join(dir, "telegram"), noyauFor: () => null, held: () => true });
  telegram.store.token = () => "1:token";
  assert.equal(telegram.startBot("u1"), null);

  const automations = new AutomationService({ file: path.join(dir, "automations.json"), threads: { start: async () => assert.fail("started") }, outgoingHeld: () => true });
  for (const source of ["schedule", "webhook"]) assert.deepEqual(await automations.fire({ id: "a1" }, { prompt: "p", source }), { status: "paused" });
});

test("a hold that could not be written is still on, and the next call writes it", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hold-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  // The data folder is not there yet: the write fails, as on a full disk.
  const dataDir = path.join(base, "data");
  const hold = createOutgoingHold(dataDir);
  await assert.rejects(hold.engage(), { code: "ENOENT" });
  assert.equal(hold.held(), true, "nothing goes out meanwhile");
  await fs.mkdir(dataDir);
  await hold.engage();
  assert.equal(createOutgoingHold(dataDir).held(), true, "and the next start finds it");
});
