// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ChromeProfiles, chromeInstall, claudeAccountEmail } from "./chrome-profiles.js";

test("loads the Chrome profile of the Claude account, on the extension reconnect URL when asked", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chrome-profiles-"));
  const localState = path.join(root, "Local State");
  await fs.writeFile(localState, JSON.stringify({ profile: { info_cache: { Default: { name: "Pro", user_name: "b@example.com" }, "Profile 1": { name: "Perso", user_name: "A@example.com" } } } }));
  const calls = []; let clock = 0;
  const profiles = new ChromeProfiles({ install: chromeInstall("linux"), localState, env: {}, now: () => clock, spawn: (binary, args, options) => { calls.push([binary, args, options.env.DISPLAY]); return { unref() {} }; } });
  const result = await profiles.ensure("a@example.com");
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["google-chrome", ["--force-renderer-accessibility", "--profile-directory=Profile 1", "--no-startup-window"], ":0"]]);
  await profiles.ensure("a@example.com", { force: true, reconnect: true });
  assert.deepEqual(calls[1][1], ["--force-renderer-accessibility", "--profile-directory=Profile 1", "https://clau.de/chrome/reconnect"]);
  assert.equal((await profiles.ensure("a@example.com")).launched, false);
  assert.equal((await profiles.ensure("a@example.com", { force: true })).launched, true);
  assert.match((await profiles.ensure("c@example.com")).reason, /No Chrome profile is signed in/);
  await fs.writeFile(path.join(root, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "A@Example.com", accountUuid: "x" } }));
  assert.equal(await claudeAccountEmail(root), "a@example.com");
});

test("Chrome is lent to one agent at a time, in order, only with enough memory", async () => {
  const { ChromeLock } = await import("./chrome-profiles.js");
  let clock = 0, free = 8000, tabs = 3; const gone = new Set();
  const lock = new ChromeLock({ memory: async () => free, renderers: async () => tabs, alive: (id) => !gone.has(id), now: () => clock, idleMs: 1000, minFreeMb: 3000, maxRenderers: 10 });
  assert.equal((await lock.acquire("a")).granted, true);
  assert.deepEqual(await lock.acquire("b"), { granted: false, position: 1, reason: "Another agent is using Chrome." });
  assert.equal((await lock.acquire("c")).position, 2);
  assert.equal((await lock.acquire("c")).reason, "Another agent is using Chrome.");
  lock.release("a");
  assert.equal((await lock.acquire("c")).granted, false, "c must wait for b");
  free = 1000;
  assert.match((await lock.acquire("b")).reason, /Not enough free memory/);
  free = 8000; tabs = 40;
  assert.match((await lock.acquire("b")).reason, /Trop d'onglets/);
  tabs = 3;
  assert.equal((await lock.acquire("b")).granted, true);
  clock = 5000;
  assert.equal(lock.status("c").holder, null, "idle lock expires");
  gone.add("c");
  assert.equal(lock.status("c").position, null, "stopped agents leave the queue");
});

test("Chrome waits while another agent controls the screen", async () => {
  const { ChromeLock } = await import("./chrome-profiles.js");
  let onScreen = "b";
  const lock = new ChromeLock({ memory: async () => 8000, renderers: async () => 1, isScreenTaken: (id) => Boolean(onScreen) && onScreen !== id });
  assert.match((await lock.acquire("a")).reason, /controlling this computer's screen/);
  onScreen = null;
  assert.equal((await lock.acquire("a")).granted, true);
});

test("openPage opens an address in the profile signed in to the account, and says when there is none", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chrome-open-"));
  const localState = path.join(root, "Local State");
  await fs.writeFile(localState, JSON.stringify({ profile: { info_cache: { "Profile 1": { name: "Pro", user_name: "a@example.com" } } } }));
  const launches = [];
  const profiles = new ChromeProfiles({ install: chromeInstall("linux"), localState, env: {}, spawn: (_binary, args) => { launches.push(args); return { unref() {} }; } });
  await profiles.openPage("a@example.com", "https://example.com/");
  assert.deepEqual(launches, [["--force-renderer-accessibility", "--profile-directory=Profile 1", "https://example.com/"]]);
  await assert.rejects(profiles.openPage("b@example.com", "https://example.com/"), { statusCode: 409 });
  const windows = [];
  const beside = new ChromeProfiles({ localState: profiles.localState, launchArgs: [], spawn: (_command, args) => { windows.push(args); return {}; } });
  await beside.openPage("a@example.com", "https://example.com/", { isNewWindow: true });
  await beside.openPage("b@example.com", "https://example.com/", { isNewWindow: true });
  assert.deepEqual(windows.map((args) => args.filter((arg) => arg !== "--force-renderer-accessibility")), [["--profile-directory=Profile 1", "--new-window", "https://example.com/"], ["--new-window", "https://example.com/"]], "a window beside opens in the Chrome in use when no profile has that address");
  await fs.rm(root, { recursive: true, force: true });
});

test("waitConnected returns once a new native host socket appears, after the relay grace", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chrome-wait-"));
  const localState = path.join(root, "Local State");
  await fs.writeFile(localState, JSON.stringify({ profile: { info_cache: { "Profile 1": { name: "Pro", user_name: "a@example.com" } } } }));
  let clock = 0; let polls = 0; const slept = []; const launches = [];
  const profiles = new ChromeProfiles({ install: chromeInstall("linux"), localState, env: {}, now: () => clock, graceMs: 12_000,
    sleep: async (ms) => { slept.push(ms); clock += ms; },
    sockets: async () => (++polls >= 3 ? ["old.sock", "new.sock"] : ["old.sock"]),
    spawn: (binary, args) => { launches.push(args); return { unref() {} }; } });
  const result = await profiles.waitConnected("a@example.com", { before: ["old.sock"] });
  assert.equal(result.connected, true);
  assert.equal(slept.at(-1), 12_000);
  const lost = new ChromeProfiles({ install: chromeInstall("linux"), localState, env: {}, now: () => clock, sleep: async (ms) => { clock += ms; }, sockets: async () => [], spawn: (binary, args) => { launches.push(args); return { unref() {} }; } });
  clock = 0;
  assert.equal((await lost.waitConnected("a@example.com", { timeoutMs: 10_000 })).connected, false);
  assert.equal(launches.length, 1, "une relance de la reconnexion à mi-parcours");
});

test("on a Mac Chrome is read and started where macOS keeps it", () => {
  const mac = chromeInstall("darwin", "/Users/x");
  assert.equal(mac.localState, "/Users/x/Library/Application Support/Google/Chrome/Local State");
  assert.deepEqual([mac.binary, ...mac.launchArgs], ["/usr/bin/open", "-n", "-a", "Google Chrome", "--args"]);
  assert.deepEqual(chromeInstall("linux", "/home/x"), { localState: "/home/x/.config/google-chrome/Local State", binary: "google-chrome", launchArgs: [] });
});
