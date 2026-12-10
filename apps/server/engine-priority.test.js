// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { creationOrder, defaultPriority, orderItems, priorityRank, quotaLeft } from "./engine-priority.js";

const items = [
  { key: "claude:a", engine: "claude", accountId: "a", enabled: true },
  { key: "claude:b", engine: "claude", accountId: "b", enabled: true },
  { key: "codex:primary", engine: "codex", accountId: null, enabled: true },
  { key: "gemini:primary", engine: "gemini", accountId: null, enabled: true },
  { key: "antigravity", engine: "antigravity", accountId: null, enabled: true },
];
const keys = (list) => list.map((item) => item.key);

test("default priority follows the creation order, accounts as listed, other engines last", () => {
  assert.deepEqual(keys(defaultPriority(items)), ["codex:primary", "claude:a", "claude:b", "antigravity", "gemini:primary"]);
  assert.deepEqual(keys(orderItems(items, null)), keys(defaultPriority(items)));
});

test("a saved order wins; subscriptions added since keep their default place after it", () => {
  assert.deepEqual(keys(orderItems(items, ["claude:b", "antigravity", "codex:primary"])), ["claude:b", "antigravity", "codex:primary", "claude:a", "gemini:primary"]);
  const rank = priorityRank(["claude:b", "codex:primary"]);
  assert.equal(rank("claude:b"), 0);
  assert.equal(rank("codex:primary"), 1);
  assert.equal(rank("claude:a"), 2);
  assert.equal(priorityRank(null), null);
});

test("creation rows skip disabled or signed-out subscriptions and add engines with none listed", () => {
  const list = items.map((item) => item.key === "claude:a" ? { ...item, enabled: false } : item.key === "antigravity" ? { ...item, status: "disconnected" } : item);
  assert.equal(creationOrder(list, null), null);
  assert.deepEqual(creationOrder(list, ["claude:a", "claude:b", "codex:primary"]), [
    { engine: "claude", account: "b" }, { engine: "codex", account: "primary" }, { engine: "gemini", account: "primary" },
  ]);
  assert.deepEqual(creationOrder([items[1]], ["claude:b"]), [{ engine: "claude", account: "b" }, "codex", "antigravity"]);
});

test("quota left is the lowest window, unknown as null", () => {
  assert.equal(quotaLeft({ fiveHour: { remainingPercent: 62.4 }, sevenDay: { remainingPercent: 80 } }), 62);
  assert.equal(quotaLeft({ windows: [{ remainingPercent: 0 }, { remainingPercent: 40 }] }), 0);
  assert.equal(quotaLeft({ windows: [] }), null);
  assert.equal(quotaLeft(null), null);
});
