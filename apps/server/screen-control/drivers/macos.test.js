// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HelperClient } from "./macos/helper-client.js";
import { macosDriver } from "./macos.js";

const FAKE = fileURLToPath(new URL("./macos/fake-helper.mjs", import.meta.url));
const withFake = (env = {}) => macosDriver({ env: { ...process.env, ...env }, command: process.execPath, args: [FAKE] });

test("typing sends one character at a time and stops when beforeEach throws", async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "noyau-mac-test-")), "log");
  try {
    const driver = withFake({ FAKE_LOG: log });
    await driver.open(() => {});
    let count = 0;
    await assert.rejects(driver.type("héllo", async () => { if (++count > 2) throw new Error("taken over"); }), /taken over/);
    const typed = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.cmd === "type").map((entry) => entry.text);
    assert.deepEqual(typed, ["h", "é"]);
    driver.close();
  } finally {
    fs.rmSync(path.dirname(log), { recursive: true, force: true });
  }
});

test("the person's input and the stop chord reach the core's callback, not the driver's own", async () => {
  const seen = [];
  const client = new HelperClient({ command: process.execPath, args: [FAKE], onEvent: (event) => seen.push(event.kind) });
  await client.ready;
  await client.request("emitInput");
  assert.deepEqual(seen, ["stop"]);
  client.close();
});

test("a state the helper could not read is an error, never 'not locked' or 'no password field'", async () => {
  const driver = withFake({ FAKE_UNREADABLE: "1" });
  await driver.open(() => {});
  await assert.rejects(driver.isLocked(), /could not be read/);
  await assert.rejects(driver.isPasswordFocused(), /could not be read/);
  await assert.rejects(driver.focusedField(), /could not be read/);
  await assert.rejects(driver.focusedField(), /could not be read/);
  await assert.rejects(driver.windows(), /could not be read/);
  driver.close();
});

test("a lost watch is told to the core as the person's input, the safe side", async () => {
  const seen = [];
  const driver = withFake({ FAKE_WATCHLOST: "1" });
  await driver.open((kind) => seen.push(kind));
  await driver.size();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(seen, ["key"]);
  driver.close();
});

test("an open power surface and a system password sheet are reported", async () => {
  const driver = withFake({ FAKE_POWER: "1", FAKE_PASSWORD_ASKED: "1" });
  await driver.open(() => {});
  assert.equal(await driver.powerChoice(), true);
  assert.equal(await driver.isPasswordAsked(), true);
  driver.close();
});

// A caffeinate that notes how it was called. Waking opens a screen that only sleeps, or does what onWake says.
function fakeDisplay(t, state, { onWake = "" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-mac-awake-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [lock, calls, helperLog, caffeinate] = ["lock", "calls", "helper", "caffeinate"].map((name) => path.join(dir, name));
  fs.writeFileSync(lock, state);
  fs.writeFileSync(calls, "");
  const wake = onWake ? `echo ${onWake} > "${lock}"` : `[ "$(cat "${lock}")" = asleep ] && echo open > "${lock}"`;
  fs.writeFileSync(caffeinate, `#!/bin/sh\necho "$@" >> "${calls}"\nif [ "$1" = -u ]; then ${wake}; exit 0; fi\necho $$ > "${dir}/pid"\nexec sleep 30\n`, { mode: 0o755 });
  const driver = macosDriver({ env: { ...process.env, FAKE_LOCK: lock, FAKE_LOG: helperLog }, command: process.execPath, args: [FAKE], caffeinate, wakeWaitMs: 1500 });
  t.after(() => driver.close());
  const holderPid = () => { try { return Number(fs.readFileSync(path.join(dir, "pid"), "utf8")); } catch { return 0; } };
  return {
    driver, holderPid,
    calls: () => fs.readFileSync(calls, "utf8").split("\n").filter(Boolean),
    asked: () => fs.readFileSync(helperLog, "utf8").trim().split("\n").map((line) => JSON.parse(line).cmd),
  };
}

test("a screen locked with a password stays locked after one wake, and nothing is typed", async (t) => {
  const { driver, calls, asked } = fakeDisplay(t, "locked");
  assert.equal(await driver.isLocked({ canWake: true }), true);
  assert.deepEqual(calls(), ["-u -t 5"]);
  assert.deepEqual([...new Set(asked())], ["locked"]);
});

// The rule lives in the helper: its lines are compiled alone, on a Mac with the Swift tools.
test("a person may click a permission window, never a password one; an agent neither", { skip: process.platform !== "darwin" && "needs swiftc" }, (t) => {
  const source = fs.readFileSync(fileURLToPath(new URL("./macos/helper.swift", import.meta.url)), "utf8");
  const rules = source.split("\n").filter((line) => /^let (consentPrograms|personClickPrograms|passwordPrograms|consentRefusal|passwordRefusal)\b|^ {36}"com\.apple\./.test(line)).join("\n");
  const rule = source.match(/^func clickRefusal[\s\S]*?^}/m)[0];
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-consent-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "main.swift");
  fs.writeFileSync(file, `struct Failure: Error { let message: String; let code: String }\n${rules}\n${rule}
for bundle in ["com.apple.UserNotificationCenter", "com.apple.accessibility.universalAccessAuthWarn", "com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent", "com.apple.coreservices.uiagent", "com.apple.Notes"] {
    print(clickRefusal(bundle: bundle, byPerson: true)?.code ?? "ok", clickRefusal(bundle: bundle, byPerson: false)?.code ?? "ok")
}\n`);
  const binary = path.join(folder, "rules");
  execFileSync("/usr/bin/xcrun", ["swiftc", "-o", binary, file]);
  assert.deepEqual(execFileSync(binary, { encoding: "utf8" }).trim().split("\n"), ["ok consent", "ok consent", "consent-password consent", "consent-password consent", "consent consent", "ok ok"]);
});
