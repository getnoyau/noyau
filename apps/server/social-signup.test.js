// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { accountPlan, signupActions } from "../../packages/shared/social-account.js";
import { findControl, runSignup } from "./social-signup.js";

const values = { brand: "Noyau", email: "team@example.com", handles: "getnoyau", bio: "Agents.", link: "https://getnoyau.com", avatar: "logo.svg", language: "en" };
const CONTROLS = [
  { tag: "input", type: "email", label: "E-mail address", selector: "#email" },
  { tag: "input", type: "text", label: "Full name", selector: "#name" },
  { tag: "input", type: "text", label: "Username", selector: "#username" },
  { tag: "input", type: "password", label: "Password", selector: "#password" },
  { tag: "button", type: "submit", label: "Sign up", selector: "#submit" },
];

function fakeDriver({ controls = CONTROLS, asks = [] } = {}) {
  const calls = [];
  const outcomes = [...asks];
  return {
    calls,
    open: async (url) => calls.push(["open", url]),
    controls: async () => controls,
    type: async (selector, text) => calls.push(["type", selector, text]),
    click: async (selector) => calls.push(["click", selector]),
    fillSecret: async (input) => calls.push(["secret", input]),
    ask: async (reason) => { calls.push(["ask", reason]); return outcomes.shift() || { status: "done" }; },
  };
}

test("findControl matches fields by label and type, never a password box for a text field", () => {
  assert.equal(findControl(CONTROLS, { type: "fill", match: "e-?mail" }).selector, "#email");
  assert.equal(findControl(CONTROLS, { type: "secret", match: "password" }).selector, "#password");
  assert.equal(findControl(CONTROLS, { type: "submit", match: "sign ?up" }).selector, "#submit");
  assert.equal(findControl([{ tag: "input", type: "password", label: "Password e-mail", selector: "#p" }], { type: "fill", match: "e-?mail" }), null);
});

test("an assisted sign-up fills the form, types the password server-side and waits on the founder", async () => {
  const plan = accountPlan("instagram", values);
  const driver = fakeDriver();
  const result = await runSignup(signupActions(plan), driver, { plan });
  assert.equal(result.ok, true);
  assert.deepEqual(driver.calls.filter(([kind]) => kind === "type"), [["type", "#email", "team@example.com"], ["type", "#name", "Noyau"], ["type", "#username", "getnoyau"]]);
  const secret = driver.calls.find(([kind]) => kind === "secret")[1];
  assert.deepEqual({ name: secret.name, generate: secret.generate, selector: secret.selector }, { name: "INSTAGRAM_NOYAU", generate: true, selector: "#password" });
  const asks = driver.calls.filter(([kind]) => kind === "ask");
  assert.equal(asks.length, 1, "the founder only steps in once, for the captcha and the code");
  assert.match(asks[0][1], /captcha.*code/);
  assert.doesNotMatch(asks[0][1], /terms/);
  assert.ok(driver.calls.findIndex(([kind]) => kind === "ask") > driver.calls.findIndex(([kind]) => kind === "click"), "the form is sent before the founder is asked");
  assert.ok(!JSON.stringify(result).includes("password\":\""), "no secret value in the result");
});
