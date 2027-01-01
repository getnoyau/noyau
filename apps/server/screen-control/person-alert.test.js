// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPersonAlert } from "./person-alert.js";
import { systemNotifier } from "./system-notify.js";

const HOSTILE = "a\"; display dialog \"x\n--action=rm -rf $(id) `id` <b>&' </toast>";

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

test("with no answer, a window already showing Noyau comes forward; Noyau is never opened in a new tab", async (t) => {
  for (const [titles, focused] of [[["My form", "Noyau"], [2]], [["My form"], []]]) {
    const done = [];
    const opened = [];
    const sent = [];
    const driver = { windows: async () => titles.map((title, at) => ({ id: at + 1, app: "Firefox", title, isActive: at === 0 })), focusWindow: async (id) => { done.push(id); return true; } };
    const alerts = createPersonAlert({ notifier: { notify: async (message) => { sent.push(message.url); return { ok: true }; }, open: async (url) => opened.push(url), idleMs: async () => 60_000 }, text: () => ({}), raiseDelayMs: 1 });
    t.after(() => alerts.close());
    await alerts.raise({ key: "a", kind: "ask", url: "http://localhost:4242/", desktop: () => driver, isPending: () => true });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    assert.deepEqual(done, focused);
    assert.deepEqual(opened, []);
    // The notification went out first, whatever windows there are; a click on it opens the request.
    assert.deepEqual(sent, ["http://localhost:4242/"]);
  }
});

test("on a Mac whose helper may not notify yet, the script's notification goes out and is not counted on", async () => {
  const calls = [];
  const notifier = systemNotifier({ platform: "darwin", env: {}, exec: async (command) => { calls.push(command); return ""; }, helper: { notify: async () => ({ ok: false, reason: "notDetermined" }) } });
  assert.deepEqual(await notifier.notify({ title: "Noyau", body: "x" }), { ok: false, reason: "notDetermined" });
  assert.deepEqual(calls, ["/usr/bin/osascript"]);
});
