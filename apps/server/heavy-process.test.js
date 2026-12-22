// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withDeadline } from "./deadline.js";
import { launcherScript } from "./heavy-chromium.js";
import { HEAVY_KINDS, HEAVY_SLICE, SCOPE_SCRIPT, heavyCommand, heavyLimits, heavySpawn } from "./heavy-process.js";
import { ChromeProfiles } from "./chrome-profiles.js";
import { LocalLlm } from "./local-llm.js";
import { OllamaService } from "./ollama.js";
import { ParakeetEngine } from "./parakeet-engine.js";

const isLinux = process.platform === "linux";
const hasSystemd = isLinux && spawnSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "-p", "MemoryMax=64M", "--", "true"], { stdio: "ignore", timeout: 5000 }).status === 0;
const needsSystemd = { skip: !hasSystemd && "no systemd user session here", timeout: 30_000 };

const run = (file, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(file, args, { stdio: ["ignore", "pipe", "ignore"], ...options });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.on("error", reject);
  child.on("close", (code, signal) => resolve({ pid: child.pid, code, signal, output }));
});

async function fakeBin(t, scripts) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "heavy-process-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(scripts)) await fs.writeFile(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return dir;
}

test("a heavy child runs in a scope of its own, with a cap, under the pid that spawn returned", needsSystemd, async () => {
  const child = heavySpawn("video")("sh", ["-c", "echo $$; cat /proc/self/cgroup /proc/self/oom_score_adj; cat /sys/fs/cgroup$(sed 's/^0:://' /proc/self/cgroup)/memory.max"], { stdio: ["ignore", "pipe", "ignore"] });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  await new Promise((resolve) => child.on("close", resolve));
  const [pid, cgroup, oomScore, max] = output.trim().split("\n");
  assert.equal(Number(pid), child.pid);
  assert.match(cgroup, new RegExp(`/${HEAVY_SLICE}/noyau-heavy-video-.*\\.scope$`));
  assert.ok(Number(oomScore) >= HEAVY_KINDS.video.oomScore);
  assert.equal(Number(max), heavyLimits("video").maxMb * 2 ** 20);
});

test("a scoped child receives its arguments untouched, dollars and spaces included", needsSystemd, async () => {
  const [file, args] = heavyCommand("video", "printf", ["%s|", "https://a.test/?q=$HOME&p=$$", "${PATH}", "two words"]);
  assert.equal((await run(file, args)).output, "https://a.test/?q=$HOME&p=$$|${PATH}|two words|");
});

test("past its cap only the child is killed", needsSystemd, async () => {
  const hog = "const kept = []; for (;;) kept.push(Buffer.alloc(8 * 2 ** 20, 1));";
  const result = await run("/bin/sh", ["-c", SCOPE_SCRIPT, "noyau-heavy", `noyau-heavy-test-${process.pid}.scope`, "700", "MemoryMax=128M", "MemorySwapMax=0", "--", process.execPath, "-e", hog]);
  assert.equal(result.signal, "SIGKILL");
});

test("without a systemd session the child starts all the same, with its arguments and exit code", { skip: !isLinux }, async (t) => {
  const refused = await fakeBin(t, { "systemd-run": "exit 1" });
  const args = heavyCommand("video", "sh", ["-c", "echo \"$1|$2\"; exit 3", "x", "two words", "$HOME"])[1];
  for (const PATH of [`${refused}:${process.env.PATH}`, "/nowhere"]) {
    const command = PATH === "/nowhere" ? args.map((arg) => (arg === "sh" ? "/bin/sh" : arg)) : args;
    const result = await run("/bin/sh", command, { env: { PATH } });
    assert.deepEqual([result.output.trim(), result.code], ["two words|$HOME", 3], PATH);
  }
});

