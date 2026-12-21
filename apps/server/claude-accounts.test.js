// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClaudeAccounts } from "./claude-accounts.js";

test("creates isolated private directories and stores only account labels", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-accounts-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entries = {};
  const store = { set: async (id, value) => { entries[id] = value; }, get: (id) => entries[id], all: () => entries };
  const sharedRoot = path.join(root, "shared");
  await fs.mkdir(path.join(sharedRoot, "skills"), { recursive: true });
  await fs.writeFile(path.join(sharedRoot, "CLAUDE.md"), "instructions");
  await fs.writeFile(path.join(sharedRoot, ".credentials.json"), "test-only");
  const accounts = new ClaudeAccounts({ root: path.join(root, "accounts"), sharedRoot, store, run: async () => ({ stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", secret: "never-return" }) }) });
  const first = await accounts.add("Personnel"), second = await accounts.add("Deuxième");
  assert.notEqual(first.id, second.id);
  assert.equal((await fs.stat(accounts.directory(first.id))).mode & 0o777, 0o700);
  assert.deepEqual(accounts.list(), [{ ...first, enabled: true }, { ...second, enabled: true }]);
  assert.equal(await accounts.connected(first.id), true);
  await accounts.prepare(first.id);
  assert.equal(await fs.readFile(path.join(accounts.directory(first.id), "CLAUDE.md"), "utf8"), "instructions");
  assert.equal((await fs.lstat(path.join(accounts.directory(first.id), "skills"))).isSymbolicLink(), true);
  await assert.rejects(fs.lstat(path.join(accounts.directory(first.id), ".credentials.json")), { code: "ENOENT" });
  // First launch without welcome screen or no-permission mode confirmation, existing keys preserved.
  await fs.writeFile(path.join(sharedRoot, "settings.json"), JSON.stringify({ skipDangerousModePermissionPrompt: true, hooks: { secret: 1 } }));
  await fs.writeFile(path.join(accounts.directory(first.id), ".claude.json"), JSON.stringify({ theme: "light", oauthAccount: { kept: true } }));
  await accounts.prepare(first.id);
  const settings = JSON.parse(await fs.readFile(path.join(accounts.directory(first.id), "settings.json"), "utf8"));
  assert.deepEqual(settings, { theme: "dark", skipDangerousModePermissionPrompt: true });
  const config = JSON.parse(await fs.readFile(path.join(accounts.directory(first.id), ".claude.json"), "utf8"));
  assert.deepEqual(config, { theme: "light", oauthAccount: { kept: true }, hasCompletedOnboarding: true });
  const cwd = path.join(root, "project");
  await fs.mkdir(path.join(cwd, ".claude"), { recursive: true });
  await accounts.assertCompatible(first.id, cwd);
  await fs.writeFile(path.join(cwd, ".claude", "settings.json"), JSON.stringify({ env: { ANTHROPIC_API_KEY: "test-only" } }));
  await assert.rejects(accounts.assertCompatible(first.id, cwd), /enforces another provider/);
  assert.match(accounts.loginCommand(first.id), /auth login --claudeai$/);
  assert.ok(accounts.loginCommand(first.id).includes(first.id));
  assert.ok(!JSON.stringify(entries).includes("never-return"));
  assert.throws(() => accounts.directory("../../outside"), /Claude account not found/);
  await assert.rejects(accounts.add("\n"), /Invalid account name/);
});

test("connection detection ignores API keys and hides command errors", async () => {
  const id = "claude-0123456789abcdef01234567";
  const store = { get: () => ({ name: "test" }) };
  const service = new ClaudeAccounts({ store, run: async (_binary, _args, options) => {
    assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
    return { stdout: JSON.stringify({ loggedIn: true, authMethod: "api_key" }) };
  } });
  assert.equal(await service.connected(id), false);
  service.run = async () => { throw new Error("sensitive output"); };
  assert.equal(await service.connected(id), false);
});

test("login command quotes server paths without accepting caller-supplied paths", () => {
  const id = "claude-0123456789abcdef01234567";
  const service = new ClaudeAccounts({ root: "/tmp/a'b", binary: "/bin/claude", store: { get: () => ({ name: "test" }) } });
  assert.ok(service.loginCommand(id).includes(`CLAUDE_CONFIG_DIR='/tmp/a'\\''b/${id}' '/bin/claude' auth login --claudeai`));
  assert.ok(service.loginCommand(id).includes("-u ANTHROPIC_API_KEY"));
  assert.throws(() => service.loginCommand("../other"), /Claude account not found/);
});

test("account identity comparison is private and fails closed when details are missing", async () => {
  const id = "claude-0123456789abcdef01234567";
  const service = new ClaudeAccounts({ store: { get: () => ({ name: "test" }) }, run: async () => ({ stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "fake@example.invalid", orgId: "fake-org", token: "fake-secret" }) }) });
  const first = await service.inspect(id), second = await service.inspect(null);
  assert.equal(first.connected, true);
  assert.equal(first.identity, second.identity);
  assert.doesNotMatch(JSON.stringify(first), /example|fake-org|fake-secret/);
  service.run = async () => ({ stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }) });
  assert.equal((await service.inspect(id)).identity, null);
});


