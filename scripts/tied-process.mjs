// SPDX-License-Identifier: AGPL-3.0-only
// Runs a program that never outlives this process, even one killed with SIGKILL: an ssh left alone would keep its command waiting,
// then running, on the test machine.
import { spawn } from "node:child_process";

/** Runs it on this process's own input and output. Resolves its exit code. */
export function runTied(file, args) {
  const child = spawn(file, args, { stdio: "inherit" });
  // Its input closes when this process ends, however that happens.
  const watcher = spawn("/bin/sh", ["-c", 'read -r _; kill "$0"', String(child.pid)], { stdio: ["pipe", "ignore", "ignore"], detached: true });
  watcher.on("error", () => {});
  return new Promise((resolve) => {
    const finish = (code) => { watcher.kill("SIGKILL"); resolve(code ?? 1); };
    child.on("error", () => finish(1));
    child.on("close", finish);
  });
}
