// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AgentWindows, canSweep, FORGOTTEN_AFTER_MS, isForgotten, keepReason, leftOpenNote, PERSON_IDLE_MS } from "./agent-windows.js";

const PAGE = "https://example.com/a";
const entry = (extra) => ({ id: "e1", agentId: "a1", kind: "page", url: PAGE, title: "A", hasTyped: false, isKept: false, usedAt: 0, ...extra });
const seen = (extra) => ({ url: PAGE, title: "A", fields: [], hasGap: false, ...extra });

async function ledger(t, now) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "agent-windows-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return new AgentWindows({ file: path.join(folder, "windows.json"), now });
}

test("a page that shows what Noyau left there may be closed, whatever its counter says", () => {
  assert.equal(keepReason(entry(), seen()), null);
  assert.equal(keepReason(entry(), seen({ title: "(3) A" })), null);
});

test("a page Noyau did not open, or one to keep, asked about, held or typed in, stays", () => {
  assert.equal(keepReason(undefined, seen()), "unknown");
  assert.equal(keepReason(entry({ isKept: true }), seen()), "kept");
  assert.equal(keepReason(entry({ isAsked: true }), seen()), "asked");
  assert.equal(keepReason(entry({ isHeldByPage: true }), seen()), "leavePage");
  assert.equal(keepReason(entry({ hasTyped: true }), seen()), "typed");
});

test("another address or title keeps the page", () => {
  assert.equal(keepReason(entry(), seen({ url: "https://example.com/b" })), "address");
  assert.equal(keepReason(entry(), seen({ title: "Another" })), "address");
  assert.equal(keepReason(entry(), seen({ url: "" })), "address");
});

test("a filled or unknown field, or a page read in part, keeps the page", () => {
  assert.equal(keepReason(entry(), seen({ fields: [{ label: "Reply", isFilled: true }] })), "filled");
  assert.equal(keepReason(entry(), seen({ fields: [{ label: "Reply", isFilled: null }] })), "filled");
  assert.equal(keepReason(entry(), seen({ hasGap: true })), "unread");
  assert.equal(keepReason(entry(), seen({ fields: undefined })), "unread");
  assert.equal(keepReason(entry(), null), "unread");
  // A driver that gaps every page for sending still says what it really missed.
  assert.equal(keepReason(entry(), seen({ hasGap: true, isReadGapped: false })), null);
  assert.equal(keepReason(entry(), seen({ hasGap: true, isReadGapped: true })), "unread");
});

test("a page is forgotten when its agent is gone or idle for an hour, never a kept or asked one", () => {
  const facts = (extra) => ({ isAgentGone: () => false, lastActiveAt: () => null, now: FORGOTTEN_AFTER_MS - 1, ...extra });
  assert.equal(isForgotten(entry(), facts()), false);
  assert.equal(isForgotten(entry(), facts({ now: FORGOTTEN_AFTER_MS })), true);
  assert.equal(isForgotten(entry(), facts({ isAgentGone: () => true })), true);
  for (const extra of [{ isKept: true }, { isAsked: true }]) assert.equal(isForgotten(entry(extra), facts({ isAgentGone: () => true })), false);
});

test("done says in one sentence what stays open by doubt, not what was kept on purpose", () => {
  assert.equal(leftOpenNote([null, "kept", "asked"]), "");
  assert.match(leftOpenNote(["typed", "kept"]), /^One page or window you opened stays open/);
  assert.match(leftOpenNote(["typed", "unseen"]), /^2 pages or windows you opened stay open/);
});

test("tidying waits for a free screen and an idle person", () => {
  assert.equal(canSweep({ isScreenHeld: false, personIdleMs: PERSON_IDLE_MS }), true);
  assert.equal(canSweep({ isScreenHeld: true, personIdleMs: PERSON_IDLE_MS }), false);
  assert.equal(canSweep({ isScreenHeld: false, personIdleMs: 5 }), false);
  assert.equal(canSweep({ isScreenHeld: false, personIdleMs: undefined }), false);
});

test("the ledger survives a restart, never adds an unknown entry and drops day-old ones", async (t) => {
  let now = 0;
  const windows = await ledger(t, () => now);
  await windows.opened({ agentId: "a1", kind: "page", url: PAGE, title: "A" });
  const [{ id }] = await windows.of("a1");
  await Promise.all([windows.update(id, { url: "https://example.com/b" }), windows.update("unknown", { hasTyped: true })]);
  const again = new AgentWindows({ file: windows.file, now: () => now });
  assert.deepEqual((await again.load()).map(({ url }) => url), ["https://example.com/b"]);
  await again.forget(id);
  assert.deepEqual(await again.of("a1"), []);
  await again.opened({ agentId: "a1", kind: "page", url: PAGE, title: "A" });
  now = 25 * 60 * 60 * 1000;
  await again.update("unknown", {});
  assert.deepEqual(await again.of("a1"), []);
});

test("a ledger that cannot be read knows nothing", async (t) => {
  const windows = await ledger(t);
  await fs.writeFile(windows.file, "{ broken");
  assert.deepEqual(await windows.load(), []);
});
