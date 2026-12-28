// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import { alertText, ALERT_LANGUAGES } from "./person-alert-texts.js";
import { createPersonAlert, isNoyauWindow } from "./person-alert.js";
import { systemNotifier } from "./system-notify.js";

const FAST = { raiseDelayMs: 5, retryMs: 5, watchMs: 5 };
const HOSTILE = "a\"; display dialog \"x\n--action=rm -rf $(id) `id` <b>&' </toast>";

function fakeNotifier({ ok = true } = {}) {
  const sent = [];
  const opened = [];
  return { sent, opened, idle: 60_000, async notify(message) { sent.push(message); return ok ? { ok } : { ok, reason: "missing" }; }, async open(url) { opened.push(url); }, async idleMs() { return this.idle; } };
}
const make = (notifier) => createPersonAlert({ notifier, text: (kind, options) => alertText(kind, options), ...FAST });
function desktop(titles) {
  const focused = [];
  return { focused, windows: async () => titles.map((title, index) => ({ id: index + 1, title, isActive: index === 0 })), focusWindow: async (id) => { focused.push(id); return true; } };
}

test("one alert per request, then Noyau is opened once and only once", async (t) => {
  const notifier = fakeNotifier();
  const alerts = make(notifier);
  t.after(() => alerts.close());
  const request = { key: "confirm:1", kind: "confirm", name: "Atlas", url: "http://localhost/x", isPending: () => true };
  await alerts.raise(request);
  await alerts.raise(request);
  await pause(60);
  assert.equal(notifier.sent.length, 1);
  assert.equal(notifier.sent[0].body, "Atlas is waiting for your approval.");
  assert.deepEqual(notifier.opened, ["http://localhost/x"]);
});

test("an existing Noyau window is raised instead of a new page, and the agent's window comes back after the answer", async (t) => {
  const notifier = fakeNotifier();
  const alerts = make(notifier);
  t.after(() => alerts.close());
  const screen = desktop(["YouTube — Mozilla Firefox", "noyau — zsh", "● Noyau — Mozilla Firefox"]);
  let isPending = true;
  let restored = 0;
  await alerts.raise({ key: "ask:1", kind: "ask", url: "http://localhost/x", desktop: () => screen, isPending: () => isPending, onRestored: () => { restored += 1; } });
  await pause(40);
  assert.deepEqual(screen.focused, [3]);
  assert.deepEqual(notifier.opened, []);
  isPending = false;
  await pause(40);
  assert.deepEqual(screen.focused, [3, 1]);
  assert.equal(restored, 1);
});

test("nothing is brought forward while the person types, holds the screen, or when that is unknown", async (t) => {
  const notifier = fakeNotifier();
  const alerts = make(notifier);
  t.after(() => alerts.close());
  let isHeld = false;
  notifier.idle = 100;
  await alerts.raise({ key: "typing", kind: "ask", url: "http://localhost/typing", isPending: () => true, isHeld: () => isHeld });
  await pause(40);
  assert.deepEqual(notifier.opened, []);
  isHeld = true;
  notifier.idle = 60_000;
  await pause(30);
  assert.deepEqual(notifier.opened, []);
  isHeld = false;
  await pause(30);
  assert.deepEqual(notifier.opened, ["http://localhost/typing"]);
  notifier.idle = null;
  await alerts.raise({ key: "unknown", kind: "ask", url: "http://localhost/unknown", isPending: () => true });
  await pause(30);
  assert.equal(notifier.opened.length, 1);
});

test("answered in time, nothing comes forward; a failed notification is remembered", async (t) => {
  const notifier = fakeNotifier({ ok: false });
  const alerts = make(notifier);
  t.after(() => alerts.close());
  const result = await alerts.raise({ key: "a", kind: "ask", url: "http://localhost/a", isPending: () => false });
  await pause(30);
  assert.deepEqual(result, { ok: false, reason: "missing" });
  assert.equal(alerts.failure().reason, "missing");
  assert.deepEqual(notifier.opened, []);
});