test("an erased session is reported as lost, a never-signed-in account is not", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-account-erased-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "claude-0123456789abcdef01234567";
  const service = new ClaudeAccounts({ root, store: { get: () => ({ name: "test" }) }, run: async () => ({ stdout: JSON.stringify({ loggedIn: false, authMethod: "none" }) }) });
  await fs.mkdir(path.join(root, id), { recursive: true });
  assert.equal((await service.inspect(id)).sessionLost, undefined);
  await fs.writeFile(path.join(root, id, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0 } }));
  assert.equal((await service.inspect(id)).sessionLost, true);
  await fs.writeFile(path.join(root, id, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "a", refreshToken: "r" } }));
  assert.equal((await service.inspect(id)).sessionLost, undefined);
});

test("rename and removal preserve files and reject accounts still in use", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-account-edit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entries = {};
  const store = { set: async (id, value) => { entries[id] = value; }, get: (id) => entries[id], all: () => entries, remove: async (id) => { delete entries[id]; } };
  const accounts = new ClaudeAccounts({ root, store });
  const account = await accounts.add("Ancien");
  await fs.writeFile(path.join(accounts.directory(account.id), "keep"), "retained");
  assert.equal((await accounts.rename(account.id, " Nouveau ")).name, "Nouveau");
  await assert.rejects(accounts.rename(account.id, ""), /Invalid account name/);
  await assert.rejects(accounts.remove(account.id, { one: { claudeAccountId: account.id } }), /account is used by an agent/);
  await accounts.remove(account.id, {});
  assert.equal(accounts.list().length, 0);
  assert.equal(await fs.readFile(path.join(root, account.id, "keep"), "utf8"), "retained");
});

test("subscription label shown next to each account", async () => {
  const { claudePlan } = await import("./subscription-plan.js");
  const claudePlanLabel = (status, profile = null) => claudePlan({ status, profile })?.label || null;
  assert.equal(claudePlanLabel({ planTier: "max_5x", subscriptionType: "max" }), "Max 5x");
  assert.equal(claudePlanLabel({ subscriptionType: "pro" }), "Pro");
  assert.equal(claudePlanLabel({ planTier: "<script>" }), null);
  assert.equal(claudePlanLabel({}), null);
  assert.equal(claudePlanLabel({ planTier: "max_5x" }, { organizationType: "claude_pro", organizationRateLimitTier: "default_claude_ai" }), "Pro");
  assert.equal(claudePlanLabel({ planTier: "pro" }, { organizationType: "claude_max", organizationRateLimitTier: "default_claude_max_20x" }), "Max 20x");
});

