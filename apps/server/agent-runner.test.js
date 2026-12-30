// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { childEnv, ensureTmux, parseArgs, shareOwnFiles, startRunner, validRequest } from "./agent-runner.mjs";
import { projectExecFile, runnerCall, runnerEnv, runnerExecFile, runnerSpawn } from "./project-exec.js";
import { shortTmpDir } from "./test-support/short-tmp.js";

// The runner runs as the current user here: the protocol, environment filtering and kills are what is under test.
async function runner(t) {
  const dir = await shortTmpDir("noyau-runner-");
  const socket = path.join(dir, "r.sock");
  const server = startRunner({ socket, tmuxSocket: path.join(dir, "t.sock"), noyauUser: os.userInfo().username, checkMs: 0 }, { log: () => {} });
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); });
  return { dir, socket };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

test("arguments and request shapes are checked", () => {
  assert.throws(() => parseArgs(["--socket", "/run/a"]), /required/);
  assert.throws(() => parseArgs(["--socket", "/a", "--tmux-socket", "/b", "--noyau-user", "x", "--share", "relative"]), /absolute/);
  assert.deepEqual(parseArgs(["--socket", "/a", "--tmux-socket", "/b", "--noyau-user", "lea", "--share", "/s"]).share, ["/s"]);
  assert.equal(validRequest({ op: "exec", file: "git", args: ["status"], cwd: "/p", env: { A: "1" } }), true);
  assert.equal(validRequest({ op: "exec", file: "git", args: ["a\0b"] }), false);
  assert.equal(validRequest({ op: "exec", file: "git", args: [], cwd: "relative" }), false);
  assert.equal(validRequest({ op: "exec", file: "git", args: [], env: { "A=B": "1" } }), false);
  assert.equal(validRequest({ op: "shell" }), false);
  assert.deepEqual(childEnv({ HOME: "/home/lea", USER: "lea", A: "1" }, { home: "/var/lib/noyau-agent", user: "noyau-agent", path: "/usr/bin" }), { PATH: "/usr/bin", A: "1", HOME: "/var/lib/noyau-agent", USER: "noyau-agent", LOGNAME: "noyau-agent" });
});

test("only the allowlist and the caller's own variables reach the runner", () => {
  const source = { PATH: "/usr/bin", HOME: "/home/lea", NOYAU_TOKEN: "secret", GITLAB_TOKEN: "glpat", LANG: "C" };
  const env = runnerEnv({ ...source, GIT_CONFIG_GLOBAL: "/dev/null", NOYAU_TOKEN: "other", PORT: "5400" }, source);
  assert.deepEqual(env, { PATH: "/usr/bin", LANG: "C", GIT_CONFIG_GLOBAL: "/dev/null", PORT: "5400" });
});

test("exec over the runner behaves like execFile: output, exit codes, environment", async (t) => {
  const { socket, dir } = await runner(t);
  assert.equal((await runnerCall(socket, { op: "ping" })).uid, process.getuid());
  const { stdout } = await runnerExecFile(socket, "sh", ["-c", 'printf "%s|%s|%s|%s" "$FOO" "${NOYAU_TOKEN-unset}" "$(pwd)" "$HOME"'], { cwd: dir, env: { ...process.env, FOO: "bar", NOYAU_TOKEN: "leak" } });
  assert.equal(stdout, `bar|unset|${await fs.realpath(dir)}|${os.homedir()}`);
  await assert.rejects(runnerExecFile(socket, "sh", ["-c", "echo nope >&2; exit 3"]), (error) => error.code === 3 && error.stderr === "nope\n");
  await assert.rejects(runnerExecFile(socket, "/nonexistent/binary", []), (error) => error.code === "ENOENT");
  await assert.rejects(runnerExecFile(socket, "sh", ["-c", "yes"], { maxBuffer: 1000 }), (error) => error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
  const started = Date.now();
  await assert.rejects(runnerExecFile(socket, "sleep", ["5"], { timeout: 200 }), (error) => error.killed === true);
  assert.ok(Date.now() - started < 3000);
  assert.equal((await runnerExecFile(socket, "cat", [], { input: "piped" })).stdout, "piped");
});

test("kill() stops the whole process group, and so does a dropped connection", async (t) => {
  const { socket } = await runner(t);
  const child = runnerSpawn(socket, "sh", ["-c", "sleep 30 & echo $!; wait"]);
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  assert.ok(await until(() => /\d+\n/.test(out)));
  const grandchild = Number(out.trim());
  assert.ok(alive(grandchild));
  const closed = new Promise((resolve) => child.on("close", (code, signal) => resolve(signal)));
  assert.equal(child.kill("SIGTERM"), true);
  assert.equal(await closed, "SIGTERM");
  assert.ok(await until(() => !alive(grandchild)));

  const second = runnerSpawn(socket, "sh", ["-c", "sleep 30 & echo $!; wait"]);
  let text = "";
  second.stdout.on("data", (chunk) => { text += chunk; });
  second.on("error", () => {});
  assert.ok(await until(() => /\d+\n/.test(text)));
  const orphan = Number(text.trim());
  // Noyau going away (restart): the connection drops and the runner kills the group.
  second.disconnect();
  assert.ok(await until(() => !alive(orphan)));
});

test("ensureTmux starts the agents' server once and lets the Noyau user in", async () => {
  const calls = [];
  const exec = async (file, args) => { calls.push([file, ...args].join(" ")); if (args.includes("display-message")) throw new Error("no server running"); return { stdout: "" }; };
  assert.equal(await ensureTmux({ tmux: "tmux", tmuxSocket: "/run/noyau-agent/tmux.sock", noyauUser: "lea", exec }), "started");
  assert.deepEqual(calls, [
    "tmux -u -S /run/noyau-agent/tmux.sock display-message -p #{pid}",
    "tmux -u -S /run/noyau-agent/tmux.sock start-server ; set-option -g exit-empty off",
    "tmux -u -S /run/noyau-agent/tmux.sock server-access -a lea",
    "setfacl -m u:lea:rw /run/noyau-agent/tmux.sock",
  ]);
});

test("shareOwnFiles raises the ACL mask of own files near the top of shared folders only", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-share-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const shared = path.join(dir, "accounts");
  const other = path.join(dir, "other");
  await fs.mkdir(path.join(shared, "a", "b", "c"), { recursive: true });
  await fs.mkdir(other);
  await fs.writeFile(path.join(shared, "a", ".credentials.json"), "{}", { mode: 0o600 });
  await fs.writeFile(path.join(shared, "a", "b", "c", "deep.json"), "{}", { mode: 0o600 });
  await fs.writeFile(path.join(other, "x"), "{}", { mode: 0o600 });
  await fs.chmod(path.join(shared, "a"), 0o700);
  const changed = shareOwnFiles([shared, other], { hasDefaultAcl: (root) => root === shared });
  const mode = async (file) => (await fs.stat(file)).mode & 0o777;
  assert.ok(changed >= 2);
  assert.equal(await mode(path.join(shared, "a")), 0o770);
  assert.equal(await mode(path.join(shared, "a", ".credentials.json")), 0o660);
  assert.equal(await mode(path.join(shared, "a", "b", "c", "deep.json")), 0o600);
  assert.equal(await mode(path.join(other, "x")), 0o600);
});

test("without a runner, project commands run as before", async () => {
  assert.equal((await projectExecFile("sh", ["-c", "printf ok"])).stdout, "ok");
});
