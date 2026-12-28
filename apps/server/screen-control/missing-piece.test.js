// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { UNAVAILABLE } from "./drivers.js";
import { createHelperPermissions, missingPiece } from "./missing-piece.js";

const NOW = Date.parse("2026-12-28T09:00:00Z");
const can = { available: true, reason: null, message: "", masterEnabled: true };
const cannot = (reason) => ({ available: false, reason, message: UNAVAILABLE[reason], masterEnabled: true });
const ask = (extra = {}) => missingPiece({ availability: can, isOwner: true, isAllowed: true, permissions: { screen: true, accessibility: true, input: true }, ...extra });
const PIECES = {
  screenHelper: ask({ availability: cannot("macos-helper") }),
  screenPermission: ask({ permissions: { screen: false, accessibility: true } }),
  screenOff: ask({ availability: { ...can, masterEnabled: false } }),
  screenNotAllowed: ask({ isAllowed: false }),
  screenShared: ask({ isAllowed: false, isShared: true }),
  screenUnavailable: ask({ availability: cannot("no-display") }),
  screenNotOwner: ask({ isOwner: false }),
};

test("each missing piece of computer control has its own code, sentence and step", () => {
  assert.equal(ask(), null);
  assert.equal(ask({ permissions: null }), null, "permissions nobody has read yet are not called missing");
  for (const [code, piece] of Object.entries(PIECES)) {
    assert.equal(piece.code, code);
    assert.doesNotMatch(piece.message, /chrome/i, code);
    assert.equal(piece.action, ["screenUnavailable", "screenNotOwner"].includes(code) ? null : "computer", code);
    assert.equal(piece.alsoAction, "chrome", "Noyau for Chrome is only the second way");
  }
  assert.equal(new Set(Object.values(PIECES).map(({ message }) => message)).size, 7);
  assert.match(PIECES.screenShared.message, /project's own settings/);
  assert.equal(ask({ isShared: true }), null, "a shared project allowed by its own setting misses nothing");
  assert.match(PIECES.screenPermission.message, /Screen Recording/);
  assert.match(ask({ permissions: { screen: false, accessibility: false } }).message, /Screen Recording and Accessibility/);
  for (const reason of ["macos-old", "wayland-deps", "windows", "unsupported"]) assert.equal(ask({ availability: cannot(reason) }).message, UNAVAILABLE[reason]);
});

test("the helper is asked rarely, more often while a permission is missing, and never waited for long", async () => {
  const clock = { now: NOW };
  let asked = 0;
  let permissions = { screen: false, accessibility: true };
  const helper = createHelperPermissions({ now: () => clock.now, status: async () => { asked += 1; return { installed: true, permissions }; } });
  assert.equal(helper.current(), null);
  await Promise.all([helper.refresh(), helper.refresh()]);
  await helper.refresh();
  assert.equal(asked, 1);
  permissions = { screen: true, accessibility: true };
  clock.now += 15_000;
  await helper.refresh();
  assert.deepEqual([asked, helper.current()], [2, permissions]);
  clock.now += 60_000;
  await helper.refresh();
  assert.equal(asked, 2, "given: not asked again every time the page is read");
  const silent = createHelperPermissions({ status: () => new Promise(() => {}), waitMs: 5 });
  await silent.refresh();
  assert.equal(silent.current(), null);
  const broken = createHelperPermissions({ status: async () => { throw new Error("gone"); } });
  await broken.refresh();
  assert.equal(broken.current(), null);
});

test("a service made before the helper comes before the helper itself, and a permission given is read from the same status", async () => {
  const availability = { available: false, reason: "macos-helper", message: "install it", masterEnabled: true };
  const helper = createHelperPermissions({ status: async () => ({ installed: false, permissions: null, service: { reason: "option-missing" } }) });
  await helper.refresh();
  assert.equal(missingPiece({ availability, isOwner: true, isAllowed: true, permissions: helper.current() }).code, "screenService");
  assert.equal(missingPiece({ availability, isOwner: true, isAllowed: true }).code, "screenHelper");
  assert.equal(missingPiece({ availability: { ...availability, reason: "wayland-consent" }, isOwner: true }).action, "computer");
});
