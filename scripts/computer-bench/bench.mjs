// SPDX-License-Identifier: AGPL-3.0-only
// Reliability bench of computer control: end-to-end scenarios on a real (virtual) desktop with real Chrome windows and
// local fake sites. Each run counts only if its final check passes. `node bench.mjs [--runs 10] [--only name] [--probe]`.
// OS-generic: the driver comes from pickDriver (the desktop it runs on), the browser from CHROME_BIN (default google-chrome),
// and killing browsers / cleaning a profile from helpers (BENCH_HELPERS=<module>, default helpers-unix.mjs). Each OS brings its
// own runner that prepares a desktop and starts this file: run-bench.sh is the Linux one (Xvfb, jwm, AT-SPI).
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ComputerBrowser } from "../../apps/server/computer-tab.js";
import { pickDriver } from "../../apps/server/screen-control/drivers.js";
import { ScreenControl } from "../../apps/server/screen-control/manager.js";
import { startFakeSites } from "./fake-sites.mjs";
import { SCENARIOS, lineOf, runScenario, summarize, tableOf } from "./report.mjs";

const PORT = Number(process.env.BENCH_PORT) || 4701;
const CHROME_BIN = process.env.CHROME_BIN || "google-chrome";
const helpers = await import(process.env.BENCH_HELPERS ? pathToFileURL(path.resolve(process.env.BENCH_HELPERS)).href : "./helpers-unix.mjs");
// The screen driver of the desktop this runs on.
function newDriver() {
  const { driver, reason } = pickDriver();
  if (!driver) throw new Error(`No screen driver on this computer: ${reason}`);
  return driver;
}
const args = process.argv.slice(2);
const flag = (name, fallback) => { const index = args.indexOf(name); return index < 0 ? fallback : (args[index + 1] ?? true); };
const RUNS = Number(flag("--runs", 10));
const ONLY = flag("--only", null);
const PROBE = args.includes("--probe");
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const SESSION = "noyau-agent-bench";
const TARGET = `http://localhost:${PORT}`;
const OTHER = `http://127.0.0.1:${PORT}`;
const VAULT_PASSWORD = "correct horse battery staple";
const work = await fs.mkdtemp(path.join(os.tmpdir(), "bench-"));
const profile = (name) => path.join(work, `bench-profile-${name}`);

// "program and its arguments|menu|entry": another application for the native scenario, e.g. "featherpad --standalone|File|New".
const [NATIVE_COMMAND, NATIVE_MENU, NATIVE_ENTRY] = (process.env.BENCH_NATIVE_APP || `python3 -I -W ignore ${fileURLToPath(new URL("./native-app.py", import.meta.url))}|File|New`).split("|");
const NATIVE = "a native desktop app, File > New";

const chromes = [];
let nativeApp = null;
function closeNativeApp() {
  try { process.kill(-nativeApp.pid, "SIGKILL"); } catch { /* none, or gone */ }
  nativeApp = null;
}
// A used profile starts several times faster than a new one: every profile is created once, then only reused.
async function warmUp() {
  for (const name of ["a", "b"]) launchChrome(name, "about:blank");
  await waitWindows(2);
  killChromes();
  await pause(1500);
}
// Chrome asks the desktop for its password store and waits 25 s for the answer; the bench's private session has none.
// Only for these throwaway profiles: on a person's own Chrome this flag can make their saved passwords and cookies unreadable.
const WITHOUT_STORE = process.platform === "linux" ? ["--password-store=basic"] : [];
function launchChrome(name, url, { x = 0, y = 0, isAsPeopleDo = false } = {}) {
  const child = spawn(CHROME_BIN, ["--force-renderer-accessibility", `--user-data-dir=${profile(name)}`, "--no-first-run", "--no-default-browser-check", ...(isAsPeopleDo ? [] : WITHOUT_STORE), "--disable-gpu", "--test-type", "--disable-sync", "--hide-crash-restore-bubble", "--disable-session-crashed-bubble", "--window-size=1000,700", `--window-position=${x},${y}`, url], { stdio: "ignore", detached: true });
  child.unref();
  chromes.push(child);
}
function killChromes() {
  helpers.killBrowsers("bench-profile-");
  for (const name of ["a", "b", "probe"]) helpers.cleanProfile(profile(name));
}
// Only looks at the windows. One for the whole bench, from before the agent: on Wayland a driver that starts moves the pointer,
// and the agent's driver rightly takes that for a person.
let observer = null;
const observe = () => { observer ??= newDriver(); return observer; };
async function waitWindows(count, timeoutMs = 45_000) {
  const probe = observe();
  const deadline = Date.now() + timeoutMs;
  let seen = [];
  while (Date.now() < deadline) {
    seen = await probe.chromeWindows();
    if (seen.length >= count) return seen;
    await pause(400);
  }
  const x11 = (await probe.windows().catch(() => [])).map((window) => `${window.app}:${window.title}`);
  throw new Error(`Chrome did not show ${count} window(s) in ${timeoutMs} ms (a11y saw ${JSON.stringify(seen.map((window) => window.title))}; X11 has ${JSON.stringify(x11)})`);
}
async function raiseWindowShowing(host) {
  const probe = observe();
  const shown = (await probe.chromeWindows()).find((window) => window.url.includes(host));
  const match = shown && (await probe.windows()).find((window) => window.title === shown.title);
  if (match) await probe.focusWindow(match.id);
  await pause(500);
}

