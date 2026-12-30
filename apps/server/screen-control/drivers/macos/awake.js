// SPDX-License-Identifier: AGPL-3.0-only
// The Mac's display, through macOS's own caffeinate: it presses nothing and opens no lock.
import { spawn } from "node:child_process";

export const CAFFEINATE = "/usr/bin/caffeinate";
const WAKE_S = 5;

// command null: nothing is ever started (tests).
export function displayAwake(command) {
  let holder = null;
  const start = (args) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", (error) => console.warn(`[screen-control] caffeinate did not start: ${error.message}`));
    child.unref();
    return child;
  };
  return {
    wake() { if (command) start(["-u", "-t", String(WAKE_S)]); },
    // -w: macOS drops it by itself if this server dies without letting go.
    hold() {
      if (holder || !command) return;
      const child = start(["-d", "-w", String(process.pid)]);
      holder = child;
      const forget = () => { if (holder === child) holder = null; };
      child.once("exit", forget);
      child.once("error", forget);
    },
    release() {
      holder?.kill();
      holder = null;
    },
  };
}
