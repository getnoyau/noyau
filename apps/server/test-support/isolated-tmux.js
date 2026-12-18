// SPDX-License-Identifier: AGPL-3.0-only
// A TmuxController on its own tmux socket, torn down with the test.
// After teardown its run() refuses every command: a launch watcher still running (keepFailedLaunch) would
// otherwise start a new server on the socket after kill-server, left running with its folder removed.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Removes `directory` (the socket's folder) last, once the server is gone. */
export function isolateTmux(t, controller, socket, directory) {
  let closed = false;
  controller.run = (args) => closed ? Promise.reject(new Error("tmux test socket closed")) : run("tmux", ["-S", socket, ...args]);
  t.after(async () => {
    closed = true;
    await run("tmux", ["-S", socket, "kill-server"]).catch(() => {});
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });
  return controller;
}
