// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { bwrapAvailable, sandboxCommand, SCOPE_SCRIPT as SCOPE, scopePrefix } from "./sandbox.js";

const base = { hostHome: "/home/u", root: "/home/u/noyau", dataDir: "/home/u/noyau/.data", home: "/home/u/noyau/.data/sandbox-homes/p1", uid: 1000, exists: () => true, realpath: (p) => p };

test("refuses a working folder that would expose the machine", () => {
  for (const cwd of ["/", "/home", "/home/u", "/home/u/noyau", "/home/u/noyau/server", "/home/u/noyau/.data", "/home/u/noyau/.data/sessions", "/home/u/.ssh", "/home/u/.local/share/noyau", "/home/u/noyau/.data/scratch", "/home/u/noyau/.data/project-browsers/p1"]) {
    assert.throws(() => sandboxCommand([], { ...base, cwd }), /working directory is not allowed/, cwd);
  }
  for (const cwd of ["/home/u/noyau/.data/scratch/2026-11-27-x-ab12", "/home/u/noyau/.data/project-files/p/x", "/srv/projets/a"]) assert.doesNotThrow(() => sandboxCommand([], { ...base, cwd }), cwd);
});

test("real launch: no .data, no HOME, no tmux; write only in the working folder", { skip: process.platform !== "linux" || !bwrapAvailable() }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sandbox-test-"));
  try {
    const root = path.join(tmp, "noyau"); const dataDir = path.join(root, ".data"); const work = path.join(tmp, "work"); const home = path.join(dataDir, "sandbox-homes", "p1");
    for (const dir of [dataDir, work, home]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "access-token"), "secret");
    fs.mkdirSync(path.join(dataDir, "project-browsers", "p1", "Default"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "project-browsers", "p1", "Default", "Cookies"), "secret");
    fs.writeFileSync(path.join(root, ".env"), "KEY=secret");
    fs.writeFileSync(path.join(root, "README"), "public\n");
    const script = [
      `test ! -e ${dataDir}/access-token && echo data-cache`,
      `test ! -e ${dataDir}/project-browsers && echo navigateurs-caches`,
      `test -z "$(cat ${root}/.env 2>/dev/null)" && echo env-cache`,
      `cat ${root}/README`,
      `touch ${root}/x 2>/dev/null || echo noyau-ro`,
      `touch ${work}/ok && echo work-rw`,
      `test ! -e ${os.homedir()}/.ssh && echo home-propre`,
      `test -z "$TMUX" && ! ls /tmp/tmux-* >/dev/null 2>&1 && echo tmux-cache`,
      "test \"$NOYAU_SANDBOX\" = 1 && echo marque",
    ].join("; ");
    const args = sandboxCommand(["/bin/sh", "-c", script], { cwd: work, home, hostHome: os.homedir(), root, dataDir });
    const result = spawnSync(args[0], args.slice(1), { encoding: "utf8", timeout: 10000 });
    assert.deepEqual(result.stdout.trim().split("\n"), ["data-cache", "navigateurs-caches", "env-cache", "public", "noyau-ro", "work-rw", "home-propre", "tmux-cache", "marque"], result.stderr);
    assert.ok(fs.existsSync(path.join(work, "ok")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("abstract sockets of the machine (X11 screen) closed by Landlock, network kept", { skip: process.platform !== "linux" || !bwrapAvailable() || !scopePrefix() }, async () => {
  const net = await import("node:net");
  const name = `noyau-sandbox-test-${process.pid}`;
  const server = net.createServer((socket) => socket.end("ouvert\n"));
  await new Promise((resolve) => server.listen(`\0${name}`, resolve));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sandbox-test-"));
  try {
    const root = path.join(tmp, "noyau"); const dataDir = path.join(root, ".data"); const work = path.join(tmp, "work"); const home = path.join(dataDir, "sandbox-homes", "p1");
    for (const dir of [dataDir, work, home]) fs.mkdirSync(dir, { recursive: true });
    const probe = `require("net").connect("\\0${name}").on("data", (d) => { process.stdout.write(d); process.exit(0); }).on("error", (e) => { console.log("ferme " + e.code); process.exit(0); })`;
    const run = (prefix) => new Promise((resolve) => {
      const args = sandboxCommand([process.execPath, "-e", probe], { cwd: work, home, hostHome: os.homedir(), root, dataDir, prefix, tools: [path.dirname(path.dirname(process.execPath)), path.dirname(SCOPE)] });
      import("node:child_process").then(({ execFile }) => execFile(args[0], args.slice(1), { timeout: 10000 }, (error, stdout, stderr) => resolve(stdout.trim() || stderr.trim())));
    });
    assert.equal(await run([]), "ouvert");
    assert.match(await run(scopePrefix()), /^ferme E/);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
