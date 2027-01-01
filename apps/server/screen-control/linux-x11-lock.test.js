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

test("a running lock service is believed, and the second one is asked when the first is gone", async (t) => {
  for (const [answer, isLocked] of [[TRUE, true], [FALSE, false]]) {
    assert.equal(await lockCheck(t, { running: [GNOME], gnome: answer }), isLocked);
    assert.equal(await lockCheck(t, { running: [FREEDESKTOP], freedesktop: answer }), isLocked);
    assert.equal(await lockCheck(t, { running: [GNOME, FREEDESKTOP], gnome: QUITS, freedesktop: answer }), isLocked);
  }
});

const GDM = `echo "(<'50.3'>,)"`;

test("GNOME that gives no answer is an error, except where it has no lock screen", async (t) => {
  const running = [SHELL, FREEDESKTOP];
  await Promise.all([{ running, freedesktop: NOT_SUPPORTED, gdm: GDM }, { running, freedesktop: FALSE, gdm: GDM }, { running, gdm: fails("AccessDenied: no") }, { running, gdm: SILENT }, { running: [...running, SHIELD, GNOME], shield: QUITS, gnome: QUITS, gdm: GDM }]
    .map((desktop) => assert.rejects(lockCheck(t, desktop), /does not say|did not answer/, JSON.stringify(desktop))));
  assert.equal(await lockCheck(t, { running, freedesktop: NOT_SUPPORTED }), false, "started without GDM");
  assert.equal(await lockCheck(t, { running, freedesktop: TRUE }), true, "another locker answers");
});
