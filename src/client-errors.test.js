// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { clientErrorPayload, configureClientErrors, reportClientError, resetClientErrorsForTest } from "./client-errors.js";

test("each distinct boundary error is sent once, at most ten per page", async () => {
  resetClientErrorsForTest();
  const sent = [];
  configureClientErrors(async (payload) => { sent.push(payload); });
  const error = new TypeError("x is undefined");
  assert.equal(reportClientError(error, { boundary: "view", view: "todos" }), true);
  assert.equal(reportClientError(error, { boundary: "view", view: "todos" }), false);
  for (let index = 0; index < 20; index += 1) reportClientError(new Error(`e${index}`), { boundary: "root" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 10);
  assert.equal(sent[0].message, "x is undefined");
  assert.equal(sent[0].view, "todos");
});

test("a failing sender is swallowed and nothing is sent before configuration", async () => {
  resetClientErrorsForTest();
  assert.equal(reportClientError(new Error("early")), false);
  configureClientErrors(async () => { throw new Error("offline"); });
  assert.equal(reportClientError(new Error("late")), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(clientErrorPayload("plain").message, "plain");
});
