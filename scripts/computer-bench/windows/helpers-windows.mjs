// SPDX-License-Identifier: AGPL-3.0-only
// Browser cleanup for Windows (BENCH_HELPERS). Same contract as helpers-unix.mjs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const powershell = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true });
const quoted = (text) => `'${String(text).replace(/'/g, "''")}'`;
const pidsOf = (marker) => powershell(`Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains(${quoted(marker)}) } | ForEach-Object { $_.ProcessId }`).split(/\s+/).filter(Boolean);

// KILL every browser whose command line holds the marker and wait until none is left.
export function killBrowsers(marker) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const pids = pidsOf(marker);
    if (!pids.length) return;
    try { execFileSync("taskkill", ["/F", "/T", ...pids.flatMap((pid) => ["/PID", pid])], { stdio: "ignore", windowsHide: true }); } catch { /* already gone */ }
    execFileSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 200"], { stdio: "ignore", windowsHide: true });
  }
}

// A killed Chrome leaves its lock and would offer to restore its old tabs on the next start.
export function cleanProfile(directory) {
  for (const file of ["lockfile", "SingletonLock", "SingletonSocket", "SingletonCookie"]) fs.rmSync(path.join(directory, file), { force: true });
  for (const entry of ["Sessions", "Session Storage"]) fs.rmSync(path.join(directory, "Default", entry), { recursive: true, force: true });
}
