// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MissionBrowsers } from "./manager.js";
import { bounded } from "./bounded.js";
import { encodeVideo } from "./recording.js";

const hasSystemd = spawnSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "true"], { stdio: "ignore", timeout: 5000 }).status === 0;
const never = () => new Promise(() => {});
let chromiumAvailable = true;
try {
  const { chromium } = await import("playwright");
  await (await chromium.launch({ headless: true })).close();
} catch { chromiumAvailable = false; }

async function tmpDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "frozen-browser-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

// Every descendant of this test that runs Chromium.
function chromiumPids() {
  const rows = execFileSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8" }).trim().split("\n").map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
  const mine = new Set([process.pid]);
  for (let size = 0; size !== mine.size;) { size = mine.size; for (const [, pid, parent] of rows) if (mine.has(Number(parent))) mine.add(Number(pid)); }
  return rows.filter(([, pid, , args]) => mine.has(Number(pid)) && /headless.shell/.test(args)).map(([, pid]) => Number(pid));
}

test("every call into a browser that never answers fails in time, nested objects included", async () => {
  let timeouts = 0;
  const page = bounded({ evaluate: never, keyboard: { type: never }, locator: () => ({ first: () => ({ click: never }) }), url: () => "about:blank" }, { limitMs: 20, onTimeout: () => { timeouts += 1; } });
  await assert.rejects(page.evaluate(), { statusCode: 504 });
  await assert.rejects(page.keyboard.type("a"), { statusCode: 504 });
  await assert.rejects(page.locator("b").first().click(), { statusCode: 504 });
  assert.equal(timeouts, 3);
  assert.equal(page.url(), "about:blank");
});

test("one stuck page does not end the browser of the others", async (t) => {
  let killed = 0;
  const browser = { newBrowserCDPSession: async () => ({ send: async () => ({}), detach: async () => {} }) };
  const browsers = new MissionBrowsers({ dataDir: await tmpDir(t), kill: () => { killed += 1; }, pingLimitMs: 50 });
  t.after(() => browsers.closeAll());
  browsers.browser = browser;
  await browsers.checkBrowser(browser);
  assert.deepEqual([killed, browsers.browser], [0, browser]);
  browser.newBrowserCDPSession = never;
  await Promise.all([browsers.checkBrowser(browser), browsers.checkBrowser(browser)]);
  assert.deepEqual([killed, browsers.browser], [1, null], "a browser that answers nothing is ended once");
});

test("a frozen Chromium (SIGSTOP): calls fail, the process is ended and the next open works", { skip: (!chromiumAvailable && "Chromium for playwright is not installed") || (process.platform !== "linux" && "Linux only"), timeout: 60_000 }, async (t) => {
  const browsers = new MissionBrowsers({ dataDir: await tmpDir(t), callLimitMs: 1000, pingLimitMs: 1000 });
  t.after(() => browsers.closeAll());
  const session = await browsers.open("agent-one");
  const closed = new Promise((resolve) => session.subscribe((event) => { if (event === "closed") resolve(); }));
  const frozen = chromiumPids();
  assert.ok(frozen.length > 1);
  if (hasSystemd) for (const pid of frozen) assert.match(await fs.readFile(`/proc/${pid}/cgroup`, "utf8"), /noyau-heavy-agent-browser-/, "every process stays under the cap");
  for (const pid of frozen) process.kill(pid, "SIGSTOP");
  await assert.rejects(session.read(), { statusCode: 504 });
  await closed;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(chromiumPids().filter((pid) => frozen.includes(pid)), []);
  const next = await browsers.open("agent-one");
  assert.equal(typeof (await next.read()).text, "string");
});

test("closing a frozen Chromium does not hold the server's shutdown", { skip: (!chromiumAvailable && "Chromium for playwright is not installed") || (process.platform !== "linux" && "Linux only"), timeout: 30_000 }, async (t) => {
  const browsers = new MissionBrowsers({ dataDir: await tmpDir(t), callLimitMs: 500 });
  await browsers.open("agent-one");
  for (const pid of chromiumPids()) process.kill(pid, "SIGSTOP");
  const startedAt = Date.now();
  await browsers.closeAll();
  assert.ok(Date.now() - startedAt < 8000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(chromiumPids(), []);
});

test("a video encoder that dies ends the recording instead of holding it", { skip: process.platform === "win32", timeout: 10_000 }, async (t) => {
  const dir = await tmpDir(t);
  const ffmpegPath = path.join(dir, "ffmpeg");
  await fs.writeFile(ffmpegPath, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await fs.mkdir(path.join(dir, "frames"));
  await fs.writeFile(path.join(dir, "frames", "000000.jpg"), Buffer.alloc(4 * 2 ** 20));
  const frames = [{ name: "000000.jpg", offsetMs: 0 }];
  assert.equal(await encodeVideo({ dir, frames, endOffsetMs: 3000, ffmpegPath }), false);
});
