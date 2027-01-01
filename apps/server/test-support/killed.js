// SPDX-License-Identifier: AGPL-3.0-only
// A test file stopped from outside (a timeout, a cancelled run) skips its t.after hooks: the server it started, and above all
// the tmux server, which leaves the process group, then stay on the machine with their agents.
import { spawnSync } from "node:child_process";
import path from "node:path";

const cleanups = new Set();
let isWatching = false;

function cleanUpNow() {
  for (const cleanup of cleanups) try { cleanup(); } catch { /* the next ones still run */ }
  cleanups.clear();
}

/**
 * Runs a synchronous cleanup if this process ends before the returned function is called.
 * @param {() => void} cleanup
 * @param {{ signals?: NodeJS.Signals[] }} [options] signals: those that end this process; none under Playwright, whose workers handle them.
 */
export function cleanUpIfKilled(cleanup, { signals = ["SIGTERM", "SIGINT", "SIGHUP"] } = {}) {
  cleanups.add(cleanup);
  if (!isWatching) {
    isWatching = true;
    process.once("exit", cleanUpNow);
    for (const signal of signals) process.once(signal, () => { cleanUpNow(); process.kill(process.pid, signal); });
  }
  return () => { cleanups.delete(cleanup); };
}

/** The tmux socket of a test server started with this environment. */
export const tmuxSocket = (env) => path.join(env.TMUX_TMPDIR, `tmux-${process.getuid()}`, "default");

/**
 * Stops the tmux server of a test, by its own socket: once TMUX_TMPDIR is gone, a plain "tmux kill-server" falls back to
 * /tmp and ends the one of this machine, with every agent in it.
 */
export function killTmuxServer(env) {
  spawnSync("tmux", ["-S", tmuxSocket(env), "kill-server"], { env });
}
