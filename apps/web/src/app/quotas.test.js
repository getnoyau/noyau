// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { tr } from "../i18n.js";
import { antigravityNotice, quotaAccounts, tightestWindow } from "./quotas.js";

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

const pool = (family, short, week) => [{ family, label: "5 h", windowMinutes: 300, remainingPercent: short }, { family, label: "7 j", windowMinutes: 10_080, remainingPercent: week }];

test("a spent Gemini week is shown as 0 % with the pause of its 5 h window", () => {
  const antigravity = { families: [weekly(0), ...pool("Claude and GPT models", 100, 100)].map((item) => ({ family: "Gemini Models", ...item })), disabledFamilies: [{ family: "Gemini Models", ...pausedWindow }] };
  const row = quotaAccounts({ antigravity }).find((item) => item.key === "antigravity");
  assert.deepEqual(row.windows.map((item) => item.remainingPercent), [0]);
  assert.equal(row.notice, tr("app.antigravityPaused"));
});
