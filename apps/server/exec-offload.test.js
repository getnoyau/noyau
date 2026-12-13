// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ExecOffload } from "./exec-offload.js";

const direct = promisify(execFile);
const started = (t) => { const offload = new ExecOffload({ isEnabled: true }); t.after(() => offload.stop()); return offload; };
const outcome = (run) => run.then((value) => ({ value }), (error) => ({ isError: error instanceof Error, ...Object.fromEntries(["name", "message", "code", "errno", "syscall", "path", "spawnargs", "killed", "signal", "cmd", "stdout", "stderr"].map((key) => [key, error[key]])) }));

test("a command run by the helper gives the same answer as execFile", { skip: process.platform === "win32" }, async (t) => {
  const offload = started(t);
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-exec-")));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cases = [
    ["sh", ["-c", "echo out; echo err >&2"]],
    ["sh", ["-c", "pwd; echo $NOYAU_PROBE"], { cwd: directory, env: { PATH: process.env.PATH, NOYAU_PROBE: "éà" } }],
    ["sh", ["-c", "printf '\\377\\000'"], { encoding: "buffer" }],
    ["sh", ["-c", "echo partial; echo why >&2; exit 3"]],
    ["sh", ["-c", "echo early; exec sleep 5"], { timeout: 150 }],
    ["sh", ["-c", "printf 0123456789"], { maxBuffer: 4 }],
    ["noyau-no-such-command", ["x"]],
    ["sh", ["-c", "true"], { cwd: path.join(directory, "missing") }],
  ];
  for (const [file, args, options] of cases) assert.deepEqual(await outcome(offload.run(file, args, options)), await outcome(direct(file, args, options)), `${file} ${args.join(" ")}`);
});

test("commands follow the server's current environment", { skip: process.platform === "win32" }, async (t) => {
  const offload = started(t);
  await offload.run("true");
  process.env.NOYAU_LATE_VALUE = "set later";
  t.after(() => { delete process.env.NOYAU_LATE_VALUE; });
  assert.equal((await offload.run("sh", ["-c", "printf \"$NOYAU_LATE_VALUE\""])).stdout, "set later");
});

test("options that tie a command to this process keep it here", () => {
  const offload = new ExecOffload({ isEnabled: true });
  assert.equal(offload.accepts("git", ["status"], { cwd: "/", timeout: 10, signal: undefined }), true);
  assert.equal(offload.accepts("git", ["status"], { signal: new AbortController().signal }), false);
  assert.equal(offload.accepts("git", ["status"], { stdio: "inherit" }), false);
  assert.equal(new ExecOffload({ isEnabled: false }).accepts("git", [], {}), false);
});

test("a helper that dies fails its commands once, then is replaced, then given up", { skip: process.platform === "win32" }, async (t) => {
  const offload = started(t);
  for (let lost = 1; lost <= 3; lost += 1) {
    assert.equal(offload.accepts("sleep", ["5"]), true);
    const running = offload.run("sleep", ["5"]);
    offload.helper.kill("SIGKILL");
    await assert.rejects(running, { code: "EXEC_HELPER_LOST" });
    if (lost < 3) assert.equal((await offload.run("echo", ["back"])).stdout, "back\n");
  }
  assert.equal(offload.accepts("echo", ["direct again"]), false);
});
