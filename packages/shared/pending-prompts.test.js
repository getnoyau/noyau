// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { pendingAfterRefresh } from "./pending-prompts.js";

test("identical queued messages disappear only as individual transcript entries arrive", () => {
  const pending = [{ text: "oui", existingCount: 0 }, { text: "oui", existingCount: 1 }, { text: "autre", existingCount: 0 }];
  assert.deepEqual(pendingAfterRefresh(pending, []), pending);
  assert.deepEqual(pendingAfterRefresh(pending, [{ direction: "in", text: "oui" }]), pending.slice(1));
  assert.deepEqual(pendingAfterRefresh(pending, [{ direction: "in", text: "oui" }, { direction: "in", text: "oui" }]), pending.slice(2));
});

test("pending and queued messages retain their chronological positions", async () => {
  const { mergePendingTimeline } = await import("./pending-prompts.js");
  const messages = [{ at: 1000, text: "before" }, { at: 5000, text: "after" }];
  const pending = [{ at: 4000, text: "second" }, { at: 2000, text: "first" }];
  assert.deepEqual(mergePendingTimeline(messages, pending).map((entry) => entry.text), ["before", "first", "second", "after"]);
});

test("pending bubble removed once the agent has answered since, even without a recognized ack", () => {
  const sentAt = Date.parse("2026-11-22T17:20:00Z");
  const pending = [{ id: "p", text: "relance tes agents", at: new Date(sentAt).toISOString(), existingCount: 0 }];
  const reply = [{ direction: "out", text: "ok", at: sentAt + 60_000 }];
  assert.equal(pendingAfterRefresh(pending, reply, sentAt + 30_000).length, 1);
  assert.equal(pendingAfterRefresh(pending, reply, sentAt + 180_000).length, 0);
  assert.equal(pendingAfterRefresh(pending, [], sentAt + 180_000).length, 1);
});

test("messages sent during a turn and merged into one transcript entry are all acknowledged", () => {
  const now = Date.parse("2026-11-22T21:51:00Z");
  const pending = [
    { text: "corrige le bug quand j'envoie un message", at: now - 60_000 },
    { text: "et ne mets jamais en veille l'agent Noyau", at: now - 30_000 },
    { text: "chaque message que j'envoie se rajoute", at: now - 10_000 },
  ];
  const merged = { direction: "in", at: now + 10_000, text: pending.map((item) => item.text).join("\n\n\n\n") };
  assert.deepEqual(pendingAfterRefresh(pending, [merged], now + 20_000), []);
});
