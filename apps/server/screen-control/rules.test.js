// SPDX-License-Identifier: AGPL-3.0-only
// Every brief says the same thing about what the agent may accept, and never gives the mode away as if it were on.
import test from "node:test";
import assert from "node:assert/strict";
import { CHROME_RULES, CONSENT_RULE } from "../playbooks.js";
import { SCREEN_BROWSER_RULES } from "../playbook-browser.js";
import { AUTONOMY_EXCEPTION, SCREEN_RULES } from "./rules.js";

test("Full autonomy is one conditional rule, with what stays the founder's in every mode", () => {
  assert.match(SCREEN_RULES, /When status says unattended \(Full autonomy\), and only while it does/);
  assert.match(SCREEN_RULES, /confirm accept ".*--intent accept, and list all of it in your report/);
  assert.match(SCREEN_RULES, /fill-secret from this project's vault/);
  assert.match(SCREEN_RULES, /then ask once for all that is left/);
  assert.match(SCREEN_RULES, /Captchas, bot checks, SMS, phone, face or ID checks, payments, the master password and the session password stay theirs in every mode/);
  assert.match(SCREEN_RULES, /never adds an account, a right or a key/);
  assert.equal(SCREEN_BROWSER_RULES.split("When status says unattended").length, 2, "said once in a brief");
  assert.ok(CONSENT_RULE.endsWith(AUTONOMY_EXCEPTION));
  assert.match(AUTONOMY_EXCEPTION, /while noyau-screen status says unattended/);
  for (const text of [SCREEN_RULES, CONSENT_RULE, CHROME_RULES]) assert.doesNotMatch(text, /undefined|\\"/);
});
