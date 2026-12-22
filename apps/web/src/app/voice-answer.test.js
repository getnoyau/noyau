// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { tr } from "../i18n.js";
import { answerText } from "./voice-answer.js";

test("the card says what happened: busy with or without a wait, a page that did not follow, else the answer", () => {
  assert.match(answerText({ failed: true, busy: { minutes: 12 } }), /busy.*12 min/);
  assert.match(answerText({ failed: true, busy: { minutes: null } }), /busy.*few minutes/);
  assert.equal(answerText({ failed: true }), tr("voice.couldNotDoThat"));
  assert.equal(answerText({ text: "Open.", opened: { in: "Charts", title: "Calendar", confirmed: true } }), "Open.");
  assert.match(answerText({ text: "", opened: { in: "Charts", title: "Calendar", confirmed: false, showing: "Overview" } }), /^Charts opened on “Overview”, not on “Calendar”/);
  assert.match(answerText({ text: "12 followers.", opened: { in: "Charts", title: "Calendar", confirmed: false } }), /^12 followers\.\nCharts opened, but/);
});
