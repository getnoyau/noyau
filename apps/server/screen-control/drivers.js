// SPDX-License-Identifier: AGPL-3.0-only
// Picks the screen driver of this computer. Drivers are files in drivers/ (one per way of controlling a screen) and are
// found by themselves: add drivers/<name>.js, no shared file changes. The contract is in drivers/README.md.
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIRECTORY = fileURLToPath(new URL("./drivers/", import.meta.url));

async function loadDrivers() {
  const loaded = [];
  for (const file of fs.readdirSync(DIRECTORY).filter((name) => name.endsWith(".js") && !name.endsWith(".test.js")).sort()) {
    const module = await import(pathToFileURL(`${DIRECTORY}${file}`).href);
    if (module.info && typeof module.detect === "function" && typeof module.create === "function") loaded.push(module);
  }
  return loaded.sort((a, b) => (b.info.priority || 0) - (a.info.priority || 0));
}

export const DRIVERS = await loadDrivers();

// Why a screen cannot be controlled, in one sentence: the base reasons here, the others from the drivers.
export const UNAVAILABLE = {
  macos: "Screen control is not available yet on macOS.",
  windows: "Screen control is not available yet on Windows.",
  "no-display": "This computer has no screen session Noyau can control.",
  unsupported: "Screen control is not available yet on this system.",
  ...Object.assign({}, ...DRIVERS.map((module) => module.info.messages || {})),
};

const PLATFORM_REASON = { darwin: "macos", win32: "windows" };

// -> { driver } or { reason }: the first driver of this platform (highest priority first) that can run here wins;
// without one, the reason of the best candidate, else "macos", "windows" or "unsupported".
export function pickDriver({ platform = process.platform, env = process.env, drivers = DRIVERS, ...detectOptions } = {}) {
  const candidates = drivers.filter((module) => module.info.platforms.includes(platform));
  let firstReason = null;
  for (const module of candidates) {
    const verdict = module.detect({ env, platform, ...detectOptions });
    if (verdict.available) return { driver: module.create({ env }), reason: null };
    // isFinal: no other driver may stand in (under WSL, one for Linux would drive the wrong screen).
    if (verdict.isFinal) return { driver: null, reason: verdict.reason };
    // isElsewhere: a driver for another kind of computer, whose reason would hide the one of this computer's own.
    if (!verdict.isElsewhere) firstReason ||= verdict.reason;
  }
  return { driver: null, reason: firstReason || PLATFORM_REASON[platform] || "unsupported" };
}
