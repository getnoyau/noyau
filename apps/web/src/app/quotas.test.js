// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaAccounts, tightestWindow } from "./quotas.js";

const quotas = {
  codex: { plan: "pro", windows: [{ windowMinutes: 300, remainingPercent: 72 }, { windowMinutes: 10_080, remainingPercent: 58 }] },
  claude: { fiveHour: { remainingPercent: 64 }, sevenDay: { remainingPercent: 81 } },
  antigravity: { windows: [{ windowMinutes: 300, remainingPercent: 90 }] },
};

test("quotaAccounts gives one row per engine account, extra Codex accounts included", () => {
  const rows = quotaAccounts(quotas, { codexAccounts: [{ id: "work", name: "Work", quota: [{ remainingPercent: 12 }] }, { id: "off", name: "Off", connected: false }] });
  assert.deepEqual(rows.map((row) => row.key), ["codex", "codex-work", "claude", "antigravity"]);
  assert.equal(rows.find((row) => row.key === "claude").windows.length, 2);
  assert.equal(rows[0].windows[1].label, "7 j");
});

test("quotaAccounts leaves out engines that are not installed", () => {
  assert.deepEqual(quotaAccounts(quotas, { installed: (provider) => provider !== "antigravity" }).map((row) => row.key), ["codex", "claude"]);
});

test("tightestWindow picks the lowest reading and skips disabled or unknown windows", () => {
  assert.equal(tightestWindow([{ remainingPercent: 72 }, { remainingPercent: 58 }]).remainingPercent, 58);
  assert.equal(tightestWindow([{ remainingPercent: 5, disabled: true }, { remainingPercent: null }, { remainingPercent: 40 }]).remainingPercent, 40);
  assert.equal(tightestWindow([]), null);
  assert.equal(tightestWindow(undefined), null);
});
