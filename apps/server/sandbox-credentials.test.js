// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { bwrapAvailable, memberCredentials, sandboxCommand, seedCommand } from "./sandbox.js";
import { onTeardown, removeTempDir, stopChild } from "./test-support/teardown.js";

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

test("owner's Noyau account: private copy at the account path, only its credentials bound in", () => {
  const account = `${claudeRoot}/claude-abc`;
  const made = [];
  const args = sandboxCommand(["env", `CLAUDE_CONFIG_DIR=${account}`, `CODEX_HOME=${codexRoot}/codex-x`, "claude"], { ...member(true), mkdir: (dir) => made.push(dir) });
  const mounted = binds(args);
  assert.deepEqual(made, ["/home/u/noyau/.data/sandbox-accounts/p1/claude-abc", "/home/u/noyau/.data/sandbox-accounts/p1/codex-x"]);
  assert.ok(mounted.includes(`/home/u/noyau/.data/sandbox-accounts/p1/claude-abc>${account}`));
  assert.ok(binds(args, "--ro-bind").includes(`${account}/.credentials.json>${account}/.credentials.json`));
  assert.ok(binds(args, "--ro-bind").includes(`${codexRoot}/codex-x/auth.json>${codexRoot}/codex-x/auth.json`));
  assert.ok(!mounted.includes(`${account}>${account}`), "the account itself (settings, hooks, CLAUDE.md, skills) stays out");
  assert.ok(after(args, `/home/u/noyau/.data/sandbox-accounts/p1/claude-abc`, `${account}/.credentials.json`));
  // The member's own engine accounts stay writable as before.
  const engine = sandboxCommand(["env", `HOME=${engineRoot}/grok-1`, "grok"], member(true));
  assert.ok(binds(engine).includes(`${engineRoot}/grok-1>${engineRoot}/grok-1`));
});

test("explicit environment: everything inherited is cleared, only the allowlist and the pane variables come back", (t) => {
  process.env.NOYAU_SECRET_PROBE = "leak";
  onTeardown(t, () => { delete process.env.NOYAU_SECRET_PROBE; });
  const args = sandboxCommand(["claude"], { ...member(true), env: { TERM: "tmux-256color", NOYAU_SESSION_ID: "s1", NOYAU_AGENT_TOKEN: "agent", DO_NOT_TRACK: "1", NOYAU_TOKEN: "master" } });
  const set = Object.fromEntries(args.flatMap((value, index) => (value === "--setenv" ? [[args[index + 1], args[index + 2]]] : [])));
  assert.ok(args.indexOf("--clearenv") >= 0 && args.indexOf("--clearenv") < args.indexOf("--setenv"));
  assert.equal(set.PATH, process.env.PATH);
  assert.equal(set.TERM, "tmux-256color");
  assert.equal(set.NOYAU_SESSION_ID, "s1");
  assert.equal(set.DO_NOT_TRACK, "1");
  assert.equal(set.HOME, "/home/u");
  assert.equal(set.NOYAU_SANDBOX, "1");
  assert.ok(!("NOYAU_TOKEN" in set) && !("NOYAU_SECRET_PROBE" in set));
  // Without an explicit environment (server one-off commands, already filtered), nothing changes.
  assert.ok(!sandboxCommand(["git"], member(true)).includes("--clearenv"));
});

test("seed: only onboarding keys of the owner's config, written by the member's own sandbox", () => {
  const files = { "/home/u/.claude.json": { hasCompletedOnboarding: true, lastOnboardingVersion: "2.1", mcpServers: { x: {} }, projects: {} }, "/home/u/.claude/settings.json": { theme: "dark", hooks: { Stop: [] } } };
  const seed = seedCommand(["claude"], member(true), { share: true, node: "/usr/bin/node", read: (file) => files[file] || null });
  assert.equal(seed[0], "bwrap");
  const [file, script, payload] = seed.slice(seed.indexOf("--") + 1).slice(1);
  assert.equal(file, "-e");
  assert.match(script, /renameSync/);
  assert.deepEqual(JSON.parse(payload), [{ file: "/home/u/.claude.json", values: { hasCompletedOnboarding: true, lastOnboardingVersion: "2.1" } }, { file: "/home/u/.claude/settings.json", values: { theme: "dark" } }]);
  assert.equal(seedCommand(["claude"], member(false), { share: false, read: (file) => files[file] }), null);
  const account = seedCommand(["env", `CLAUDE_CONFIG_DIR=${claudeRoot}/claude-abc`, "claude"], member(false), { share: false, node: "/usr/bin/node", read: (file) => (file.endsWith(".claude.json") ? { hasCompletedOnboarding: true } : null) });
  assert.deepEqual(JSON.parse(account.at(-1)), [{ file: `${claudeRoot}/claude-abc/.claude.json`, values: { hasCompletedOnboarding: true } }]);
  assert.ok(binds(account).includes(`/home/u/noyau/.data/sandbox-accounts/p1/claude-abc>${claudeRoot}/claude-abc`), "seeded into the private copy");
});

