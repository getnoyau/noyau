// SPDX-License-Identifier: AGPL-3.0-only
// Playwright's Chromium in its own memory-capped scope. Playwright starts the browser itself, so it is given a small launcher
// script instead of the binary; the script also notes the pid, the only way to end a browser that no longer answers.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SCOPE_SCRIPT, hasScopes, scopeArgs } from "./heavy-process.js";

const HEADLESS_NAMES = ["chrome-headless-shell", "headless_shell"];
const launched = new WeakMap();
const quote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

/** Launches headless Chromium with Playwright's launch options. Rejects like Playwright when the browser is not installed. */
export async function launchChromium(options = {}) {
  const { chromium } = await import("playwright");
  const binary = hasScopes() ? await headlessBinary(chromium.executablePath()) : null;
  if (!binary) return chromium.launch({ ...options, headless: true });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chromium-"));
  const pidFile = path.join(dir, "pid");
  try {
    const launcher = path.join(dir, "launch.sh");
    await fs.writeFile(launcher, launcherScript(binary, pidFile), { mode: 0o700 });
    const browser = await chromium.launch({ ...options, headless: true, executablePath: launcher });
    launched.set(browser, Number(await fs.readFile(pidFile, "utf8")));
    return browser;
  } catch {
    // A temporary folder that forbids running files, for one: the browser matters more than its scope.
    return chromium.launch({ ...options, headless: true });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Ends a browser that no longer answers, frozen (SIGSTOP) included. False when its process is unknown. */
export function killChromium(browser) {
  const pid = launched.get(browser);
  if (!(pid > 1) || !browser.isConnected()) return false;
  // Playwright starts the browser as a group leader: the group holds its helpers too.
  try { process.kill(-pid, "SIGKILL"); return true; } catch { return false; }
}

// Without the session bus: through it, Chromium moves itself to a scope of its own, which has no cap.
export function launcherScript(binary, pidFile) {
  const command = ["env", "DBUS_SESSION_BUS_ADDRESS=disabled:", binary];
  return `#!/bin/sh\necho $$ > ${quote(pidFile)}\nset -- ${[...scopeArgs("agent-browser"), ...command].map(quote).join(" ")} "$@"\n${SCOPE_SCRIPT}\n`;
}

// Playwright only names the full Chromium; its headless build sits next to it, under the same revision.
async function headlessBinary(fullPath) {
  const [, cache, revision] = /^(.*)[\\/]chromium-(\d+)[\\/]/.exec(fullPath) || [];
  if (!cache) return null;
  const root = path.join(cache, `chromium_headless_shell-${revision}`);
  for (const entry of await fs.readdir(root).catch(() => [])) {
    for (const name of HEADLESS_NAMES) {
      const file = path.join(root, entry, name);
      if (await fs.access(file, fs.constants.X_OK).then(() => true, () => false)) return file;
    }
  }
  return null;
}