test("a systemd too old for the newer options still gives the scope", { skip: !isLinux }, async (t) => {
  const dir = await fakeBin(t, { "systemd-run": 'case "$*" in *OOMPolicy*) exit 1;; esac\necho "scope $*"' });
  const [file, args] = heavyCommand("video", "true");
  const { output } = await run(file, args, { env: { PATH: `${dir}:${process.env.PATH}` } });
  assert.match(output, /^scope --user --scope .*MemoryMax=\d+M .*-- true$/m);
});

test("other systems and missing programs keep the plain command", () => {
  assert.deepEqual(heavyCommand("video", "sh", ["a"], { platform: "darwin" }), ["sh", ["a"]]);
  assert.deepEqual(heavyCommand("video", "sh", ["a"], { platform: "win32" }), ["sh", ["a"]]);
  assert.deepEqual(heavyCommand("video", "no-such-program-here", ["a"]), ["no-such-program-here", ["a"]]);
});

test("caps leave room for the rest of the machine, small or large", () => {
  for (const totalMb of [2048, 4096, 16_000, 64_000]) {
    for (const kind of Object.keys(HEAVY_KINDS)) {
      const { maxMb, highMb } = heavyLimits(kind, totalMb);
      assert.ok(maxMb <= totalMb * 0.75 && highMb < maxMb, `${kind} on ${totalMb} MB`);
    }
  }
  assert.equal(heavyLimits("user-browser", 16_000).maxMb, 6400);
});

test("the browser launcher quotes its paths and notes its pid", { skip: !isLinux }, async (t) => {
  const dir = await fakeBin(t, { "it's a browser": 'echo "$$ $*"', "systemd-run": "exit 1" });
  const launcher = path.join(dir, "launch.sh");
  await fs.writeFile(launcher, launcherScript(path.join(dir, "it's a browser"), path.join(dir, "pid")), { mode: 0o700 });
  const { pid, output } = await run(launcher, ["--flag", "a b"], { env: { PATH: `${dir}:${process.env.PATH}` } });
  assert.equal(output.trim(), `${pid} --flag a b`);
  assert.equal(Number(await fs.readFile(path.join(dir, "pid"), "utf8")), pid);
});

// The founder's Chrome, started by Noyau, kept its tabs in Noyau's cgroup and took 7.5 GB there (2026-12-22).
test("Chrome and the local models start in their own scope by default", needsSystemd, async (t) => {
  const report = 'cat /proc/self/cgroup > "$0.cgroup"';
  const dir = await fakeBin(t, { "google-chrome": report, "llama-server": report, python: report });
  const cgroupOf = async (name) => {
    for (let tries = 0; tries < 100; tries += 1) {
      const text = await fs.readFile(path.join(dir, `${name}.cgroup`), "utf8").catch(() => "");
      if (text) return text;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return "never started";
  };
  await new ChromeProfiles({ binary: path.join(dir, "google-chrome") }).launch({ directory: "Default" }, "about:blank");
  assert.match(await cgroupOf("google-chrome"), /noyau-heavy-user-browser-/);
  new LocalLlm({ dataDir: dir }).spawnFn(path.join(dir, "llama-server"), [], { stdio: "ignore" });
  assert.match(await cgroupOf("llama-server"), /noyau-heavy-local-model-/);
  new ParakeetEngine({ root: dir, voiceDir: dir, pythonBinary: path.join(dir, "python") }).load();
  assert.match(await cgroupOf("python"), /noyau-heavy-voice-/);
  const ollama = new OllamaService().spawn("sh", ["-c", "cat /proc/self/cgroup"], { stdio: ["ignore", "pipe", "ignore"] });
  assert.match(String(await new Promise((resolve) => ollama.stdout.once("data", resolve))), /noyau-heavy-ollama-/);
});

test("withDeadline answers in time or fails, and swallows a late failure", async () => {
  assert.equal(await withDeadline(Promise.resolve(1), 1000), 1);
  const late = new Promise((_resolve, reject) => setTimeout(() => reject(new Error("late")), 30));
  await assert.rejects(withDeadline(late, 5, "Too slow."), { message: "Too slow.", statusCode: 504 });
  await new Promise((resolve) => setTimeout(resolve, 50));
});