// ---------- the fake founder: what a person does on the screen, through real input ----------
async function founderClicks(label, tab) {
  // The person looks at the screen: the quiet read never waits for them.
  const page = await tab.screen.readPageQuiet();
  const control = page.controls.map((item) => ({ label: item.label || "", center: { x: item.x, y: item.y } })).find((item) => item.label.toLowerCase().includes(label.toLowerCase()));
  if (!control) throw new Error(`The founder cannot see "${label}"`);
  const driver = newDriver();
  await driver.open(() => {});
  await driver.move({ x: control.center.x, y: control.center.y });
  await driver.button("left", true);
  await driver.button("left", false);
  driver.close();
}

async function founderTypes(label, text, tab) {
  await founderClicks(label, tab);
  await pause(200);
  const driver = newDriver();
  await driver.open(() => {});
  await driver.type(text, async () => {});
  // Chrome's list of earlier entries opens over what is below the field: a person leaves the field before they click there.
  await driver.press("Tab");
  await pause(200);
  driver.close();
}

// Titles of the bench's own pages only: on a person's desktop the other windows are not the report's business.
const shows = async () => (await observe().chromeWindows()).filter((window) => String(window.url).includes(`:${PORT}`)).map((window) => window.title);

async function recorded() {
  return (await fetch(`${TARGET}/state`)).json();
}

