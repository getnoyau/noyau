// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const installer = new URL("../install.sh", import.meta.url).pathname;

// A fake macOS: uname says Darwin, Homebrew is absent and tmux is present or not.
function fakeMac({ tmux }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-macos-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  // The runner's tmux lives in Homebrew's prefix: link only that binary, never brew itself.
  const realTmux = spawnSync("sh", ["-c", "command -v tmux"], { encoding: "utf8" }).stdout.trim();
  if (tmux && realTmux && !realTmux.startsWith("/usr/bin/") && !realTmux.startsWith("/bin/")) fs.symlinkSync(realTmux, path.join(bin, "tmux"));
  for (const dir of [path.dirname(process.execPath), "/usr/bin", "/bin"]) {
    for (const name of fs.readdirSync(dir)) {
      // lstat, not exists: runners ship dangling links in /bin that existsSync reports as absent.
      if (name === "brew" || (name === "tmux" && !tmux) || fs.lstatSync(path.join(bin, name), { throwIfNoEntry: false })) continue;
      fs.symlinkSync(path.join(dir, name), path.join(bin, name));
    }
  }
  for (const [name, body] of [["uname", 'echo Darwin'], ["xcode-select", 'echo /Library/Developer/CommandLineTools']]) {
    fs.rmSync(path.join(bin, name), { force: true });
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  return { root, env: { PATH: bin, HOME: path.join(root, "home"), USER: "alice", NVM_DIR: path.join(root, "nvm"), NOYAU_BREW_PREFIXES: path.join(root, "no-homebrew") } };
}

function install(mac, args) {
  fs.mkdirSync(mac.env.HOME, { recursive: true });
  return spawnSync("bash", [installer, "--no-service", "--no-open", "--no-engines", ...args], { env: mac.env, encoding: "utf8" });
}

test("macOS without Homebrew installs when git, tmux and Node are already there", (t) => {
  const mac = fakeMac({ tmux: true });
  t.after(() => fs.rmSync(mac.root, { recursive: true, force: true }));
  const run = install(mac, ["--dry-run"]);
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /Homebrew/);
  assert.match(run.stdout, /git, tmux, curl, openssl and ssh-keygen found/);
});

test("macOS without Homebrew names the missing tool and installs nothing", (t) => {
  const mac = fakeMac({ tmux: false });
  t.after(() => fs.rmSync(mac.root, { recursive: true, force: true }));
  const run = install(mac, []);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Homebrew is required to install tmux/);
  assert.equal(fs.existsSync(path.join(mac.env.HOME, ".noyau")), false);
});
