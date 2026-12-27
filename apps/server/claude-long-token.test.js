// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readToken, saveToken, tokenFile, withToken } from "./claude-long-token.js";
import { ClaudeQuotaService } from "./claude-quota.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { createEngineLoginAdapters } from "./setup/engine-login-adapters.js";
import { TmuxController } from "./tmux.js";
import { reviewerCommand } from "./task-reviewer-runner.js";

const run = promisify(execFile);
const FAKE = `sk-ant-oat01-${"x".repeat(64)}`;
const ID = "claude-0123456789abcdef01234567";
const OTHER = "claude-89abcdef0123456701234567";
const LOGIN = path.join(import.meta.dirname, "claude-token-login.js");
// The child sees this as its whole job: exit 0 only when the token is in its environment and not in its arguments.
const CHECK = `process.exit(process.env.CLAUDE_CODE_OAUTH_TOKEN === "sk-ant-oat01-" + "x".repeat(64) && !process.argv.join().includes("sk-ant-") ? 0 : 1)`;

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "setup-token-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, ID);
  await fs.mkdir(dir);
  return { root, dir };
}

/** Runs the reconnection with a stand-in for the Claude CLI, and one for Anthropic's answer. */
async function login(root, dir, cli, { status = 200, codes = [], options = [] } = {}) {
  const bin = path.join(root, "cli"), stub = path.join(root, "stub.mjs");
  await fs.writeFile(bin, `#!/bin/sh\n${cli}\n`, { mode: 0o700 });
  await fs.writeFile(stub, `globalThis.fetch = async () => new Response("{}", { status: ${status}, headers: { "anthropic-organization-id": "org-1" } });`);
  const child = run(process.execPath, ["--import", stub, LOGIN, ...options, bin, "auth", "login"], { env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: dir }, timeout: 15_000 });
  // One code per link shown, as a person would paste them.
  child.child.stdout.on("data", (chunk) => { if (String(chunk).includes("Paste code here:")) child.child.stdin.write(`${codes.shift()}\r`); });
  const { stdout, stderr } = await child;
  assert.ok(!`${stdout}${stderr}`.includes("sk-ant-"), "the token is never shown");
  return stdout;
}
const ISSUES = `printf "sk-ant-"; printf "oat01-"; printf "%064d\\n" 0 | tr 0 x`;
const LINK = "https://claude.ai/oauth/authorize?";

test("reconnection: the token is captured, sealed, and never printed", async (t) => {
  const { root, dir } = await fixture(t);
  const output = await login(root, dir, `[ "$1" = setup-token ] || exit 9\necho "${LINK}abc"\nread code\n[ "$code" = "code#1" ] || exit 3\n${ISSUES}`, { codes: ["code#1"] });
  assert.match(output, /authorize\?abc\nPaste code here:/);
  assert.match(output, / saved/);
  const sealed = await fs.readFile(tokenFile(dir), "utf8");
  assert.ok(!sealed.includes("sk-ant-"));
  assert.equal((await fs.stat(tokenFile(dir))).mode & 0o777, 0o600);
  const token = await readToken(dir);
  assert.equal(token.accessToken, FAKE);
  assert.equal(token.organizationId, "org-1");
  assert.equal(Math.round((token.expiresAt - Date.now()) / 86_400_000), 365);
});

test("reconnection: a refused code can be tried again from the link shown anew", async (t) => {
  const { root, dir } = await fixture(t);
  const output = await login(root, dir, `echo "${LINK}one"\nread code\necho "Press Enter to retry"\nread retry\nprintf "\\033[2J\\033[H"\necho "${LINK}one"\nread code\n${ISSUES}`, { codes: ["bad", "good"] });
  assert.match(output, /not accepted[\s\S]*authorize\?one\nPaste code here:/);
  assert.match(output, / saved/);
});

test("reconnection: without a usable token, the ordinary sign-in takes over", async (t) => {
  const { root, dir } = await fixture(t);
  await saveToken(dir, FAKE);
  assert.match(await login(root, dir, `[ "$1" = auth ]`), /failed; using auth login/);
  assert.equal(await readToken(dir), null, "the new ordinary sign-in replaces the old token");
  assert.match(await login(root, dir, `[ "$1" = auth ] || { ${ISSUES}; }`, { status: 401 }), /failed; using auth login/);
  assert.equal(await readToken(dir), null, "a token Anthropic refuses is not kept");
});

