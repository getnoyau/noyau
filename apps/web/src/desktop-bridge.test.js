// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { desktopAlertText } from "./desktop-bridge.js";

const now = Date.parse("2026-12-07T10:00:00Z");
const at = new Date(now - 30_000).toISOString();

test("desktop alerts show what the agent said, after the project", () => {
  const session = { name: "Atlas", lastAlert: { kind: "done", excerpt: "48 tests passed.", at } };
  assert.equal(desktopAlertText("done", session, "Shop", now).body, "Shop · 48 tests passed.");
});

test("a permission request is named as such", () => {
  const session = { name: "Atlas", lastAlert: { kind: "waiting", ask: "approval", excerpt: "Claude needs your permission to use Bash", at } };
  const text = desktopAlertText("waiting", session, "", now);
  assert.match(text.title, /Atlas/);
  assert.notEqual(text.title, desktopAlertText("waiting", { name: "Atlas" }, "", now).title);
  assert.equal(text.body, "Claude needs your permission to use Bash");
});

test("an old or unrelated excerpt is not reused", () => {
  const stale = { name: "Atlas", lastAlert: { kind: "done", excerpt: "old", at: new Date(now - 3_600_000).toISOString() } };
  assert.equal(desktopAlertText("done", stale, "Shop", now).body, "Shop");
  const other = { name: "Atlas", lastAlert: { kind: "waiting", excerpt: "question", at } };
  assert.equal(desktopAlertText("done", other, "", now).body, "");
});
