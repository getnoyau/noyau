// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { tr } from "../i18n.js";
import { antigravityNotice, quotaAccounts, tightestWindow } from "./quotas.js";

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

const pausedWindow = { label: "5 h", windowMinutes: 300, disabled: true };
const weekly = (remainingPercent, resetsAt = null) => ({ label: "7 j", windowMinutes: 10_080, remainingPercent, resetsAt });

test("a 5 h window paused by the weekly limit becomes a notice, not a disabled window", () => {
  const antigravity = { windows: [weekly(0, "2026-12-12T23:18:04.000Z")], unavailableWindows: [pausedWindow] };
  const row = quotaAccounts({ antigravity }).find((item) => item.key === "antigravity");
  assert.deepEqual(row.windows, antigravity.windows);
  assert.ok(row.notice);
  const texts = [antigravityNotice(antigravity), antigravityNotice({ ...antigravity, windows: [weekly(0)] }), antigravityNotice({ ...antigravity, windows: [weekly(40)] })];
  assert.equal(new Set(texts).size, 3);
});

test("the Antigravity notice flags a reading older than an hour and stays empty otherwise", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  assert.equal(antigravityNotice({ windows: [weekly(80)], updatedAt: "2026-12-13T11:56:00Z" }, now), "");
  assert.ok(antigravityNotice({ windows: [weekly(80)], updatedAt: "2026-12-13T10:30:00Z" }, now));
  assert.equal(antigravityNotice(null, now), "");
});

test("Gemini exhaustion is secondary to funded Claude windows", () => {
  const antigravity = { families: [{ family: "Gemini Models", windowMinutes: 10080, remainingPercent: 0 }, { family: "Claude and GPT models", windowMinutes: 300, remainingPercent: 100 }] };
  const row = quotaAccounts({ antigravity }).find((item) => item.key === "antigravity");
  assert.equal(row.windows[0].remainingPercent, 100);
  assert.equal(row.notice, tr("app.geminiWeeklySpent"));
});

test("a spent Gemini week with its 5 h window paused names the weekly renewal, not the 5 h window", () => {
  const notice = antigravityNotice({
    families: [{ family: "Gemini Models", label: "7 j", windowMinutes: 10080, remainingPercent: 0, resetsAt: "2026-12-19T23:18:04Z" }, { family: "Claude and GPT models", label: "5 h", windowMinutes: 300, remainingPercent: 100 }, { family: "Claude and GPT models", label: "7 j", windowMinutes: 10080, remainingPercent: 100 }],
    disabledFamilies: [{ family: "Gemini Models", label: "5 h", windowMinutes: 300, disabled: true }],
  });
  assert.ok(notice.startsWith(tr("app.geminiWeeklySpent").slice(0, -1)));
  assert.ok(!notice.includes("5 h"));
});

test("a paused Claude and GPT window is still announced next to the Gemini line", () => {
  const notice = antigravityNotice({
    families: [{ family: "Gemini Models", label: "7 j", windowMinutes: 10080, remainingPercent: 40 }, { family: "Claude and GPT models", label: "7 j", windowMinutes: 10080, remainingPercent: 0 }],
    disabledFamilies: [{ family: "Claude and GPT models", label: "5 h", windowMinutes: 300, disabled: true }],
  });
  assert.ok(notice.startsWith(`${tr("app.antigravityPaused")} Gemini: `));
  assert.match(notice, /40%$/);
});
