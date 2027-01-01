// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { accountPlan, signupActions, validateAccountForm, vaultName } from "./social-account.js";

const good = { brand: "Noyau", email: "team@example.com", handles: "getnoyau", bio: "The command center for your AI agents.", tone: "friendly", link: "https://getnoyau.com", avatar: "docs/brand/logo-dark.svg", language: "en" };

test("validateAccountForm keeps clean values, splits the password out and reports each bad field", () => {
  const ok = validateAccountForm({ ...good, password: "a-strong-password-1" });
  assert.equal(ok.ok, true);
  assert.equal(ok.values.password, undefined, "the password never lands in the stored values");
  assert.equal(ok.secrets.password, "a-strong-password-1");
  assert.equal(ok.values.brand, "Noyau");

  const empty = validateAccountForm({});
  assert.deepEqual(Object.keys(empty.errors).sort(), ["brand", "email"]);
  assert.equal(empty.values.tone, "friendly", "defaults fill optional choices");
  assert.equal(empty.values.avatar, "docs/brand/logo-dark.svg");

  const bad = validateAccountForm({ ...good, email: "nope", password: "short", link: "getnoyau.com", avatar: "../secrets.svg", tone: "angry", language: "xx", bio: "b".repeat(501) });
  assert.deepEqual(Object.keys(bad.errors).sort(), ["avatar", "bio", "email", "language", "link", "password", "tone"]);
  assert.equal(bad.ok, false);
  assert.match(validateAccountForm({ ...good, avatar: "logo.exe" }).errors.avatar, /SVG, PNG/);
});

test("vault names follow NETWORK_BRAND and stay valid secret names", () => {
  assert.equal(vaultName("instagram", "Noyau"), "INSTAGRAM_NOYAU");
  assert.equal(vaultName("x", "Café Crème & Co"), "X_CAFE_CREME_CO");
  assert.equal(vaultName("tiktok", ""), "TIKTOK_BRAND");
  assert.ok(vaultName("youtube", "a".repeat(200)).length <= 64);
});

test("the account plan and sign-up actions: the agent handles cookies and terms, captcha and codes go to the founder", () => {
  const plan = accountPlan("youtube", good);
  assert.equal(plan.vaultName, "YOUTUBE_NOYAU");
  assert.equal(plan.profileUrl, "https://www.youtube.com/@getnoyau");
  assert.deepEqual(plan.assets.banner, { width: 2560, height: 1440, safe: { width: 1546, height: 423 }, file: "youtube-banner.png" });
  assert.equal(accountPlan("instagram", good).assets.banner, null);
  assert.throws(() => accountPlan("myspace", good), /Unknown network/);
  const actions = signupActions(plan);
  assert.equal(actions[0].type, "open");
  assert.equal(actions.find((action) => action.type === "secret").name, "YOUTUBE_NOYAU");
  assert.ok(actions.find((action) => action.type === "secret").generate);
  const asks = actions.filter((action) => action.type === "ask").map((action) => action.reason).join(" ");
  assert.match(asks, /captcha/);
  assert.doesNotMatch(asks, /terms/);
  assert.match(asks, /code/);
  assert.deepEqual(actions.filter((action) => ["consent", "terms"].includes(action.type)).map((action) => action.type), ["consent", "terms"]);
  assert.equal(signupActions(plan, { generate: false }).find((action) => action.type === "secret").generate, false);
});
