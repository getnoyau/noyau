// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

// Needs a Mac with a session (WebKit): NOYAU_SWIFT_TESTS=1 node --test test/ios-frame-guard.test.js
const canRun = process.platform === "darwin" && process.env.NOYAU_SWIFT_TESTS === "1";

const options = { skip: !canRun && "needs a Mac and NOYAU_SWIFT_TESTS=1", timeout: 180_000 };

async function buildCheck(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "frame-guard-"));
  onTeardown(t, () => removeTempDir(dir));
  const main = path.join(dir, "main.swift");
  await fs.copyFile("test/fixtures/frame-guard-check.swift", main);
  execFileSync("swiftc", ["-o", path.join(dir, "check"), "apps/mobile/ios/App/App/NoyauFrameGuard.swift", main]);
  return async (...args) => JSON.parse((await promisify(execFile)(path.join(dir, "check"), args)).stdout);
}

test("iOS: only the app's page in the main frame reaches native code", options, async (t) => {
  const reached = await buildCheck(t);
  const [guarded, open] = await Promise.all([reached("guarded"), reached("open")]);
  assert.deepEqual(guarded, ["main", "prompt-main"]);
  for (const name of ["same-origin-frame", "preview", "prompt-preview", "left-preview", "navigated", "foreign-main"]) assert.ok(open.includes(name), `without the guard, ${name} gets through`);
});

// serverURL as NoyauBridgeViewController.swift and Capacitor set it, then the pages of the app and pages that only look like them.
const LOCAL = "capacitor://localhost";
const ORIGINS = [
  { name: "store app, bundled or downloaded UI", server: LOCAL, pages: [`${LOCAL}/index.html`, `${LOCAL}/?view=settings`], foreign: ["https://localhost/", "capacitor://other/"] },
  { name: "tracked capacitor.config.json", server: "https://localhost:4242", pages: ["https://localhost:4242/", `${LOCAL}/index.html`], foreign: ["https://localhost/", "http://localhost:4242/"] },
  { name: "instance on the default port", server: "https://noyau.example.com", pages: ["https://noyau.example.com/?view=home", "https://noyau.example.com:443/", "https://NOYAU.example.com/", `${LOCAL}/index.html`], foreign: ["https://noyau.example.com:8443/", "https://example.com/"] },
  { name: "instance on an IPv4 address", server: "https://192.168.1.20:4242", pages: ["https://192.168.1.20:4242/", `${LOCAL}/index.html`], foreign: ["https://192.168.1.20/"] },
  { name: "instance on an IPv6 address", server: "https://[fd00::20]:4242", pages: ["https://[fd00::20]:4242/", `${LOCAL}/index.html`], foreign: ["https://[fd00::21]:4242/"] },
];

test("iOS: every origin of the app's own page keeps its plugins and its cookies", options, async (t) => {
  const reached = await buildCheck(t);
  await Promise.all(ORIGINS.map(async ({ name, server, pages, foreign }) => {
    assert.deepEqual(await reached("origins", server, ...pages, ...foreign), pages.flatMap((page) => [page, `prompt-${page}`]).sort(), name);
  }));
});
