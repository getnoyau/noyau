// SPDX-License-Identifier: AGPL-3.0-only
// Data that ends in ";" must never end a tmux command: "x;" then "run-shell …" would run a command outside the sandbox.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController } from "../apps/server/tmux.js";

const hasTmux = (() => { try { execFileSync("tmux", ["-V"]); return true; } catch { return false; } })();

async function controller(t) {
  // A Unix socket path is capped near 108 bytes: fall back to /tmp when the test TMPDIR is deep.
  const base = os.tmpdir().length > 60 ? "/tmp" : os.tmpdir();
  const dir = await fs.mkdtemp(path.join(base, "noyau-tmux-sep-"));
  const wrapper = path.join(dir, "tmux.sh");
  // Dedicated socket, outside any tmux the test runner lives in.
  await fs.writeFile(wrapper, `#!/bin/sh\nexec env -u TMUX tmux -f /dev/null -S '${dir}/sock' "$@"\n`, { mode: 0o700 });
  await fs.mkdir(path.join(dir, "work"));
  const data = new Map();
  const store = { get: (id) => data.get(id), set: async (id, value) => data.set(id, value), all: () => Object.fromEntries(data), delete: async (id) => data.delete(id) };
  const tmux = new TmuxController({ binary: wrapper, store, workspaceRoot: path.join(dir, "work"), launchRoot: dir });
  tmux.acceptTrustPrompt = async () => null;
  t.after(async () => {
    try { execFileSync(wrapper, ["kill-server"], { stdio: "ignore" }); } catch { /* already gone */ }
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { dir, tmux };
}

async function waitFor(file, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) {
    const text = await fs.readFile(file, "utf8").catch(() => null);
    if (text) return text;
  }
  return null;
}

for (const [label, payload] of [["ends with ;", "x;"], ["ends with \\;", "x\\;"], ["is a lone ;", ";"]]) {
  test(`launching an agent whose argument ${label} passes it verbatim and runs no tmux command`, { skip: !hasTmux }, async (t) => {
    const { dir, tmux } = await controller(t);
    const out = path.join(dir, "argv");
    const pwned = path.join(dir, "pwned");
    await tmux.create({ name: "sep", assistant: "custom", cwd: path.join(dir, "work"), customCommand: { command: "sh", args: ["-c", `printf '%s|' "$@" > '${out}'; sleep 30`, "sh", payload, "run-shell", `touch '${pwned}'`] } });
    assert.equal(await waitFor(out), `${payload}|run-shell|touch '${pwned}'|`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await assert.rejects(fs.access(pwned), "run-shell must not have run");
  });
}

test("run() escapes every data argument: send-keys, display and set-option cannot chain a command", { skip: !hasTmux }, async (t) => {
  const { dir, tmux } = await controller(t);
  const pwned = path.join(dir, "pwned");
  await tmux.run(["new-session", "-d", "-s", "probe", "sleep", "30"]);
  for (const payload of ["x;", "x\\;", ";"]) {
    const { stdout } = await tmux.run(["display-message", "-p", "--", payload]);
    assert.equal(stdout.trim(), payload);
    await tmux.run(["send-keys", "-t", "probe", "-l", "--", payload, "run-shell", `touch '${pwned}'`]).catch(() => {});
    await tmux.run(["set-option", "-t", "probe", "@noyau-probe", payload, "run-shell", `touch '${pwned}'`]).catch(() => {});
    await tmux.run(["rename-session", "-t", "probe", payload, "run-shell", `touch '${pwned}'`]).catch(() => {});
    await tmux.run(["rename-session", "-t", `=${payload}`, "probe"]).catch(() => {});
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  await assert.rejects(fs.access(pwned), "run-shell must not have run");
});
