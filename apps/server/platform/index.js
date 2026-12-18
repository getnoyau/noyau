// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Platform layer: processes, memory, CPU, priorities, network, URL opening and service, per system.
// On a system with no equivalent, the function returns a neutral value (empty list, null): the caller disables itself.
import { spawn } from "node:child_process";
import * as linux from "./linux.js";
import * as darwin from "./darwin.js";
import * as win32 from "./win32.js";

const IMPLEMENTATIONS = { linux, darwin, win32 };

// NOYAU_PLATFORM is for tests and diagnostics; other Unixes (FreeBSD…) fall back to macOS (ps, no /proc).
export function platformFor(id = process.env.NOYAU_PLATFORM || process.platform) {
  return IMPLEMENTATIONS[id] || (id === "android" ? linux : darwin);
}

const platform = platformFor();
export default platform;
export const { name, capabilities, procRoot, TICKS_PER_SECOND } = platform;

export function openUrl(url, { implementation = platform, spawnImpl = spawn } = {}) {
  if (!/^https?:\/\//.test(String(url))) throw new Error("URL http(s) attendue");
  const [command, args] = implementation.openUrlCommand(url);
  return new Promise((resolve) => {
    const child = spawnImpl(command, args, { detached: true, stdio: "ignore" });
    child.once("error", () => resolve(false));
    child.once("spawn", () => { child.unref(); resolve(true); });
  });
}

// What Noyau can do here: shown in the settings and the guide.
export function describe(implementation = platform) {
  return { platform: implementation.name, wsl: implementation.isWsl(), capabilities: implementation.capabilities, service: implementation.service.kind };
}
