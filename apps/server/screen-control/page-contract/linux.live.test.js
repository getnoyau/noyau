// SPDX-License-Identifier: AGPL-3.0-only
// The contract of page-contract/contract.js on Linux: a real Chrome on a display of its own, read by the driver's own reader.
// Another computer adds its file next to this one: same pages, same checks, its own driver.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkChanging, checkDocument, checkDraft, checkLong, checkNamed, checkWindow } from "./contract.js";
import { POSTS, THREADS_COMMENT, TITLES, startSite } from "./site.js";

const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const canRun = process.platform === "linux" && process.env.NOYAU_PAGE_LIVE === "1" && ["Xvfb", "google-chrome", "dbus-run-session", "openssl"].every(has);
const READER = fileURLToPath(new URL("../drivers/page-reader.py", import.meta.url));
const LOOKS = 20;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// check(document) throws until what is read is right.
async function readUntil(t, { network = "youtube", kind = "post", address = POSTS[network] }, check) {
  const site = await startSite();
  site.kind = kind;
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-page-contract-"));
  const started = [];
  t.after(async () => {
    for (const child of started.reverse()) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } }
    await site.stop();
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  const screen = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x900x24", "-nolisten", "tcp"], { detached: true, stdio: ["ignore", "ignore", "ignore", "pipe"] });
  started.push(screen);
  const env = { ...process.env, DISPLAY: `:${String((await once(screen.stdio[3], "data"))[0]).trim()}`, XDG_SESSION_TYPE: "x11", GNOME_ACCESSIBILITY: "1", HOME: folder };
  delete env.WAYLAND_DISPLAY;
  // Chrome and the reader on the same private bus, where nothing of the machine's own desktop shows.
  const bus = spawn("dbus-run-session", ["--", "sh", "-c", "echo $DBUS_SESSION_BUS_ADDRESS; exec sleep 100"], { env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
  started.push(bus);
  env.DBUS_SESSION_BUS_ADDRESS = String((await once(bus.stdout, "data"))[0]).trim();
  const chrome = spawn("google-chrome", [`--user-data-dir=${path.join(folder, "chrome")}`, "--force-renderer-accessibility", ...site.flags, "--window-position=0,0", "--window-size=1200,860", address], { env, detached: true, stdio: "ignore" });
  started.push(chrome);
  const title = `Version 2 is out - ${TITLES[network]} - Google Chrome`;
  let last = null;
  let failure = new Error("Chrome showed nothing");
  for (let look = 0; look < LOOKS; look += 1) {
    await pause(1000);
    last = JSON.parse(execFileSync("python3", [READER, "document", JSON.stringify({ pid: chrome.pid, title })], { env, encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "ignore"] }));
    if (!last.lines?.length) continue;
    try { check(last, site); return; } catch (error) { failure = error; }
  }
  failure.message += `\n${JSON.stringify(last).slice(0, 6000)}`;
  throw failure;
}

const options = { skip: !canRun, timeout: 100_000 };
for (const network of Object.keys(POSTS)) {
  test(`${network}: the whole page, in order, with its addresses and the places of its buttons`, options, (t) => readUntil(t, { network }, (document, site) => checkDocument(network, document, { places: site.places[network] })));
}
test("an answer typed but not sent is never told as a line of the page", options, (t) => readUntil(t, { kind: "draft" }, checkDraft));
test("a window open over the page is told apart from it", options, (t) => readUntil(t, { kind: "window", network: "threads", address: THREADS_COMMENT }, checkWindow));
test("a link or a button around a box is never named with what is typed in it", options, (t) => readUntil(t, { kind: "named" }, checkNamed));
test("a page too long to be read says that its end is missing", options, (t) => readUntil(t, { kind: "long" }, checkLong));
test("a page that changes while it is read never hides a hole", options, async (t) => {
  // Every reading counts: readUntil tries again after a failure, which would forget the one that hid a hole.
  const readings = [];
  await readUntil(t, { kind: "changing" }, (document) => {
    let hidden = null;
    try { checkChanging(document); } catch (error) { hidden = error.message; }
    readings.push({ hasGap: document.hasGap, hidden });
    if (readings.length < 15) throw new Error("once more");
  });
  t.diagnostic(`${readings.length} readings: ${readings.filter(({ hasGap }) => hasGap).length} said to have a hole, ${readings.filter(({ hidden }) => hidden).length} that hid one`);
  assert.deepEqual(readings.flatMap(({ hidden }) => hidden || []), []);
});