test("reconnection keeping Claude in Chrome: ordinary sign-in only, and it replaces the token once it succeeds", async (t) => {
  const { root, dir } = await fixture(t);
  await saveToken(dir, FAKE);
  await assert.rejects(login(root, dir, `[ "$1" = auth ] && exit 4`, { options: ["--ordinary"] }));
  assert.ok(await readToken(dir), "a sign-in given up changes nothing");
  const output = await login(root, dir, `[ "$1 $2" = "auth login" ] && echo ordinary`, { options: ["--ordinary"] });
  assert.equal(output, "ordinary\n");
  assert.equal(await readToken(dir), null);

  const adapters = createEngineLoginAdapters({ claudeBinary: "/bin/claude", claudeAccounts: { directory: () => dir, list: () => [] } });
  assert.match(await adapters.claude.loginCommand(ID), /claude-token-login\.js'? '?\/bin\/claude/);
  assert.match(await adapters.claude.loginCommand(ID, { keepChrome: true }), /claude-token-login\.js'? --ordinary '?\/bin\/claude'? auth login --claudeai$/);
  assert.doesNotMatch(await adapters.claude.loginCommand("main", { keepChrome: true }), /claude-token-login/);
});

test("an expired or unreadable token leaves the ordinary sign-in in charge", async (t) => {
  const { root, dir } = await fixture(t);
  await saveToken(dir, FAKE, { now: Date.now() - 366 * 86_400_000 });
  assert.equal(await readToken(dir), null);
  await run(...split(withToken([process.execPath, "-e", "process.exit(process.env.CLAUDE_CODE_OAUTH_TOKEN ? 1 : 0)"], dir)), { env: { PATH: process.env.PATH } });
  await saveToken(dir, FAKE);
  await fs.writeFile(path.join(root, `.${ID}.key`), Buffer.alloc(32));
  assert.equal(await readToken(dir), null);
});

const split = ([file, ...args]) => [file, args];

test("the token reaches Claude Code through its environment only", async (t) => {
  const { dir } = await fixture(t);
  assert.deepEqual(withToken(["claude"], dir), ["claude"], "no token: same command");
  await saveToken(dir, FAKE);
  const command = withToken([process.execPath, "-e", CHECK], dir);
  assert.ok(!command.join(" ").includes(FAKE));
  await run(...split(command), { env: { PATH: process.env.PATH } });
});

test("a sandbox that clears its environment still gets the token, outside its arguments", async (t) => {
  const { root, dir } = await fixture(t);
  await saveToken(dir, FAKE);
  // Stand-in for bubblewrap: reads the extra options from the descriptor it is given.
  const bwrap = path.join(root, "bwrap");
  await fs.writeFile(bwrap, `#!${process.execPath}\nconst a = process.argv.slice(2), i = a.indexOf("--args");\nconst extra = require("fs").readFileSync(Number(a[i + 1]), "utf8").split("\\0");\nconsole.log(JSON.stringify({ leaked: a.join().includes("sk-ant-"), before: a.slice(0, i), after: a.slice(i + 2), ok: extra[0] === "--setenv" && extra[1] === "CLAUDE_CODE_OAUTH_TOKEN" && extra[2].length === 77 }));\n`, { mode: 0o700 });
  const { stdout } = await run(...split(withToken([bwrap, "--clearenv", "--", "claude", "--", "x"], dir)), { env: { PATH: process.env.PATH } });
  assert.deepEqual(JSON.parse(stdout), { leaked: false, before: ["--clearenv"], after: ["--", "claude", "--", "x"], ok: true });
});

test("agents and reviews of the account start through the helper, others do not", async (t) => {
  const { dir } = await fixture(t);
  await saveToken(dir, FAKE);
  const launched = [];
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp", claudeConfigForAccount: () => dir });
  tmux.launch = async (args, _index, command) => { launched.push({ args, command }); return {}; };
  const pane = ["new-session", "-d", "-s", "noyau-x", "-c", "/tmp"];
  await tmux.spawn([...pane, ...tmux.accountEnvironment("claude", ID), tmux.commands.claude, "--resume", "a"]);
  await tmux.spawn([...pane, tmux.commands.claude]);
  const [account, primary] = launched;
  const at = account.command.indexOf(process.execPath);
  assert.equal(account.command[at - 1], `CLAUDE_CONFIG_DIR=${dir}`, "after `env -u CLAUDE_CODE_OAUTH_TOKEN`, which would drop it");
  assert.deepEqual(account.command.slice(at + 2), [dir, tmux.commands.claude, "--resume", "a"]);
  assert.deepEqual(account.args, [...pane, ...account.command]);
  assert.ok(!account.args.join().includes("sk-ant-"));
  assert.deepEqual(primary.command, [tmux.commands.claude]);

  tmux.sandbox = { applies: () => true, wrap: async (command) => ["bwrap", "--clearenv", "--", ...command] };
  tmux.defaultTerminal = async () => "xterm";
  await tmux.spawn([...pane, ...tmux.accountEnvironment("claude", ID), tmux.commands.claude]);
  const sandboxed = launched.at(-1).command;
  assert.deepEqual([sandboxed[0], ...sandboxed.slice(2, 6)], [process.execPath, dir, "bwrap", "--clearenv", "--"]);
  assert.ok(!sandboxed.includes("CLAUDE_CODE_OAUTH_TOKEN") && sandboxed.includes("ANTHROPIC_API_KEY"), "not unset again inside the sandbox");

  const review = reviewerCommand({ engine: `claude:${ID}`, claudeConfigFor: () => dir });
  assert.equal(review.file, process.execPath);
  assert.deepEqual(review.args.slice(1, 3), [dir, "claude"]);
  assert.equal(reviewerCommand({ engine: "claude" }).file, "claude");
});

test("the account keeps its identity and plan, and a wrong login shows as the same identity", async (t) => {
  const { root, dir } = await fixture(t);
  const other = path.join(root, OTHER);
  await fs.mkdir(other);
  const profile = (organizationUuid, emailAddress) => JSON.stringify({ oauthAccount: { organizationUuid, emailAddress, organizationType: "claude_max", organizationRateLimitTier: "default_claude_max_5x" } });
  await fs.writeFile(path.join(dir, ".claude.json"), profile("org-1", "a@example.com"));
  await fs.writeFile(path.join(other, ".claude.json"), profile("org-2", "b@example.com"));
  const entries = { [ID]: { name: "a@example.com" }, [OTHER]: { name: "Second" } };
  const renewals = [];
  const accounts = new ClaudeAccounts({ root, store: { get: (id) => entries[id], all: () => entries }, run: async (_file, args, { env }) => {
    if (args[0] === "auth") return { stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "b@example.com", orgId: "org-2", loginExpiresAt: "2027-01-02T22:44:56.427Z" }) };
    renewals.push({ token: env.CLAUDE_CODE_OAUTH_TOKEN, args });
  } });
  const ordinary = await accounts.inspect(OTHER);
  assert.equal(ordinary.loginExpiresAt, Date.parse("2027-01-02T22:44:56.427Z"));
  const stamp = await accounts.credentialStamp(ID);

  await saveToken(dir, FAKE, { organizationId: "org-1" });
  assert.notEqual(await accounts.credentialStamp(ID), stamp);
  const own = await accounts.inspect(ID);
  assert.equal(own.connected, true);
  assert.equal(own.plan.label, "Max 5x");
  assert.equal(own.nameMatchesEmail, true);
  assert.ok(own.identity && own.identity !== ordinary.identity);
  assert.ok(own.loginExpiresAt > Date.now() + 364 * 86_400_000);
  assert.ok(!JSON.stringify(own).includes("sk-ant-"));

  await saveToken(dir, FAKE, { organizationId: "org-2" });
  assert.equal((await accounts.inspect(ID)).identity, ordinary.identity);
  await accounts.renewToken(ID);
  assert.ok(renewals[0].token === FAKE && !renewals[0].args.join().includes("sk-ant-"));
});

