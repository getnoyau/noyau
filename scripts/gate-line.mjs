// SPDX-License-Identifier: AGPL-3.0-only
// On the CI machine, for as long as a run of the merge queue lasts: gates one tree after another, as the requests come on stdin.
// merge-queue.mjs starts it once, under the machine's lock (machine-lock.mjs), which the run so keeps between two gates.
// The place is free again when this process ends: the run is over, the connection is cut, or no request came for IDLE_MS.
// Nothing is imported from the project: each gate brings the scripts of its own version.
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

/** Printed once a gate has ended, before its exit code: the next request may come. */
export const ENDED_PREFIX = "GATE ENDED ";
const IDLE_MS = 180_000;

/** Runs in the queue's folder. Each request is a line: { incoming: folder with the gate's scripts and the export, request }. */
export function serveGates({ input = process.stdin, idleMs = IDLE_MS, gate = "bin/merge-gate.mjs" } = {}) {
  return new Promise((resolve) => {
    let child = null;
    let isOver = false;
    let idle;
    const lines = readline.createInterface({ input });
    const finish = () => { clearTimeout(idle); lines.close(); input.destroy(); resolve(); };
    const rest = () => { idle = setTimeout(finish, idleMs); };
    const ended = (code) => {
      child = null;
      console.log(`${ENDED_PREFIX}${code}`);
      if (isOver) finish();
      else rest();
    };
    lines.on("line", (line) => {
      clearTimeout(idle);
      try {
        const { incoming, request } = JSON.parse(line);
        // Under the lock: no other gate uses the previous ones.
        for (const name of ["export", "bin"]) {
          fs.rmSync(name, { recursive: true, force: true });
          fs.renameSync(`${incoming}/${name}`, name);
        }
        fs.rmSync(incoming, { recursive: true, force: true });
        // Its stdin is its own: a gate stops when it closes, and must not read the next request.
        child = spawn(process.execPath, [gate, JSON.stringify(request)], { stdio: ["pipe", "inherit", "inherit"] });
      } catch (error) {
        console.error(error.message);
        return ended(1);
      }
      child.stdin.on("error", () => { /* the gate has just ended */ });
      child.on("close", (code) => ended(code ?? 1));
    });
    lines.on("close", () => {
      isOver = true;
      if (child) child.stdin.end();
      else finish();
    });
    rest();
  });
}

if (process.argv[2] === "serve") await serveGates();
