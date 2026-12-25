// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { tr } from "../i18n.js";
import { antigravityNotice, providerQuota, quotaAccounts, tightestWindow } from "./quotas.js";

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

const pool = (family, short, week) => [{ family, label: "5 h", windowMinutes: 300, remainingPercent: short }, { family, label: "7 j", windowMinutes: 10_080, remainingPercent: week }];
const twoPools = { families: [...pool("Gemini Models", 67, 86), ...pool("Claude and GPT models", 100, 93)] };

test("the Antigravity card shows the Gemini windows, without a second line about the other pool", () => {
  for (const defaultModel of [null, "Claude Opus 5.5 (Medium)", "Gemini Neon (High)"]) {
    const antigravity = { ...twoPools, defaultModel };
    const row = quotaAccounts({ antigravity }).find((item) => item.key === "antigravity");
    assert.deepEqual(row.windows.map(({ label, remainingPercent }) => [label, remainingPercent]), [["5 h", 67], ["7 j", 86]]);
    assert.equal(row.notice, "");
    assert.equal(providerQuota({ antigravity }, "antigravity").percent, 67);
  }
});

test("a spent Gemini week is shown as 0 % with the pause of its 5 h window", () => {
  const antigravity = { families: [weekly(0), ...pool("Claude and GPT models", 100, 100)].map((item) => ({ family: "Gemini Models", ...item })), disabledFamilies: [{ family: "Gemini Models", ...pausedWindow }] };
  const row = quotaAccounts({ antigravity }).find((item) => item.key === "antigravity");
  assert.deepEqual(row.windows.map((item) => item.remainingPercent), [0]);
  assert.equal(row.notice, tr("app.antigravityPaused"));
});

test("a paused Claude and GPT window says nothing on the Gemini card", () => {
  assert.equal(antigravityNotice({ ...twoPools, disabledFamilies: [{ family: "Claude and GPT models", ...pausedWindow }] }), "");
});