test("quota: usage endpoint, else the headers of a tiny request, else a reconnection", async (t) => {
  const { dir } = await fixture(t);
  await saveToken(dir, FAKE);
  let reading, requests = [], usage = 200, messages = 200, now = Date.now();
  const service = new ClaudeQuotaService({
    setupDir: dir, now: () => now, store: { get: () => reading, set: (_key, value) => { assert.ok(!JSON.stringify(value).includes("sk-ant-")); reading = value; } },
    fetchImpl: async (url, options) => {
      requests.push(url);
      assert.equal(options.headers.authorization, `Bearer ${FAKE}`);
      if (url.includes("/usage")) return usage === 200 ? Response.json({ five_hour: { utilization: 12 }, seven_day: { utilization: 25 } }) : new Response(null, { status: usage });
      assert.equal(JSON.parse(options.body).max_tokens, 1);
      return messages === 200 ? new Response("{}", { headers: { "anthropic-ratelimit-unified-5h-utilization": "0.14", "anthropic-ratelimit-unified-5h-reset": "1797428400", "anthropic-ratelimit-unified-7d-utilization": "0.26", "anthropic-ratelimit-unified-7d-reset": "1797796800" } }) : new Response(null, { status: messages });
    },
  });
  await service.refresh();
  assert.deepEqual([reading.fiveHour.remainingPercent, reading.sevenDay.remainingPercent, requests.length], [88, 75, 1]);

  // user:inference only: refused by the usage endpoint.
  usage = 403; reading = undefined; requests = [];
  await service.refresh();
  assert.deepEqual([reading.fiveHour.remainingPercent, reading.sevenDay.remainingPercent, requests.length], [86, 74, 2]);
  assert.equal(reading.fiveHour.resetsAt, new Date(1797428400 * 1000).toISOString());
  assert.equal(reading.source, "usage-live");
  await service.refresh();
  assert.equal(requests.filter((url) => url.endsWith("/v1/messages")).length, 1, "a recent reading is not asked again");

  messages = 401; now += 10 * 60_000;
  await service.refresh();
  assert.equal(service.tokenExpired, true);
});

