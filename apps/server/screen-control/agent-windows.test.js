// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AgentWindows, canSweep, FORGOTTEN_AFTER_MS, isForgotten, keepReason, leftOpenNote, PERSON_IDLE_MS } from "./agent-windows.js";

const PAGE = "https://example.com/a";
const entry = (extra) => ({ agentId: "a1", browser: "firefox", windowId: 7, tabs: [{ url: PAGE }], hasTyped: false, isKept: false, usedAt: 0, ...extra });
const seen = (extra) => ({ tabs: 1, url: PAGE, fields: [], hasGap: false, ...extra });

async function ledger(t, now) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "agent-windows-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return new AgentWindows({ file: path.join(folder, "windows.json"), now });
}

test("a window that shows what Noyau left there may be closed", () => {
  assert.equal(keepReason(entry(), seen()), null);
});

test("a window Noyau did not open, or one to keep, stays", () => {
  assert.equal(keepReason(undefined, seen()), "unknown");
  assert.equal(keepReason(entry({ isKept: true }), seen()), "kept");
});

test("a window the agent typed in stays", () => {
  assert.equal(keepReason(entry({ hasTyped: true }), seen()), "typed");
});

test("another number of tabs, or a number that is not known, keeps the window", () => {
  assert.equal(keepReason(entry(), seen({ tabs: 2 })), "tabs");
  assert.equal(keepReason(entry(), seen({ tabs: null })), "tabs");
});

test("another address keeps the window", () => {
  assert.equal(keepReason(entry(), seen({ url: "https://example.com/b" })), "address");
  assert.equal(keepReason(entry(), seen({ url: "" })), "address");
});

test("a filled field, or a page read in part, keeps the window", () => {
  assert.equal(keepReason(entry(), seen({ fields: [{ label: "Reply", isFilled: true }] })), "filled");
  assert.equal(keepReason(entry(), seen({ hasGap: true })), "unread");
  assert.equal(keepReason(entry(), seen({ fields: undefined })), "unread");
  assert.equal(keepReason(entry(), null), "unread");
});

test("a window is forgotten when its agent is gone or idle for an hour, never a kept one", () => {
  const facts = (extra) => ({ isAgentGone: () => false, lastActiveAt: () => 0, now: FORGOTTEN_AFTER_MS - 1, ...extra });
  assert.equal(isForgotten(entry(), facts()), false);
  assert.equal(isForgotten(entry(), facts({ now: FORGOTTEN_AFTER_MS })), true);
  assert.equal(isForgotten(entry(), facts({ isAgentGone: () => true })), true);
  assert.equal(isForgotten(entry({ isKept: true }), facts({ isAgentGone: () => true })), false);
});

test("a window where the person was asked to act waits for the answer", async (t) => {
  const windows = await ledger(t);
  await windows.opened({ agentId: "a1", browser: "firefox", windowId: 7, url: PAGE });
  await windows.asked(7);
  const [waiting] = await windows.of("a1");
  assert.equal(keepReason(waiting, seen()), "asked");
  assert.equal(isForgotten(waiting, { isAgentGone: () => true, lastActiveAt: () => 0, now: FORGOTTEN_AFTER_MS }), false);
  await windows.answered(7);
  assert.equal(keepReason((await windows.of("a1"))[0], seen()), null);
});

test("a page that asked to stay keeps its window", async (t) => {
  const windows = await ledger(t);
  await windows.opened({ agentId: "a1", browser: "firefox", windowId: 7, url: PAGE });
  await windows.heldByPage(7);
  assert.equal(keepReason((await windows.of("a1"))[0], seen()), "leavePage");
});

test("done says in one sentence what stays open by doubt, not what was kept on purpose", () => {
  assert.equal(leftOpenNote([null, "kept", "asked"]), "");
  assert.match(leftOpenNote(["typed", "kept"]), /^One browser window stays open/);
  assert.match(leftOpenNote(["typed", "tabs"]), /^2 browser windows stay open/);
});

test("tidying waits for a free screen and an idle person", () => {
  assert.equal(canSweep({ isScreenHeld: false, personIdleMs: PERSON_IDLE_MS }), true);
  assert.equal(canSweep({ isScreenHeld: true, personIdleMs: PERSON_IDLE_MS }), false);
  assert.equal(canSweep({ isScreenHeld: false, personIdleMs: 5 }), false);
  assert.equal(canSweep({ isScreenHeld: false, personIdleMs: undefined }), false);
});

test("an agent goes back to its own tab of the same site only", async (t) => {
  const windows = await ledger(t);
  await windows.opened({ agentId: "a1", browser: "firefox", windowId: 7, url: PAGE });
  assert.deepEqual(await windows.siteTab("a1", "firefox", "https://example.com/other"), { windowId: 7, url: PAGE });
  assert.equal(await windows.siteTab("a2", "firefox", PAGE), null);
  assert.equal(await windows.siteTab("a1", "chrome", PAGE), null);
  assert.equal(await windows.siteTab("a1", "firefox", "https://example.org/a"), null);
  await windows.typed(7);
  assert.equal(await windows.siteTab("a1", "firefox", PAGE), null);
});

test("the ledger survives a restart, follows the page and never adds an unknown window", async (t) => {
  const windows = await ledger(t, () => 42);
  await windows.opened({ agentId: "a1", browser: "firefox", windowId: 7, url: PAGE });
  await Promise.all([windows.moved(7, PAGE, "https://example.com/b"), windows.addTab(7, "https://example.org/"), windows.typed(99)]);
  const again = new AgentWindows({ file: windows.file });
  assert.deepEqual((await again.of("a1")).map(({ tabs, usedAt }) => ({ tabs, usedAt })), [{ tabs: [{ url: "https://example.com/b" }, { url: "https://example.org/" }], usedAt: 42 }]);
  assert.equal((await again.load()).length, 1);
  await again.forget(7);
  assert.deepEqual(await again.of("a1"), []);
});

test("a ledger that cannot be read knows no window", async (t) => {
  const windows = await ledger(t);
  await fs.writeFile(windows.file, "{ broken");
  assert.deepEqual(await windows.load(), []);
});
