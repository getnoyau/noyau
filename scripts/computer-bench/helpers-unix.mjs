// SPDX-License-Identifier: AGPL-3.0-only
// Browser cleanup for Linux and macOS (the bench's default helpers). Windows brings its own module (BENCH_HELPERS).
import { execFileSync } from "node:child_process";
import path from "node:path";

// KILL every browser whose command line holds the marker and wait until none is left: a Chrome still shutting down on the
// same profile breaks the next launch.
export function killBrowsers(marker) {
  try { execFileSync("pkill", ["-9", "-f", marker]); } catch { /* none running */ }
  for (let waited = 0; waited < 50; waited += 1) {
    try { execFileSync("pgrep", ["-f", marker], { stdio: "ignore" }); execFileSync("sleep", ["0.1"]); } catch { break; }
  }
}

// A killed Chrome leaves locks and would offer to restore its old tabs on the next start.
export function cleanProfile(directory) {
  for (const file of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) execFileSync("rm", ["-f", path.join(directory, file)]);
  execFileSync("rm", ["-rf", path.join(directory, "Default", "Sessions"), path.join(directory, "Default", "Session Storage")]);
}