test("seed: the Console key mode skips onboarding without the owner's account identity or credential files", () => {
  const files = { "/home/u/.claude.json": { hasCompletedOnboarding: true, oauthAccount: { emailAddress: "owner@example.test" } } };
  const seed = seedCommand(["claude"], member(false), { share: true, omit: ["oauthAccount"], node: "/usr/bin/node", read: (file) => files[file] || null });
  assert.deepEqual(JSON.parse(seed.at(-1)), [{ file: "/home/u/.claude.json", values: { hasCompletedOnboarding: true } }]);
  assert.ok(!seed.some((value) => String(value).includes(".credentials.json")));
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


test("read-only credential bind keeps the original inode after host token rotation", { skip: process.platform !== "linux" || !bwrapAvailable(), timeout: 10000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-credential-rotation-"));
  onTeardown(t, () => removeTempDir(tmp));
  const owner = path.join(tmp, "owner"); const root = path.join(tmp, "noyau");
  const dataDir = path.join(root, ".data"); const work = path.join(tmp, "work"); const home = path.join(dataDir, "sandbox-home");
  for (const dir of [path.join(owner, ".claude"), dataDir, work, home]) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(owner, ".claude", ".credentials.json");
  fs.writeFileSync(file, "old-token");
  const options = { ...memberCredentials({ hostHome: owner, share: true, overlayRoot: path.join(dataDir, "accounts"), accountRoots: [] }), cwd: work, home, hostHome: owner, root, dataDir };
  const args = sandboxCommand(["/bin/sh", "-c", 'cat "$HOME/.claude/.credentials.json"; echo; read ignored; cat "$HOME/.claude/.credentials.json"'], options);
  const child = spawn(args[0], args.slice(1), { stdio: ["pipe", "pipe", "pipe"] });
  onTeardown(t, () => stopChild(child));
  let output = ""; let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.stdout.on("data", (chunk) => { output += chunk; if (output.includes("\n")) resolve(); });
    child.once("exit", (code) => reject(new Error(`sandbox exited before rotation: ${code} ${stderr}`)));
  });
  fs.writeFileSync(`${file}.new`, "new-token");
  fs.renameSync(`${file}.new`, file);
  child.stdin.end("continue\n");
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  assert.equal(code, 0, stderr);
  assert.equal(output, "old-token\nold-token");
  assert.equal(fs.readFileSync(file, "utf8"), "new-token");
});

test("member receives only credentials for the selected engine", async () => {
  const { sharedCredentialEngine, sharedCredentialConfigDirectory } = await import("./sandbox.js");
  const binaries = { claude: "/bin/claude", codex: "/bin/codex", antigravity: "/bin/antigravity" };
  assert.equal(sharedCredentialEngine(["env", "-u", "FOO", "CODEX_HOME=/x", "/bin/codex"], binaries), "codex");
  assert.equal(sharedCredentialEngine(["/bin/sh", "-c", "codex"], binaries), null);
  assert.equal(sharedCredentialConfigDirectory(["env", "CODEX_HOME=/account", "/bin/codex"], "codex"), "/account");
  assert.equal(sharedCredentialConfigDirectory(["env", "HOME=/account", "/bin/antigravity"], "antigravity"), "/account");
  assert.deepEqual(memberCredentials({ hostHome: "/home/u", share: true, engine: "codex", accountDir: "/account", overlayRoot: "/tmp/a", accountRoots: [] }).credentialFiles, []);
  const selected = memberCredentials({ hostHome: "/home/u", share: true, engine: "codex", overlayRoot: "/tmp/a", accountRoots: [] });
  assert.deepEqual(selected.credentialFiles, ["/home/u/.codex/auth.json"]);
  assert.deepEqual(selected.privateAccounts.files, ["auth.json"]);
  assert.deepEqual(memberCredentials({ hostHome: "/home/u", share: true, engine: null, overlayRoot: "/tmp/a", accountRoots: [] }).credentialFiles, []);
});