// ---------- scenarios: each returns the final facts it checks; a throw is a failed step ----------
const THREAD_TEXT = "1/5 Caf\u00e9 cr\u00e8me, na\u00efve fa\u00e7ade: \u00e9t\u00e9 \u2014 a long first line that goes past forty characters \ud83d\ude80\nRead more at https://example.org/path/a-b_c?x=1&y=two#part and tell us what you think!\n2/5 Second post: \u00fcber, \u00f1o\u00f1o, \u00e7a va?";
// Each name begins an earlier one: Chrome offers that one in a list over the checkbox, and it must not replace the typed text.
const SHOP_NAMES = ["Noyau Shop Paris", "Noyau Shop", "Noyau"];
let shopRuns = 0;
let coldStarts = 0;
const scenarios = {
  // The page opens in a Chrome process that is not in front: the agent must find that window and work in it.
  async "two windows, target in the second"({ browser, step, hooks }) {
    launchChrome("a", `${OTHER}/decoy`, { x: 220, y: 70 });
    launchChrome("b", `${OTHER}/decoy`, { x: 0, y: 0 });
    await step("both Chrome windows are up", () => waitWindows(2));
    hooks.open = async (url) => { launchChrome("b", url); await pause(2500); await raiseWindowShowing("127.0.0.1"); };
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/target` } }); return browser.get(SESSION); });
    await step("the page is found in the other window", () => tab.act("agent", { type: "wait-text", text: "Welcome to the shop settings", timeoutMs: 30_000 }));
    await step("fill the email", () => tab.act("agent", { type: "type", selector: "Email", text: "team@example.com" }));
    await step("save", () => tab.act("agent", { type: "click", selector: "Save settings" }));
    await pause(500);
    return { "target-email": "team@example.com" };
  },

  // No Chrome at all: opening the page launches it.
  // The first run of each group starts Chrome as a person's computer does, password store included.
  async "no Chrome running"({ browser, step, hooks }) {
    const isAsPeopleDo = coldStarts++ === 0;
    if (isAsPeopleDo) hooks.open = async (url) => launchChrome("b", url, { isAsPeopleDo });
    const tab = await step(isAsPeopleDo ? "open the page (Chrome starts as people start it)" : "open the page (Chrome starts)", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/target` } }); return browser.get(SESSION); });
    await step("wait for the page", () => tab.act("agent", { type: "wait-text", text: "Welcome to the shop settings", timeoutMs: 30_000 }));
    await step("fill the email", () => tab.act("agent", { type: "type", selector: "Email", text: "launch@example.com" }));
    await step("save", () => tab.act("agent", { type: "click", selector: "Save settings" }));
    await pause(500);
    return { "target-email": "launch@example.com" };
  },

  async "native select and custom dropdown"({ browser, step }) {
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/dropdowns` } }); return browser.get(SESSION); });
    await step("wait for the page", () => tab.act("agent", { type: "wait-text", text: "Shop options", timeoutMs: 30_000 }));
    await step("native select: Country = France", () => tab.act("agent", { type: "select", selector: "Country", option: "France" }));
    await step("custom dropdown: Plan = Pro", () => tab.act("agent", { type: "select", selector: "Plan", option: "Pro" }));
    await pause(500);
    return { country: "France", plan: "Pro" };
  },

  async "multi-step sign-up form"({ browser, step }) {
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/signup/1` } }); return browser.get(SESSION); });
    await step("wait for step 1", () => tab.act("agent", { type: "wait-text", text: "step 1 of 3", timeoutMs: 30_000 }));
    await step("email", () => tab.act("agent", { type: "type", selector: "Email address", text: "team@example.com" }));
    await step("continue", () => tab.act("agent", { type: "click", selector: "Continue" }));
    await step("wait for step 2", () => tab.act("agent", { type: "wait-text", text: "step 2 of 3", timeoutMs: 15_000 }));
    const shop = SHOP_NAMES[shopRuns++ % SHOP_NAMES.length];
    await step("shop name", () => tab.act("agent", { type: "type", selector: "Shop name", text: shop }));
    await step("accept the terms", () => tab.act("agent", { type: "click", selector: "I accept the terms" }));
    await step("continue", () => tab.act("agent", { type: "click", selector: "Continue" }));
    await step("wait for step 3", () => tab.act("agent", { type: "wait-text", text: "step 3 of 3", timeoutMs: 15_000 }));
    await step("create", () => tab.act("agent", { type: "click", selector: "Create my shop" }));
    await pause(800);
    return { "signup-email": "team@example.com", "signup-shop": shop, "signup-terms": "yes", "signup-done": "yes" };
  },

  // The page shifts after the agent looked at it: a click from the old screenshot must be refused, never land on a stranger's button.
  async "layout shift under the target"({ browser, step }) {
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/shift` } }); return browser.get(SESSION); });
    await step("wait for the page", () => tab.act("agent", { type: "wait-text", text: "Follow Noyau", timeoutMs: 30_000 }));
    const target = await step("look at the page and find the button", async () => {
      await tab.screen.screenshot();
      const { page } = await tab.screen.act("agent", { type: "read" });
      const control = page.controls.find((item) => /Follow Noyau/.test(item.label));
      if (!control) throw new Error("the Follow Noyau button was not found");
      return { x: control.x, y: control.y };
    });
    await step("the suggested accounts load above it", () => tab.act("agent", { type: "wait-text", text: "Suggested accounts", timeoutMs: 20_000 }));
    await step("a click from the old screenshot is refused", async () => {
      try { await tab.screen.act("agent", { type: "click", fromShot: true, ...target }); } catch (error) { if (/screen changed under the target/.test(error.message)) return; throw error; }
      throw new Error("the click went through after the page shifted");
    });
    await step("look again, then click the button", async () => { await tab.screen.screenshot(); await tab.act("agent", { type: "click", selector: "Follow Noyau" }); });
    await pause(500);
    if (tab.screen.staleRefusals !== 1) throw new Error(`stale-target refusals: ${tab.screen.staleRefusals}, expected 1`);
    return { follow: "Noyau", stranger: undefined };
  },

  // A long multi-line text with accents, an emoji and a URL into a contenteditable composer (like X's): every character must land.
  async "long text into a rich composer"({ browser, step }) {
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/composer` } }); return browser.get(SESSION); });
    await step("wait for the page", () => tab.act("agent", { type: "wait-text", text: "Compose a post", timeoutMs: 30_000 }));
    await step("type the thread text", () => tab.act("agent", { type: "type", selector: "Post text", text: THREAD_TEXT }));
    await step("post", () => tab.act("agent", { type: "click", selector: "Post" }));
    await pause(600);
    return { "composer-text": THREAD_TEXT.replace(/\s+/g, " ").trim() };
  },

  // The agent fills identifier and password from the vault; only the final Sign in needs the founder's one tap.
  async "vault sign-in with the approval card"({ browser, step, counts }) {
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/signin` } }); return browser.get(SESSION); });
    await step("wait for the page", () => tab.act("agent", { type: "wait-text", text: "Sign in to Acme", timeoutMs: 30_000 }));
    await step("identifier", () => tab.act("agent", { type: "type", selector: "Email or username", text: "team@example.com" }));
    await step("password from the vault", () => tab.fillFromVault("agent", { entry: "ACME", secret: "password", selector: "Password" }, async (_ref, consume) => { await consume(VAULT_PASSWORD); return { service: "ACME", secret: "password" }; }));
    await step("Sign in is refused without the approval", async () => {
      try { await tab.act("agent", { type: "click", selector: "Sign in" }); } catch (error) { if (/one-tap confirmation/.test(error.message)) return; throw error; }
      throw new Error("Sign in went through without approval");
    });
    await step("ask for the approval", async () => { counts.confirms += 1; const card = await tab.requestConfirm("sign-in", "Sign in to Acme as team@example.com"); tab.screen.answerConfirm(card.id, true); });
    await step("sign in", () => tab.act("agent", { type: "click", selector: "Sign in" }));
    await pause(800);
    return { "signin-user": "team@example.com", "signin-pass-ok": "yes" };
  },

  // A captcha: the agent's own action notices it, asks exactly once, the person solves it on the real page, the agent carries on.
  async "captcha hand-off"({ browser, step, counts }) {
    // A fast desktop shows the check before the opening call returns: that call then holds for the person, so nobody awaits it here.
    const held = browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/captcha` } })
      .then(() => browser.get(SESSION).act("agent", { type: "wait-text", text: "Security check", timeoutMs: 30_000 }));
    held.catch(() => {});
    const opened = async () => { for (let waited = 0; !browser.get(SESSION); waited += 50) { if (waited > 40_000) throw new Error("the page never opened"); await pause(50); } return browser.get(SESSION); };
    // The race reports a failed opening at once.
    const tab = await step("open the page", () => Promise.race([opened(), held.then(opened)]));
    await step("the captcha is detected and asked once", async () => {
      for (let waited = 0; !tab.ask?.captcha; waited += 250) { if (waited > 40_000) throw new Error("no captcha ask appeared"); await pause(250); }
      if (!/^Captcha to solve on /.test(tab.ask.reason)) throw new Error(`unexpected ask: ${tab.ask.reason}`);
    });
    await step("the person ticks the box on the real page", () => founderClicks("I am not a robot", tab));
    await step("the agent resumes by itself", async () => {
      const done = await Promise.race([held, pause(20_000).then(() => { throw new Error("the agent still waits 20 s after the check was solved"); })]);
      // No outcome on this action means the opening call was the one that held.
      if (tab.ask || (done.captcha !== undefined && done.captcha !== "solved")) throw new Error(`captcha outcome: ${done.captcha}, ask left: ${Boolean(tab.ask)}`);
    });
    await step("continue", () => tab.act("agent", { type: "click", selector: "Continue" }));
    await pause(600);
    return { "captcha-continue": "yes" };
  },

  // The person does the second step themselves, then gives the screen back: the agent goes on at the third one.
  async "the person takes over midway"({ browser, step }) {
    const opened = async () => (await recorded()).events.filter(([key]) => key === "signup-open").length;
    const tab = await step("open the page", async () => { await browser.route({ sessionId: SESSION, profileId: "owner", body: { url: `${TARGET}/signup/1` } }); return browser.get(SESSION); });
    await step("wait for step 1", () => tab.act("agent", { type: "wait-text", text: "step 1 of 3", timeoutMs: 30_000 }));
    await step("email", () => tab.act("agent", { type: "type", selector: "Email address", text: "team@example.com" }));
    await step("continue", () => tab.act("agent", { type: "click", selector: "Continue" }));
    await step("wait for step 2", () => tab.act("agent", { type: "wait-text", text: "step 2 of 3", timeoutMs: 15_000 }));
    await step("the agent looks at step 2", () => tab.read());
    const openedBefore = await opened();
    await step("the person takes the screen and does step 2", async () => {
      tab.setController("user");
      await founderTypes("Shop name", "Chosen by the person", tab);
      await founderClicks("I accept the terms", tab);
      await founderClicks("Continue", tab);
      for (let waited = 0; (await recorded()).values["signup-shop"] === undefined; waited += 100) { if (waited > 10_000) throw new Error("the person's step 2 did not reach the site"); await pause(100); }
      await pause(800);
    });
    await step("the agent is refused before it has looked", async () => {
      tab.setController("agent", { note: "I chose the name" });
      try { await tab.act("agent", { type: "click", selector: "Continue" }); } catch (error) { if (/since your last look/.test(error.message)) return; throw error; }
      throw new Error("the agent acted without looking at what the person left");
    });
    await step("its look says what the person left", async () => {
      const { handBack } = await tab.read();
      if (!handBack?.changed || !/step 3 of 3/.test(handBack.to.title) || handBack.personNote !== "I chose the name") throw new Error(`told: ${JSON.stringify(handBack)}`);
    });
    await step("create", () => tab.act("agent", { type: "click", selector: "Create my shop" }));
    await pause(800);
    await step("the first page was not opened again", async () => { const now = await opened(); if (now !== openedBefore) throw new Error(`opened ${now - openedBefore} more time(s)`); });
    return { "signup-email": "team@example.com", "signup-shop": "Chosen by the person", "signup-terms": "yes", "signup-done": "yes" };
  },

  // No browser: the menu of an application is found by its words, and the window it opens is really there and takes the text.
  async "a native desktop app, File > New"({ screenControl, step }) {
    const [program, ...options] = NATIVE_COMMAND.split(" ");
    nativeApp = spawn(program, options, { stdio: "ignore", detached: true });
    nativeApp.on("error", () => {});
    const { pid } = nativeApp;
    const screen = await step("take the screen", () => screenControl.acquire(SESSION));
    // A menu that is open has no title. The window manager can still name the window of the run before for a moment.
    const listed = async () => (await screen.act("agent", { type: "windows" })).windows.filter((window) => window.title);
    const until = async (check, what) => { for (let waited = 0; waited < 20_000; waited += 250) { const value = await check(); if (value) return value; await pause(250); } throw new Error(`${what} (process ${pid})`); };
    const before = await step("the application is up", () => until(async () => { const found = await listed().catch((error) => { if (/closed while/.test(error.message)) return []; throw error; }); return found.some((window) => window.isActive) && found; }, "no window came up"));
    await step(`click "${NATIVE_MENU}"`, () => until(() => screen.clickNamed(NATIVE_MENU).catch((error) => { if (/No control shows/.test(error.message)) return null; throw error; }), `no "${NATIVE_MENU}" menu`));
    await step(`click "${NATIVE_ENTRY}"`, () => screen.clickNamed(NATIVE_ENTRY));
    const opened = await step("exactly one new window is in front", async () => {
      const isNew = (window) => !before.some((item) => item.id === window.id);
      await until(async () => (await listed()).some((window) => window.isActive && isNew(window)), "no new window came to the front");
      await pause(500);
      const found = (await listed()).filter(isNew);
      if (found.length !== 1) throw new Error(`${found.length} new windows: ${found.map((window) => window.title).join(" | ")}`);
      return found[0];
    });
    await step("type in it", async () => {
      const { typed } = await screen.act("agent", { type: "type", text: "Written in the new window" });
      if (typed.check !== "matched") throw new Error(`the text was not read back: ${typed.check}`);
      if (!(await listed()).some((window) => window.id === opened.id && window.isActive)) throw new Error("another window came to the front");
    });
    return {};
  },
};
const unlisted = [...SCENARIOS.filter((name) => !scenarios[name])];
if (unlisted.length) throw new Error(`Scenarios that report.mjs and bench.mjs do not share: ${unlisted.join(", ")}`);

