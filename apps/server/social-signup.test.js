// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { accountPlan, signupActions } from "../../packages/shared/social-account.js";
import { renderAssets, resolveSource } from "./social-assets.js";
import { projectFacts, readmeSummary, repoLink } from "./social-prefill.js";
import { browserCliDriver, checkHandle, consentControl, findControl, parseControls, runSignup, termsControls } from "./social-signup.js";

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

test("the agent answers the cookie banner (necessary cookies first) and ticks the sign-up terms itself", async () => {
  const banner = [
    { tag: "button", type: "", label: "Accept all cookies", selector: "#accept" },
    { tag: "button", type: "", label: "Refuse non-essential cookies", selector: "#reject" },
  ];
  assert.equal(consentControl(banner).selector, "#reject", "the one-click refusal wins");
  assert.equal(consentControl(banner.slice(0, 1)).selector, "#accept", "no refusal: accept");
  assert.equal(consentControl([banner[0], { tag: "button", type: "", label: "Only allow essential cookies", selector: "#essential" }]).selector, "#essential");
  assert.equal(consentControl([{ tag: "button", type: "", label: "Tout refuser", selector: "#fr" }, { tag: "button", type: "", label: "Tout accepter", selector: "#fr-ok" }]).selector, "#fr");
  assert.equal(consentControl([{ tag: "button", type: "", label: "Alle akzeptieren", selector: "#de" }]).selector, "#de");
  assert.equal(consentControl(CONTROLS), null, "no banner, nothing clicked");
  const terms = { tag: "input", type: "checkbox", label: "I agree to the Terms and Privacy Policy", selector: "#terms" };
  const news = { tag: "input", type: "checkbox", label: "Send me news", selector: "#news" };
  assert.deepEqual(termsControls([terms, news]).map((control) => control.selector), ["#terms"], "never the newsletter box");

  const plan = accountPlan("tiktok", values);
  const driver = fakeDriver({ controls: [{ tag: "button", type: "", label: "Decline optional cookies", selector: "#decline" }, ...CONTROLS, terms, news] });
  const result = await runSignup(signupActions(plan), driver, { plan });
  assert.equal(result.ok, true);
  const clicks = driver.calls.filter(([kind]) => kind === "click").map(([, selector]) => selector);
  assert.deepEqual(clicks, ["#decline", "#terms", "#submit"]);

  const page = accountPlan("facebook", values);
  const pageDriver = fakeDriver({ controls: [{ tag: "input", type: "text", label: "Page name", selector: "#page" }, terms, { tag: "button", type: "", label: "Create Page", selector: "#create" }] });
  assert.equal((await runSignup(signupActions(page), pageDriver, { plan: page })).ok, true);
  const pageAsks = pageDriver.calls.filter(([kind]) => kind === "ask");
  assert.equal(pageAsks.length, 1, "a Page only needs the founder to sign in");
  assert.match(pageAsks[0][1], /Sign in/);
  assert.deepEqual(pageDriver.calls.filter(([kind]) => kind === "click").map(([, selector]) => selector), ["#terms", "#create"]);
});

test("the run stops, with what is left, when a field is missing or the founder does not finish", async () => {
  const plan = accountPlan("x", values);
  const missing = await runSignup(signupActions(plan), fakeDriver({ controls: CONTROLS.filter((control) => control.selector !== "#email") }), { plan });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /No email control/);
  assert.equal(missing.pending[0].field, "email");
  const cancelled = await runSignup(signupActions(plan), fakeDriver({ asks: [{ status: "cancelled", note: "later" }] }), { plan });
  assert.equal(cancelled.ok, false);
  assert.match(cancelled.reason, /cancelled \(later\)/);
  assert.equal(cancelled.pending[0].type, "ask");
  const noOptional = await runSignup(signupActions(plan), fakeDriver({ controls: CONTROLS.filter((control) => !["#name", "#username"].includes(control.selector)) }), { plan });
  assert.equal(noOptional.ok, true, "name and handle are optional on a sign-up page");
});

test("the CLI driver speaks noyau-browser's commands and reads its control list", async () => {
  const calls = [];
  const run = async (_script, args) => {
    calls.push(args);
    if (args[0] === "read") return "# Sign up\nhttp://x\n\ntext\n\n## Controls\n1. [input:email] E-mail  #email\n2. [button] Sign up  button.go\n3. [div] (no label)  @10,20";
    if (args[0] === "ask") return JSON.stringify({ id: "a1", status: "done", note: "" });
    return "{}";
  };
  const driver = browserCliDriver({ run });
  assert.deepEqual(await driver.controls(), [{ tag: "input", type: "email", label: "E-mail", selector: "#email" }, { tag: "button", type: "", label: "Sign up", selector: "button.go" }, { tag: "div", type: "", label: "", selector: "" }]);
  await driver.fillSecret({ name: "X_NOYAU", generate: true, selector: "#pw", username: "noyau", email: "a@b.example" });
  assert.deepEqual(calls.at(-1), ["fill-secret", "--generate", "--name", "X_NOYAU", "--selector", "#pw", "--username", "noyau", "--email", "a@b.example"]);
  await driver.fillSecret({ name: "X_NOYAU", generate: false, selector: "#pw", username: "noyau" });
  assert.deepEqual(calls.at(-1), ["fill-secret", "--name", "X_NOYAU", "--selector", "#pw"], "an existing entry is only named");
  assert.equal((await driver.ask("Solve the captcha")).status, "done");
  const failing = browserCliDriver({ run: async () => { throw Object.assign(new Error("timeout"), { code: 2 }); } });
  assert.equal((await failing.ask("x")).status, "timeout");
  const handedBack = browserCliDriver({ run: async () => { throw Object.assign(new Error(""), { code: 3, stdout: JSON.stringify({ id: "a2", status: "cancelled", note: "no phone at hand" }) }); } });
  assert.deepEqual(await handedBack.ask("x"), { id: "a2", status: "cancelled", note: "no phone at hand" }, "the founder's note survives a non-zero exit");
  assert.deepEqual(parseControls("no controls"), []);
  await driver.open("https://x.com/i/flow/signup");
  assert.deepEqual(calls.at(-1), ["open", "https://x.com/i/flow/signup", "--chrome"], "the founder's own Chrome by default");
  await browserCliDriver({ run, browser: "chromium" }).open("https://x.com/i/flow/signup");
  assert.deepEqual(calls.at(-1), ["open", "https://x.com/i/flow/signup", "--isolated"], "the isolated browser only when chosen");
});