test("quota: a throttled usage endpoint does not hide a long-lived account's quota, and an answer without one is logged once", async (t) => {
  const { dir } = await fixture(t);
  await saveToken(dir, FAKE);
  let now = Date.now(), reading, headers = {}, usageCalls = 0;
  const warnings = [];
  const service = new ClaudeQuotaService({
    setupDir: dir, now: () => now, log: { warn: (line) => warnings.push(line) }, store: { get: () => reading, set: (_key, value) => { reading = value; } },
    fetchImpl: async (url) => {
      if (url.includes("/usage")) { usageCalls += 1; return new Response(null, { status: 429, headers: { "retry-after": "3600" } }); }
      return new Response("{}", { headers });
    },
  });
  await service.refresh(); now += 10 * 60_000; await service.refresh();
  assert.equal(reading, undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /HTTP 200/);
  assert.ok(!warnings[0].includes("sk-ant-"));
  headers = { "anthropic-ratelimit-unified-5h-utilization": "0.5", "anthropic-ratelimit-unified-5h-reset": "1797428400" };
  now += 10 * 60_000; await service.refresh();
  assert.equal(reading.fiveHour.remainingPercent, 50);
  assert.equal(usageCalls, 1, "the usage endpoint keeps its pause");
});

test("quota: probed every 10 min under a running agent, at most hourly on an idle account and only to choose one", async (t) => {
  const { dir } = await fixture(t);
  await saveToken(dir, FAKE);
  let now = Date.now(), running = true, reading, probes = 0, status = 200;
  const create = () => new ClaudeQuotaService({
    setupDir: dir, now: () => now, running: async () => running, store: { get: () => reading, set: (_key, value) => { reading = value; } },
    fetchImpl: async (url) => {
      if (url.includes("/usage")) return new Response(null, { status: 403 });
      probes += 1;
      return new Response("{}", { status, headers: status === 200 ? { "anthropic-ratelimit-unified-5h-utilization": "0.5", "anthropic-ratelimit-unified-5h-reset": "1797428400" } : {} });
    },
  });
  let service = create();
  const after = async (minutes, options) => {
    now += minutes * 60_000;
    const before = probes, stored = reading;
    await service.refresh(options);
    if (reading !== stored) reading = { ...reading, updatedAt: new Date(now).toISOString() };
    return probes - before;
  };
  assert.deepEqual([await after(0), await after(5), await after(5), await after(5, { choosing: true })], [1, 0, 1, 0]);

  running = false;
  assert.equal(await after(24 * 60), 0, "an idle account is not read for its card");
  assert.equal(await after(0, { choosing: true }), 1);
  assert.equal(await after(50, { choosing: true }), 0);
  service = create();
  assert.equal(await after(5, { choosing: true }), 0, "still counted after a restart");
  assert.equal(await after(5, { choosing: true }), 1);

  reading = { ...reading, source: "statusline-live" };
  assert.equal(await after(30, { choosing: true }), 0);
  running = true;
  assert.equal(await after(0), 1, "an agent starts on it");

  status = 401;
  assert.equal(await after(10), 1);
  assert.equal(service.tokenExpired, true);
  assert.equal(await after(5), 0);
  assert.equal(service.tokenExpired, true, "still refused between two probes");
});