test("global compaction: native window written, per-model choices removed", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-compact-"));
  const id = "claude-0123456789abcdef01234567";
  const store = { get: (key) => key === id ? { name: "A" } : null, all: () => ({ [id]: { name: "A" } }) };
  const accounts = new ClaudeAccounts({ store, root, sharedRoot: path.join(root, "shared") });
  await fs.mkdir(path.join(root, id));
  await fs.writeFile(path.join(root, id, "settings.json"), JSON.stringify({ theme: "dark", modelSettings: { "claude-opus-5-5": { autoCompactWindow: 300000 }, "claude-sonnet-5-5": { effortLevel: "low", autoCompactWindow: 100000 } } }));
  await accounts.applyAutoCompactAll(200000);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, id, "settings.json"), "utf8")), { theme: "dark", autoCompactWindow: 200000, modelSettings: { "claude-sonnet-5-5": { effortLevel: "low" } } });
  await accounts.applyAutoCompact(id, null);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, id, "settings.json"), "utf8")).autoCompactWindow, undefined);
});

test("token renewal runs a minimal Claude Code turn in the account's profile, from a throwaway folder", async () => {
  const id = "claude-0123456789abcdef01234567";
  let seen = null;
  const service = new ClaudeAccounts({ store: { get: () => ({ name: "test" }) }, run: async (binary, args, options) => {
    seen = { binary, args, options, existed: await fs.stat(options.cwd).then(() => true) };
    return { stdout: "{}" };
  } });
  await service.renewToken(id);
  assert.deepEqual(seen.args.slice(0, 4), ["-p", "ok", "--model", "haiku"]);
  assert.ok(seen.args.includes("--no-session-persistence"));
  assert.equal(seen.args[seen.args.indexOf("--tools") + 1], "");
  assert.equal(seen.options.env.CLAUDE_CONFIG_DIR, service.configFor(id));
  assert.equal(seen.options.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(seen.existed, true);
  await assert.rejects(fs.stat(seen.options.cwd), { code: "ENOENT" });
  await assert.rejects(service.renewToken(""), /Claude account not found/);
});

test("simultaneous renewals of one account share a single Claude Code run", async () => {
  const id = "claude-0123456789abcdef01234567";
  let runs = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const service = new ClaudeAccounts({ store: { get: () => ({ name: "test" }) }, run: async () => { runs += 1; await gate; return { stdout: "{}" }; } });
  const first = service.renewToken(id);
  const second = service.renewToken(id);
  const other = service.renewToken("claude-89abcdef0123456789abcdef");
  release();
  await Promise.all([first, second, other]);
  assert.equal(runs, 2);
  await service.renewToken(id);
  assert.equal(runs, 3);
});

test("credential stamp changes when an account signs in again", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-account-stamp-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entries = {};
  const store = { set: async (id, value) => { entries[id] = value; }, get: (id) => entries[id], all: () => entries, remove: async (id) => { delete entries[id]; } };
  const accounts = new ClaudeAccounts({ root, store });
  const { id } = await accounts.add("Stamp");
  const directory = accounts.directory(id);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, ".credentials.json"), "{}");
  await fs.writeFile(path.join(directory, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "a@example.invalid" } }));
  const first = await accounts.credentialStamp(id);
  assert.equal(await accounts.credentialStamp(id), first);
  await fs.writeFile(path.join(directory, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "b@example.invalid" } }));
  assert.notEqual(await accounts.credentialStamp(id), first);
  assert.doesNotMatch(first, /example/);
});

test("the key of a compatible provider stays with its host", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-router-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entries = new Map();
  const store = { get: (id) => entries.get(id) || null, set: async (id, value) => { entries.set(id, value); }, remove: async (id) => { entries.delete(id); }, all: () => Object.fromEntries(entries) };
  const accounts = new ClaudeAccounts({ store, root });
  const { id } = await accounts.addRouter({ name: "Router", preset: "custom", baseUrl: "https://router.example.com", token: "sk-router-secret" });
  const key = async () => JSON.parse(await fs.readFile(path.join(root, id, "settings.json"), "utf8")).env.ANTHROPIC_AUTH_TOKEN;
  await accounts.updateRouter(id, { baseUrl: "https://router.example.com/api", model: "m" });
  assert.equal(await key(), "sk-router-secret");
  await accounts.updateRouter(id, { baseUrl: "https://elsewhere.example.com" });
  assert.equal(await key(), "");
  assert.equal(await accounts.routerTokenSet(id), false);
  await accounts.updateRouter(id, { baseUrl: "https://third.example.com", token: "sk-third-secret" });
  assert.equal(await key(), "sk-third-secret");
});
