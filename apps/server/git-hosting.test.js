// SPDX-License-Identifier: AGPL-3.0-only
// gh runs git with Noyau's rights in a folder agents can write: hooks and fsmonitor planted in .git/config must not run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { branchFile, ghRunner } from "./git-hosting.js";

test("ghRunner: git config planted by an agent (hooksPath, fsmonitor) does not run under gh", { skip: process.platform === "win32" }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-gh-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const repo = path.join(dir, "repo"), bin = path.join(dir, "bin"), hooks = path.join(dir, "hooks"), pwned = path.join(dir, "pwned");
  await Promise.all([fs.mkdir(repo), fs.mkdir(bin), fs.mkdir(hooks)]);
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
  git("branch", "feat");
  const payload = `#!/bin/sh\necho "$0" >> ${JSON.stringify(pwned)}\n`;
  await fs.writeFile(path.join(hooks, "post-checkout"), payload, { mode: 0o755 });
  await fs.writeFile(path.join(dir, "monitor"), payload, { mode: 0o755 });
  git("config", "core.hooksPath", hooks);
  git("config", "core.fsmonitor", path.join(dir, "monitor"));
  // Stand-in for gh: like `gh pr create` / `gh pr merge --delete-branch`, it runs git status and a checkout in the repo.
  await fs.writeFile(path.join(bin, "gh"), "#!/bin/sh\ngit status --porcelain >/dev/null && git checkout -q feat && echo ok\n", { mode: 0o755 });
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  t.after(() => { process.env.PATH = previous; });

  assert.equal((await ghRunner()(repo, ["pr", "merge", "1"])).trim(), "ok");
  assert.equal(await fs.readFile(pwned, "utf8").catch(() => null), null, "no hook or fsmonitor ran");
});

test("branchFile: the file at the tip of a branch, null when missing, any other failure thrown", async () => {
  const calls = [];
  const gh = (reply) => async (cwd, args) => { calls.push(args); if (reply instanceof Error) throw reply; return reply; };
  assert.equal(await branchFile("/repo", "release/1", "REVIEW.md", { gh: gh("rules") }), "rules");
  assert.equal(calls[0][1], "repos/{owner}/{repo}/contents/REVIEW.md?ref=refs%2Fheads%2Frelease%2F1");
  assert.equal(await branchFile("/repo", "main", "REVIEW.md", { gh: gh(new Error("gh: Not Found (HTTP 404)")) }), null);
  await assert.rejects(branchFile("/repo", "main", "REVIEW.md", { gh: gh(new Error("gh: Server Error (HTTP 500)")) }), /500/);
});
