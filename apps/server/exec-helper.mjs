// SPDX-License-Identifier: AGPL-3.0-only
// Child of the Noyau server that runs its short commands (see exec-offload.js). Kept free of imports to stay small:
// the whole point is a process whose memory is cheap to fork.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const answer = (message) => { if (process.connected) process.send(message, () => {}); };

// Ctrl+C and service stops reach the whole group: the server decides when it is done. Once it is gone the channel
// closes, running commands finish as they did when the server was their parent, and this process ends on its own.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});

process.on("message", ({ id, file, args, options }) => {
  execFileAsync(file, args, options).then(
    ({ stdout, stderr }) => answer({ id, stdout, stderr }),
    (error) => answer({ id, stdout: error.stdout, stderr: error.stderr, error: { name: error.name, message: error.message, stack: error.stack, fields: { ...error, stdout: undefined, stderr: undefined } } }),
  );
});