// ---------- runner ----------
async function runOnce(name, run) {
  const sites = await fetch(`${TARGET}/reset`);
  void sites;
  killChromes();
  await pause(600);
  const counts = { asks: 0, confirms: 0 };
  const hooks = {};
  const screenControl = new ScreenControl({
    dataDir: work, presenceCheckMs: 0, isEnabled: () => true, getMode: () => hooks.mode || "autonomous", isMasterOn: () => true, canRequest: () => true,
    openPage: async (_id, url) => { if (hooks.open) await hooks.open(url); else launchChrome("b", url); return new URL(url).origin; },
    pick: () => ({ driver: newDriver(), reason: null }),
  });
  const browser = new ComputerBrowser({ screenControl, notifyAsk: async () => { counts.asks += 1; } });
  try {
    return await runScenario({ name, run, context: { browser, screenControl, counts, hooks }, recorded: async () => { await pause(300); return recorded(); }, shows });
  } finally {
    await screenControl.closeAll();
    closeNativeApp();
    killChromes();
  }
}

const sites = await startFakeSites({ port: PORT });
const results = {};
try {
  // Without a browser scenario, no browser is needed.
  if (!PROBE && SCENARIOS.some((name) => name !== NATIVE && (!ONLY || name.includes(ONLY)))) await warmUp();
  if (PROBE) {
    launchChrome("a", `${TARGET}/dropdowns`);
    await waitWindows(1);
    const driver = newDriver();
    await driver.open(() => {});
    let page;
    for (let attempt = 0; attempt < 40; attempt += 1) { page = await driver.readPage(); if (page.text?.includes("Shop options")) break; await pause(500); }
    const show = (label, p) => console.log(label, JSON.stringify((p.controls || []).filter((c) => c.y > 120).map((c) => [c.tag, c.label, c.x, c.y])), p.note || "");
    show("page", page);
    for (const label of ["Country", "Plan"]) {
      const control = page.controls.find((c) => c.label.startsWith(label));
      console.log(label, "value before:", JSON.stringify(await driver.readValueAt({ x: control.x, y: control.y })));
      await driver.move({ x: control.x, y: control.y }); await driver.button("left", true); await driver.button("left", false);
      await pause(800);
      show(`after click ${label}`, await driver.readPage());
      await driver.press("Escape");
      await pause(500);
    }
    driver.close();
  } else {
    for (const [name, run] of Object.entries(scenarios)) {
      if (!SCENARIOS.includes(name) || (ONLY && !name.includes(ONLY))) continue;
      results[name] = [];
      for (let index = 0; index < RUNS; index += 1) {
        const outcome = await runOnce(name, run);
        results[name].push(outcome);
        if (process.env.BENCH_RUNS_FILE) await fs.appendFile(process.env.BENCH_RUNS_FILE, `${JSON.stringify({ scenario: name, version: process.env.BENCH_VERSION || "", ...outcome })}\n`);
        process.stdout.write(`${lineOf(name, index + 1, outcome)}\n`);
      }
    }
    const summary = summarize(Object.entries(results).flatMap(([scenario, outcomes]) => outcomes.map((outcome) => ({ scenario, ...outcome }))), { runs: RUNS, scenarios: Object.keys(results) });
    console.log(`\n${tableOf(summary)}`);
    await fs.writeFile(path.join(process.env.BENCH_OUT || work, "bench-results.json"), JSON.stringify(results, null, 1));
    process.exitCode = summary.isGood ? 0 : 1;
  }
} finally {
  observer?.close();
  killChromes();
  await sites.close();
  await fs.rm(work, { recursive: true, force: true }).catch(() => {});
}
process.exit(process.exitCode || 0);
