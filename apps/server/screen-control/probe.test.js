// SPDX-License-Identifier: AGPL-3.0-only
// "Really answering": what a playbook's launch asks before it counts on full computer control.
import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { ScreenControl } from "./manager.js";
import { ComputerBrowser } from "../computer-tab.js";

function control(behaviour = {}, options = {}) {
  const seen = [];
  const pick = () => (behaviour.reason ? { driver: null, reason: behaviour.reason } : {
    driver: {
      id: "fake",
      open: async () => { seen.push("open"); await behaviour.open?.(); },
      size: async () => { seen.push("size"); return { widthPx: 800, heightPx: 600 }; },
      close: () => seen.push("close"),
    },
  });
  return { seen, screen: new ScreenControl({ dataDir: os.tmpdir(), isEnabled: () => true, pick, ...options }) };
}

test("a screen that answers is opened, read and closed again", async () => {
  const { seen, screen } = control();
  assert.deepEqual(await screen.probe(), { ok: true });
  assert.deepEqual(seen, ["open", "size", "close"]);
  assert.equal(screen.silence(), null);
  await screen.closeAll();
});

test("a screen that fails or hangs is not answering, for a minute", async () => {
  let now = 1000;
  const broken = control({ open: async () => { throw new Error("Screen Recording is not allowed."); } }, { now: () => now });
  assert.deepEqual(await broken.screen.probe(), { ok: false, message: "Screen Recording is not allowed." });
  assert.equal(broken.screen.silence(), "Screen Recording is not allowed.");
  assert.equal(broken.seen.at(-1), "close");
  now += 61_000;
  assert.equal(broken.screen.silence(), null, "asked again later");

  const hung = control({ open: () => new Promise(() => {}) }, { probeTimeoutMs: 20 });
  assert.deepEqual(await hung.screen.probe(), { ok: false, message: "It did not answer in time." });
  const none = control({ reason: "no-display" });
  assert.equal((await none.screen.probe()).ok, false);
  await Promise.all([broken, hung, none].map((item) => item.screen.closeAll()));
});

test("a run that picked the connected Chrome keeps it, although the screen could do it", async () => {
  const screenControl = { availability: () => ({ available: true, masterEnabled: true }), isEnabled: () => true };
  const browser = new ComputerBrowser({ screenControl, prefersChrome: (id) => id === "picked" });
  assert.equal(await browser.route({ sessionId: "picked", body: { browser: "chrome", url: "https://example.com/" } }), null);
});