test("every language has every sentence, and a name is never read as a pattern", () => {
  const kinds = ["confirm", "plan", "ask", "captcha", "enable", "setup", "question", "kept", "test"];
  for (const language of ALERT_LANGUAGES) for (const kind of kinds) assert.ok(alertText(kind, { language, name: "Atlas" }).body.length > 8, `${language} ${kind}`);
  assert.match(alertText("ask", { language: "fr", name: "$& $1" }).body, /^\$& \$1 a besoin/);
});

const commands = (platform, answer = () => "") => {
  const calls = [];
  const exec = async (command, args, options = {}) => { calls.push({ command, args, env: options.env || {} }); return answer(command, args); };
  return { calls, notifier: systemNotifier({ platform, env: {}, exec, start: () => { throw new Error("not expected"); } }) };
};

test("macOS gets hostile text as arguments of a fixed script, never as part of it", async () => {
  const { calls, notifier } = commands("darwin");
  assert.deepEqual(await notifier.notify({ title: "Noyau", body: HOSTILE, url: "http://localhost/x" }), { ok: true });
  const [{ command, args }] = calls;
  assert.equal(command, "/usr/bin/osascript");
  const end = args.indexOf("--");
  assert.ok(args.slice(0, end).every((part) => !part.includes("display dialog")));
  assert.equal(args[end + 1], HOSTILE.replace("\n", " "));
  assert.equal(args.length, end + 3);
});

test("Linux gets it after the end of the options, with markup escaped", async () => {
  const { calls, notifier } = commands("linux");
  assert.deepEqual(await notifier.notify({ title: "--help", body: HOSTILE, url: "" }), { ok: true });
  const { args } = calls.at(-1);
  const end = args.indexOf("--");
  assert.equal(args[end + 1], "--help");
  assert.ok(args[end + 2].includes("&lt;b&gt;&amp;"));
  assert.equal(args.length, end + 3);
});

test("Windows gets it in the environment, and the script never changes with it", async () => {
  const first = commands("win32");
  const second = commands("win32");
  await first.notifier.notify({ title: "Noyau", body: "plain", url: "http://localhost/x" });
  await second.notifier.notify({ title: "Noyau", body: HOSTILE, url: "javascript:alert(1)" });
  assert.deepEqual(first.calls[0].args, second.calls[0].args);
  assert.equal(second.calls[0].env.NOYAU_ALERT_BODY, HOSTILE.replace("\n", " "));
  assert.equal(second.calls[0].env.NOYAU_ALERT_URL, "");
});

test("only a web address is opened; the idle time reads each system's answer", async () => {
  await assert.rejects(commands("linux").notifier.open("-a Calculator"), /web address/);
  await assert.rejects(commands("darwin").notifier.open("file:///etc/passwd"), /web address/);
  assert.equal(await commands("darwin", () => '  "HIDIdleTime" = 31000000000').notifier.idleMs(), 31_000);
  assert.equal(await commands("linux", () => "(uint64 5120,)\n").notifier.idleMs(), 5120);
  assert.equal(await commands("win32", () => "4200\r\n").notifier.idleMs(), 4200);
  assert.equal(await commands("linux", () => { throw new Error("no such service"); }).notifier.idleMs(), null);
  const missing = commands("linux", () => { throw Object.assign(new Error("spawn notify-send ENOENT"), { code: "ENOENT" }); });
  assert.deepEqual(await missing.notifier.notify({ title: "t", body: "b" }), { ok: false, reason: "missing" });
});

