// SPDX-License-Identifier: AGPL-3.0-only
// The real driver on a private virtual display: never the screen of whoever runs the tests. Skipped without Xvfb.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { linuxX11Driver } from "./drivers/linux-x11.js";

const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const isMissing = process.platform !== "linux" || !["Xvfb", "zenity", "dbus-run-session"].every(has);

test("typing is refused when the reader fails, not on a desktop without the accessibility service", { skip: isMissing && "needs Xvfb", timeout: 60_000 }, async (t) => {
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const [line] = await once(server.stdio[3], "data");
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reader-"));
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", PATH: `${bin}:${process.env.PATH}`, DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" };
  delete env.WAYLAND_DISPLAY;
  delete env.AT_SPI_BUS_ADDRESS;
  const driver = linuxX11Driver({ env });
  t.after(async () => { driver.close(); server.kill(); await once(server, "exit"); await fs.rm(bin, { recursive: true, force: true }); });
  assert.equal(await driver.isPasswordFocused(), false);
  await fs.writeFile(path.join(bin, "python3"), "#!/bin/sh\necho 'TimeoutError: no answer' >&2\nexit 1\n", { mode: 0o755 });
  await assert.rejects(driver.isPasswordFocused(), /no answer/);
  assert.equal(await driver.fieldValue(), null);
  assert.equal((await driver.readPage()).note, "The accessibility service did not answer: use screenshots.");
});
