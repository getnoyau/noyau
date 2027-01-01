// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { bwrapAvailable, memberCredentials, sandboxCommand, seedCommand } from "./sandbox.js";
import { onTeardown, removeTempDir } from "./test-support/teardown.js";

const base = { hostHome: "/home/u", root: "/home/u/noyau", dataDir: "/home/u/noyau/.data", home: "/home/u/noyau/.data/sandbox-homes/p1", uid: 1000, cwd: "/home/u/work", exists: () => true, realpath: (p) => p, mkdir: () => {} };
const claudeRoot = "/home/u/.local/share/noyau/claude-accounts";
const codexRoot = "/home/u/.local/share/noyau/codex-accounts";
const engineRoot = "/home/u/.local/share/noyau/engine-accounts";
const member = (share) => ({ ...base, accountRoots: [claudeRoot, codexRoot, engineRoot], ...memberCredentials({ hostHome: "/home/u", share, overlayRoot: "/home/u/noyau/.data/sandbox-accounts/p1", accountRoots: [claudeRoot, codexRoot] }) });
const binds = (args, flag = "--bind") => args.flatMap((value, index) => (value === flag ? [`${args[index + 1]}>${args[index + 2]}`] : []));
const after = (args, first, second) => args.indexOf(second) > args.indexOf(first);

test("shared subscription: only the owner's credential files are bound, never their engine config", () => {
  const args = sandboxCommand(["claude"], member(true));
  const mounted = binds(args, "--ro-bind");
  for (const file of [".claude/.credentials.json", ".codex/auth.json", ".gemini/antigravity-cli/antigravity-oauth-token"]) {
    assert.ok(mounted.includes(`/home/u/${file}>/home/u/${file}`), file);
  }
  for (const dir of [".claude", ".claude.json", ".codex", ".gemini/antigravity-cli", ".claude/settings.json", ".codex/config.toml"]) {
    assert.ok(!mounted.some((pair) => pair.startsWith(`/home/u/${dir}>`)), dir);
  }
  // Credentials land over the member's private HOME, so they are mounted after it.
  assert.ok(after(args, "/home/u/noyau/.data/sandbox-homes/p1", "/home/u/.claude/.credentials.json"));
});

test("subscriptions not shared: no owner file at all", () => {
  const args = sandboxCommand(["claude"], member(false));
  assert.ok(![...binds(args), ...binds(args, "--ro-bind")].some((pair) => /\.credentials\.json|auth\.json|oauth-token/.test(pair)));
  const account = sandboxCommand(["env", `CLAUDE_CONFIG_DIR=${claudeRoot}/claude-abc`, "claude"], member(false));
  assert.ok(![...binds(account), ...binds(account, "--ro-bind")].some((pair) => /\.credentials\.json|auth\.json|oauth-token/.test(pair)));
});

test("real launch: credentials shared read-only, owner config invisible and untouched, environment cleared", { skip: process.platform !== "linux" || !bwrapAvailable() }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sandbox-cred-"));
  onTeardown(t, () => removeTempDir(tmp));
  const owner = path.join(tmp, "owner");
  const root = path.join(tmp, "noyau"); const dataDir = path.join(root, ".data"); const work = path.join(tmp, "work"); const home = path.join(dataDir, "sandbox-homes", "p1");
  for (const dir of [path.join(owner, ".claude"), dataDir, work, home]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(owner, ".claude", ".credentials.json"), "old");
  fs.writeFileSync(path.join(owner, ".claude", "settings.json"), "{\"hooks\":{}}");
  fs.writeFileSync(path.join(owner, ".claude.json"), "{}");
  const script = [
    "cat ~/.claude/.credentials.json; echo",
    "if printf new > ~/.claude/.credentials.json 2>/dev/null; then echo writable; else echo read-only; fi",
    "test ! -e ~/.claude/settings.json && test ! -e ~/.claude.json && echo private",
    "mkdir -p ~/.claude && printf planted > ~/.claude/settings.json && echo own-settings",
    "test -z \"$NOYAU_SECRET_PROBE\" && echo env-clean",
    "echo \"$NOYAU_SESSION_ID\"",
  ].join("; ");
  const options = { ...memberCredentials({ hostHome: owner, share: true, overlayRoot: path.join(dataDir, "sandbox-accounts", "p1"), accountRoots: [] }), cwd: work, home, hostHome: owner, root, dataDir, env: { NOYAU_SESSION_ID: "s1" } };
  const args = sandboxCommand(["/bin/sh", "-c", script], options);
  const result = spawnSync(args[0], args.slice(1), { encoding: "utf8", timeout: 10000, env: { ...process.env, NOYAU_SECRET_PROBE: "leak" } });
  assert.deepEqual(result.stdout.trim().split("\n"), ["old", "read-only", "private", "own-settings", "env-clean", "s1"], result.stderr);
  assert.equal(fs.readFileSync(path.join(owner, ".claude", ".credentials.json"), "utf8"), "old");
  assert.equal(fs.readFileSync(path.join(owner, ".claude", "settings.json"), "utf8"), "{\"hooks\":{}}");
  assert.equal(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"), "planted");
  // Seeding writes the onboarding keys into the member's copy only, keeping what the member already has.
  fs.writeFileSync(path.join(owner, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, mcpServers: { owner: {} } }));
  const seed = seedCommand(["claude"], options, { share: true });
  const seeded = spawnSync(seed[0], seed.slice(1), { encoding: "utf8", timeout: 10000 });
  assert.equal(seeded.status, 0, seeded.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")), { hasCompletedOnboarding: true });
  assert.equal(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"), "planted", "an unreadable member file is left alone");
});