test("Noyau's window is found under the titles each browser gives it, and nothing else passes for it", () => {
  const yes = [
    { title: "Noyau", app: "Firefox", appId: "org.mozilla.firefox" }, { title: "● Noyau", app: "Safari", appId: "com.apple.Safari" },
    { title: "Personnel — Noyau", app: "Safari", appId: "com.apple.Safari" }, { title: "Noyau - Google Chrome - Alex", app: "Google Chrome", appId: "com.google.Chrome" },
    { title: "● Noyau — Mozilla Firefox", app: "firefox" }, { title: "Noyau - Profile 1 - Microsoft​ Edge", app: "msedge" }, { title: "Noyau", app: "Noyau", appId: "com.getnoyau.app" },
  ];
  const no = [
    { title: "Firefox", app: "Firefox", appId: "org.mozilla.firefox" }, { title: "Noyau", app: "Finder", appId: "com.apple.finder" },
    { title: "noyau — zsh", app: "Terminal", appId: "com.apple.Terminal" }, { title: "YouTube — Noyau", app: "Firefox", appId: "org.mozilla.firefox" }, { title: "Noyau releases - GitHub", app: "firefox" },
  ];
  for (const window of yes) assert.equal(isNoyauWindow(window), true, JSON.stringify(window));
  for (const window of no) assert.equal(isNoyauWindow(window), false, JSON.stringify(window));
});

// A notifier that keeps what it posted and took back, in the order it happened.
function listing(extra = {}) {
  const log = [];
  const base = fakeNotifier();
  return Object.assign(base, { log, async notify(message) { log.push(`posted ${message.key}`); return { ok: true }; }, async dismiss(key) { log.push(`dismissed ${key}`); } }, extra);
}

test("answered before anything is brought forward, the notification is taken back at once", async (t) => {
  const notifier = listing();
  const alerts = createPersonAlert({ notifier, text: (kind, options) => alertText(kind, options), ...FAST, raiseDelayMs: 60_000 });
  t.after(() => alerts.close());
  let isPending = true;
  await alerts.raise({ key: "a", kind: "ask", url: "http://localhost/x", isPending: () => isPending });
  await pause(30);
  assert.deepEqual(notifier.log, ["posted a"]);
  isPending = false;
  await pause(30);
  assert.deepEqual(notifier.log, ["posted a", "dismissed a"]);
  assert.deepEqual(notifier.opened, []);
});

test("answered while the person types, or with the idle time unknown, the notification is taken back", async (t) => {
  for (const idle of [100, null]) {
    const notifier = listing({ idle });
    const alerts = make(notifier);
    t.after(() => alerts.close());
    let isPending = true;
    await alerts.raise({ key: "a", kind: "ask", url: "http://localhost/x", isPending: () => isPending });
    await pause(30);
    isPending = false;
    await pause(30);
    assert.deepEqual(notifier.log, ["posted a", "dismissed a"], `idle ${idle}`);
    assert.deepEqual(notifier.opened, []);
  }
});

test("a request given up on takes its notification with it", async (t) => {
  const notifier = listing({ idle: null });
  let time = 0;
  const alerts = createPersonAlert({ notifier, text: (kind, options) => alertText(kind, options), ...FAST, now: () => time });
  t.after(() => alerts.close());
  await alerts.raise({ key: "a", kind: "ask", url: "http://localhost/x", isPending: () => true });
  time = 31 * 60_000;
  await pause(30);
  assert.deepEqual(notifier.log, ["posted a", "dismissed a"]);
});

test("an answer given while the notification is still being posted takes it back afterwards", async (t) => {
  const notifier = listing();
  let post;
  notifier.notify = (message) => new Promise((resolve) => { post = () => { notifier.log.push(`posted ${message.key}`); resolve({ ok: true }); }; });
  const alerts = make(notifier);
  t.after(() => alerts.close());
  const raised = alerts.raise({ key: "a", kind: "ask", url: "http://localhost/x", isPending: () => false });
  await pause(30);
  assert.deepEqual(notifier.log, []);
  post();
  await raised;
  await pause(10);
  assert.deepEqual(notifier.log, ["posted a", "dismissed a"]);
});
