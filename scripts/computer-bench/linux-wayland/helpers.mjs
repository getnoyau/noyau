// SPDX-License-Identifier: AGPL-3.0-only
// Browser cleanup for the Wayland bench. Never kills by name: only processes that run on THIS bench desktop
// (started by this bench, or whose environment holds our WAYLAND_DISPLAY: Chrome's title overwrites its own) and whose command line holds the marker.
import fs from "node:fs";
export { cleanProfile } from "../helpers-unix.mjs";

function isDescendant(pid) {
  for (let current = pid; current > 1;) {
    if (current === process.pid) return true;
    current = Number(/^PPid:\s*(\d+)/m.exec(fs.readFileSync(`/proc/${current}/status`, "utf8"))[1]);
  }
  return false;
}

const mine = (pid, marker) => {
  try {
    const command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    if (!command.includes(marker)) return false;
    return isDescendant(Number(pid)) || fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`WAYLAND_DISPLAY=${process.env.WAYLAND_DISPLAY}`);
  } catch { return false; }
};

const pidsOf = (marker) => fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid && mine(name, marker)).map(Number);

export function killBrowsers(marker) {
  for (const pid of pidsOf(marker)) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  // A Chrome still shutting down on the same profile breaks the next launch.
  for (let waited = 0; waited < 50 && pidsOf(marker).length; waited += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}