test("handle checks only trust networks whose free handles answer 404", async () => {
  const fetchImpl = async (url) => ({ status: url.endsWith("@getnoyau") ? 404 : 200 });
  assert.deepEqual(await checkHandle("youtube", "getnoyau", { fetchImpl }), { handle: "getnoyau", status: "free", reliable: true });
  assert.deepEqual(await checkHandle("youtube", "noyau", { fetchImpl }), { handle: "noyau", status: "taken", reliable: true });
  assert.equal((await checkHandle("instagram", "noyau", { fetchImpl: () => assert.fail("no request") })).status, "unknown");
  assert.equal((await checkHandle("x", "abc", { fetchImpl })).status, "invalid");
  assert.equal((await checkHandle("youtube", "noyau", { fetchImpl: async () => { throw new Error("offline"); } })).status, "unknown");
});

test("the YouTube check answers the consent page, which hides every handle behind a redirect", async () => {
  // What YouTube does: without a consent cookie every handle is sent to consent.youtube.com.
  const sent = [];
  const fetchImpl = async (url, options) => { sent.push(options.headers.cookie || ""); return { status: !options.headers.cookie ? 302 : url.endsWith("@freeone") ? 404 : 200 }; };
  assert.equal((await checkHandle("youtube", "freeone", { fetchImpl })).status, "free");
  assert.equal((await checkHandle("youtube", "noyau", { fetchImpl })).status, "taken");
  assert.deepEqual(sent, ["SOCS=CAI", "SOCS=CAI"]);
  assert.equal((await checkHandle("youtube", "noyau", { fetchImpl: async () => ({ status: 302 }) })).status, "unknown", "unclear is never free");
});

test("project facts come from the README, package.json and the origin remote", async () => {
  assert.equal(readmeSummary("# Title\n\n[![badge](x)](y)\n\nNoyau runs your **agents** from [one place](https://x).\n\nMore."), "Noyau runs your agents from one place.");
  assert.equal(readmeSummary("# Only a title"), "");
  assert.equal(repoLink('[remote "origin"]\n\turl = git@github.com:gniax/noyau.git\n'), "https://github.com/gniax/noyau");
  // Built in two parts: the public export would read the credentials and host as an email address.
  assert.equal(repoLink(`[remote "origin"]\n\turl = https://user:secret${"@"}github.com/a/b.git\n`), "https://github.com/a/b");
  assert.equal(repoLink('[remote "origin"]\n\turl = file:///tmp/x\n'), "");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-facts-"));
  try {
    await fs.mkdir(path.join(dir, ".git"));
    await fs.mkdir(path.join(dir, "public"));
    await fs.writeFile(path.join(dir, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:acme/rockets.git\n');
    await fs.writeFile(path.join(dir, "public", "logo.svg"), "<svg/>");
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ description: "Rockets for everyone." }));
    assert.deepEqual(await projectFacts(dir), { logo: "public/logo.svg", description: "Rockets for everyone.", url: "https://github.com/acme/rockets" });
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ homepage: "https://rockets.test" }));
    assert.equal((await projectFacts(dir)).url, "https://rockets.test", "the site beats the repository");
    assert.deepEqual(await projectFacts(""), {});
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("avatar and banner are drawn at the network's upload sizes from a logo inside the project", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-assets-"));
  try {
    await fs.writeFile(path.join(dir, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#b8ff5e"/></svg>');
    const files = await renderAssets(accountPlan("x", values), { projectRoot: dir, outDir: path.join(dir, "out") });
    assert.deepEqual(files.map((file) => [file.kind, file.width, file.height]), [["avatar", 400, 400], ["banner", 1500, 500]]);
    for (const file of files) {
      const meta = await sharp(file.file).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height], ["png", file.width, file.height]);
    }
    assert.equal((await renderAssets(accountPlan("instagram", values), { projectRoot: dir, outDir: path.join(dir, "ig") })).length, 1, "no banner on Instagram");
    assert.throws(() => resolveSource(dir, "../outside.svg"), /inside the project/);
    const fallback = await renderAssets(accountPlan("tiktok", { ...values, avatar: "docs/brand/logo-dark.svg" }), { projectRoot: dir, outDir: path.join(dir, "tt") });
    assert.equal((await sharp(fallback[0].file).metadata()).width, 720, "the default source falls back to Noyau's logo");
    await assert.rejects(renderAssets(accountPlan("tiktok", { ...values, avatar: "missing.svg" }), { projectRoot: dir, outDir: path.join(dir, "tt") }), /No logo at missing.svg/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
