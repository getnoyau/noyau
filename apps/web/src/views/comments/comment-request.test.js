// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { computerChange, planRequest, requestBody } from "./comment-request.js";

const network = { isOn: false, mode: "copy", dailyMax: 2, ownAnswersOn: false, ownMode: "copy", ownDailyMax: 20 };
const bodyOf = (change, saved = {}) => {
  const numbers = { dailyMax: change.dailyMax ?? 2, ownDailyMax: change.ownDailyMax ?? 20 };
  const plan = planRequest({ network: { ...network, ...saved }, change, isNewAccount: false, ...numbers });
  return { plan, body: requestBody({ plan, handle: "acme", ...numbers }) };
};

test("own-post answers asked alone: what the plugin asked for other people's posts is neither shown nor saved", () => {
  const { plan, body } = bodyOf({ ownAnswersOn: true, ownMode: "auto", isOn: true, mode: "tap", dailyMax: 9 });
  assert.equal(plan.showsOthers, false);
  assert.deepEqual(body, { handle: "acme", ownAnswersOn: true, ownMode: "auto", ownDailyMax: 20, confirmOwnConsent: true });
});

test("comments on other people's posts asked alone: what the plugin asked for own-post answers is not saved", () => {
  const { plan, body } = bodyOf({ isOn: true, mode: "browserAuto", dailyMax: 5, ownAnswersOn: true, ownMode: "tap", ownDailyMax: 90 });
  assert.deepEqual([plan.showsOthers, plan.asksOwn], [true, false]);
  assert.deepEqual(body, { handle: "acme", isOn: true, mode: "browserAuto", dailyMax: 5, confirmRisk: true });
});

test("both asked: both are shown, saved and allowed; nothing asked: only the account", () => {
  const both = bodyOf({ isOn: true, mode: "auto", ownAnswersOn: true, ownMode: "auto" });
  assert.deepEqual([both.plan.asksOthers, both.plan.asksOwn], [true, true]);
  assert.deepEqual(both.body, { handle: "acme", isOn: true, mode: "auto", dailyMax: 2, confirmConsent: true, ownAnswersOn: true, ownMode: "auto", ownDailyMax: 20, confirmOwnConsent: true });
  assert.deepEqual(bodyOf({}).body, { handle: "acme" });
});

test("the computer offered for the answers is asked for the answers only", () => {
  const network = { isOn: false, mode: "copy", dailyMax: 3, ownAnswersOn: true, ownMode: "copy", ownDailyMax: 10 };
  const plan = planRequest({ network, change: computerChange("own"), isNewAccount: false, dailyMax: 3, ownDailyMax: 10 });
  assert.deepEqual([plan.asksOwn, plan.asksOthers, plan.showsOthers], [true, false, false]);
  const body = requestBody({ plan, handle: "acme", dailyMax: 3, ownDailyMax: 10 });
  assert.deepEqual([body.ownMode, body.confirmOwnConsent, "isOn" in body, "mode" in body], ["browserAuto", true, false, false]);
  assert.deepEqual(computerChange("others"), { mode: "browserAuto", isOn: true });
});
