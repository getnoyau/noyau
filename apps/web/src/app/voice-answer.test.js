// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { tr } from "../i18n.js";
import { answerText } from "./voice-answer.js";

test("the card says what happened: busy with or without a wait, a page that did not follow, else the answer", () => {
  assert.equal(answerText({ failed: true, busy: { minutes: 12 } }), tr("voice.busyMinutes", 12));
  assert.equal(answerText({ failed: true, busy: { minutes: null } }), tr("voice.busy"));
  assert.equal(answerText({ failed: true }), tr("voice.couldNotDoThat"));
  assert.equal(answerText({ text: "Open.", opened: { in: "Charts", title: "Calendar", confirmed: true } }), "Open.");
  assert.equal(answerText({ text: "", opened: { in: "Charts", title: "Calendar", confirmed: false, showing: "Overview" } }), tr("voice.openedOther", "Charts", "Overview", "Calendar"));
  assert.equal(answerText({ text: "12 followers.", opened: { in: "Charts", title: "Calendar", confirmed: false } }), `12 followers.\n${tr("voice.openedUnconfirmed", "Charts", "Calendar")}`);
});
