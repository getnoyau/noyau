// SPDX-License-Identifier: AGPL-3.0-only
// The lock check of the X11 driver, against a stand-in for gdbus that answers as each kind of desktop does.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { linuxX11Driver } from "./drivers/linux-x11.js";

const SHELL = "org.gnome.Shell";
const SHIELD = "org.gnome.Shell.ScreenShield";
const GNOME = "org.gnome.ScreenSaver";
const FREEDESKTOP = "org.freedesktop.ScreenSaver";
const fails = (message) => `echo "Error: GDBus.Error:org.freedesktop.DBus.Error.${message}" >&2; exit 1`;
const QUITS = fails("NoReply: Message recipient disconnected from message bus without replying");
const UNKNOWN = fails("ServiceUnknown: The name is not activatable");
const NOT_SUPPORTED = fails("NotSupported: This method is not implemented");
const NO_REPLY = fails("NoReply: Did not receive a reply. Possible causes include: the reply timeout expired");
const SILENT = "exec sleep 20";
const TRUE = 'echo "(true,)"';
const FALSE = 'echo "(false,)"';

function lockCheck(t, { running = [], shield = UNKNOWN, gnome = QUITS, freedesktop = UNKNOWN, gdm = UNKNOWN, bus = null }) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "noyau-x11-lock-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const names = ["org.freedesktop.DBus", ...running].map((name) => `'${name}'`).join(", ");
  writeFileSync(path.join(folder, "gdbus"), `#!/bin/sh
case "$*" in
  *ListNames*) ${bus || `echo "([${names}],)"`} ;;
  *"--dest ${SHIELD} "*) ${shield} ;;
  *"--dest ${GNOME} "*) ${gnome} ;;
  *"--dest ${FREEDESKTOP} "*) ${freedesktop} ;;
  *"--system --dest org.gnome.DisplayManager "*) ${gdm} ;;
esac
`, { mode: 0o755 });
  return linuxX11Driver({ env: { ...process.env, PATH: `${folder}:${process.env.PATH}` } }).isLocked();
}

test("a desktop without a running lock service counts as unlocked", async (t) => {
  assert.equal(await lockCheck(t, {}), false, "GNOME's service is installed but not running, and quits when started");
  assert.equal(await lockCheck(t, { running: [GNOME], gnome: QUITS }), false, "it quits while it is asked");
  assert.equal(await lockCheck(t, { running: [GNOME], gnome: UNKNOWN }), false);
  assert.equal(await lockCheck(t, { bus: "echo 'Error connecting: no session bus' >&2; exit 1" }), false);
});

test("a running lock service is believed, and the second one is asked when the first is gone", async (t) => {
  for (const [answer, isLocked] of [[TRUE, true], [FALSE, false]]) {
    assert.equal(await lockCheck(t, { running: [GNOME], gnome: answer }), isLocked);
    assert.equal(await lockCheck(t, { running: [FREEDESKTOP], freedesktop: answer }), isLocked);
    assert.equal(await lockCheck(t, { running: [GNOME, FREEDESKTOP], gnome: QUITS, freedesktop: answer }), isLocked);
  }
});

test("a lock service that is there and stays silent is an error, not an unlocked screen", async (t) => {
  await Promise.all([{ running: [GNOME], gnome: SILENT }, { running: [GNOME], gnome: NO_REPLY }, { running: [GNOME, FREEDESKTOP], gnome: QUITS, freedesktop: SILENT }, { bus: SILENT }]
    .map((desktop) => assert.rejects(lockCheck(t, desktop), /did not answer/, JSON.stringify(desktop))));
});

const GDM = `echo "(<'50.3'>,)"`;

test("GNOME's own shell is asked, whether its helper service runs or not", async (t) => {
  for (const [answer, isLocked] of [[TRUE, true], [FALSE, false]]) {
    assert.equal(await lockCheck(t, { running: [SHELL, SHIELD, FREEDESKTOP], shield: answer, freedesktop: NOT_SUPPORTED, gdm: GDM }), isLocked, "the helper is gone");
    assert.equal(await lockCheck(t, { running: [SHELL, SHIELD, GNOME], shield: answer, gnome: SILENT, gdm: GDM }), isLocked);
    assert.equal(await lockCheck(t, { running: [SHELL, GNOME], gnome: answer, gdm: GDM }), isLocked, "an older GNOME");
  }
});

test("GNOME that gives no answer is an error, except where it has no lock screen", async (t) => {
  const running = [SHELL, FREEDESKTOP];
  await Promise.all([{ running, freedesktop: NOT_SUPPORTED, gdm: GDM }, { running, freedesktop: FALSE, gdm: GDM }, { running, gdm: fails("AccessDenied: no") }, { running, gdm: SILENT }, { running: [...running, SHIELD, GNOME], shield: QUITS, gnome: QUITS, gdm: GDM }]
    .map((desktop) => assert.rejects(lockCheck(t, desktop), /does not say|did not answer/, JSON.stringify(desktop))));
  assert.equal(await lockCheck(t, { running, freedesktop: NOT_SUPPORTED }), false, "started without GDM");
  assert.equal(await lockCheck(t, { running, freedesktop: TRUE }), true, "another locker answers");
});

test("a lock service that only answers NotSupported counts as none", async (t) => {
  assert.equal(await lockCheck(t, { running: [FREEDESKTOP], freedesktop: NOT_SUPPORTED }), false);
});
