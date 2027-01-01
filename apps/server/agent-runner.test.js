// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startRunner } from "./agent-runner.mjs";
import { runnerEnv, runnerSpawn } from "./project-exec.js";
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

test("only the allowlist and the caller's own variables reach the runner", () => {
  const source = { PATH: "/usr/bin", HOME: "/home/lea", NOYAU_TOKEN: "secret", GITLAB_TOKEN: "glpat", LANG: "C" };
  const env = runnerEnv({ ...source, GIT_CONFIG_GLOBAL: "/dev/null", NOYAU_TOKEN: "other", PORT: "5400" }, source);
  assert.deepEqual(env, { PATH: "/usr/bin", LANG: "C", GIT_CONFIG_GLOBAL: "/dev/null", PORT: "5400" });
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
