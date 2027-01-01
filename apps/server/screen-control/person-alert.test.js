// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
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
