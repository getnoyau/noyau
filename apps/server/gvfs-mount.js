// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import platform from "./platform/index.js";

const RESTART_EVERY_MS = 10 * 60_000;

function run(file, args, timeout) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout, killSignal: "SIGKILL" }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr })) : resolve(stdout)));
    // A closed stdin makes gio fail fast instead of waiting forever on a password prompt.
    child.stdin?.end();
  });
}

// gvfsd started while the keyring was still locked (just after boot) can hang every later mount: a timed-out mount
// restarts it once, at most every ten minutes, then tries again.
export function createGvfsMount({ exec = run, now = Date.now, timeout = 10_000, systemd = exec !== run || platform.capabilities.systemd } = {}) {
  let restartedAt = 0;
  const mountOnce = async (uri) => {
    try {
      await exec("/usr/bin/gio", ["mount", uri], timeout);
    } catch (error) {
      if (/déjà monté|already mounted/i.test(String(error.stderr || error.message || ""))) return;
      throw error;
    }
  };
  return async function mount(uri) {
    if (!uri) return;
    try {
      await mountOnce(uri);
    } catch (error) {
      const hung = error.killed || error.signal === "SIGKILL";
      if (!hung || !systemd || now() - restartedAt < RESTART_EVERY_MS) throw error;
      restartedAt = now();
      await exec("/usr/bin/systemctl", ["--user", "restart", "gvfs-daemon.service"], timeout);
      await mountOnce(uri);
    }
  };
}
