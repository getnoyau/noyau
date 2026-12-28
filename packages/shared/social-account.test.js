// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { accountPlan, ACCOUNT_FORM, fitText, handleCandidates, isFinishedAsset, NETWORKS, prefillAccount, signupActions, validateAccountForm, validHandle, vaultName } from "./social-account.js";

const good = { brand: "Noyau", email: "team@example.com", handles: "getnoyau", bio: "The command center for your AI agents.", tone: "friendly", link: "https://getnoyau.com", avatar: "docs/brand/logo-dark.svg", language: "en" };

test("the form asks the project first-hand facts, with e-mail and brand required and the password optional", () => {
  assert.deepEqual(ACCOUNT_FORM.map((field) => field.id), ["brand", "email", "account", "password", "handles", "bio", "tone", "link", "avatar", "banner", "language"]);
  assert.deepEqual(ACCOUNT_FORM.filter((field) => field.required).map((field) => field.id), ["brand", "email"]);
  assert.equal(ACCOUNT_FORM.find((field) => field.id === "password").type, "secret");
});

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

test("handle candidates respect each network's rules, wishes first", () => {
  assert.deepEqual(handleCandidates("instagram", { brand: "Noyau", handles: "@GetNoyau, no yau" }).slice(0, 3), ["getnoyau", "no.yau", "noyau"]);
  assert.ok(handleCandidates("x", { brand: "Noyau HQ" }).every((handle) => validHandle("x", handle)));
  assert.ok(handleCandidates("x", { brand: "Noyau" }).every((handle) => handle.length >= 5 && handle.length <= 15 && !handle.includes(".")));
  assert.equal(validHandle("instagram", "a..b"), false);
  assert.equal(validHandle("instagram", ".abc"), false);
  assert.equal(validHandle("tiktok", "abc."), false);
  assert.equal(validHandle("youtube", "ab"), false);
  assert.equal(validHandle("x", "abcd"), false);
  assert.equal(validHandle("x", "abcde"), true);
  assert.deepEqual(handleCandidates("mastodon", { brand: "x" }), []);
});

test("bios fit each network's limit at a word boundary", () => {
  const long = "Noyau runs your AI agents from one place, with missions, playbooks and a vault, on your own machine and your phone.";
  for (const network of Object.keys(NETWORKS)) assert.ok(fitText(long, NETWORKS[network].bioMax).length <= NETWORKS[network].bioMax);
  const tiktok = fitText(long, NETWORKS.tiktok.bioMax);
  assert.match(tiktok, /…$/);
  assert.ok(long.startsWith(tiktok.slice(0, -1)), "cut, not rewritten");
  assert.equal(fitText("short", 80), "short");
});

test("prefill proposes Noyau's preset on the Noyau project, never an e-mail address", () => {
  const noyau = prefillAccount({ name: "Noyau", description: "ignored" });
  assert.equal(noyau.brand, "Noyau");
  assert.equal(noyau.link, "https://getnoyau.com");
  assert.equal(noyau.avatar, "docs/brand/logo-dark.svg");
  assert.equal(noyau.email, "");
  const other = prefillAccount({ name: "Acme", url: "https://acme.test", description: "Rockets for everyone.", logo: "public/logo.svg" }, { language: "fr" });
  assert.deepEqual({ brand: other.brand, link: other.link, bio: other.bio, avatar: other.avatar, language: other.language, email: other.email }, { brand: "Acme", link: "https://acme.test", bio: "Rockets for everyone.", avatar: "public/logo.svg", language: "fr", email: "" });
  assert.equal(validateAccountForm({ ...other, email: "a@acme.test" }).ok, true, "a prefilled form only needs the e-mail");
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

test("Facebook and LinkedIn pages: their handle rules, sizes, and a page creation the founder signs in to", () => {
  assert.deepEqual(handleCandidates("linkedin", { brand: "Acme Rockets" }).slice(0, 3), ["acmerockets", "getacmerockets", "acmerocketsapp"]);
  assert.ok(handleCandidates("linkedin", { brand: "Acme", handles: "acme rockets" }).includes("acme-rockets"));
  assert.equal(validHandle("facebook", "acme_rockets"), false);
  assert.equal(validHandle("facebook", "acme.rockets"), true);
  const facebook = accountPlan("facebook", good);
  assert.deepEqual([facebook.assets.avatar.width, facebook.assets.banner.width, facebook.assets.banner.height], [720, 1640, 624]);
  assert.equal(accountPlan("linkedin", good).assets.banner.overlap.width > 0, true);
  const actions = signupActions(facebook);
  assert.equal(actions.some((action) => action.type === "secret"), false, "the page hangs off the founder's own sign-in");
  assert.equal(actions[1].type, "consent");
  assert.match(actions.find((action) => action.type === "ask").reason, /Sign in to Facebook/);
  assert.equal(actions.filter((action) => action.type === "ask").length, 1, "the founder only signs in");
  assert.equal(actions.find((action) => action.field === "name").value, "Noyau");
});

test("finished images are told apart from logos and uploads", () => {
  assert.equal(isFinishedAsset(".noyau/social/x/x-banner.png"), true);
  assert.equal(isFinishedAsset(".noyau/social/generated/x-banner-1-2.png"), true);
  assert.equal(isFinishedAsset(".noyau/social/source/logo-1234abcd.png"), false);
  assert.equal(isFinishedAsset("docs/brand/logo-dark.svg"), false);
  assert.equal(isFinishedAsset(".noyau/files/facebook-banner-2-14_1.png"), true, "a generated draft of the shared files");
  assert.equal(isFinishedAsset(".noyau/files/logo.png"), false);
  assert.equal(validateAccountForm({ ...good, avatar: ".noyau/files/Logo Société (1).png" }).ok, true, "a shared file's own name");
});
