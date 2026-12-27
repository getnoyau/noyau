// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { saveToken } from "./claude-long-token.js";
import { readClaudeQuota } from "./claude-quota-cli.js";
import { ClaudeQuotaService } from "./claude-quota.js";

const TOKEN = `sk-ant-oat01-${"x".repeat(64)}`;
const HOUR = 60 * 60_000;
const START = Date.parse("2026-01-01T12:00:00Z");
const event = (windows) => ({ type: "rate_limit_event", rate_limit_info: { status: "allowed", ...(windows ? { unifiedWindows: windows } : {}) } });
const WINDOWS = { five_hour: { utilization: 0.19, resetsAt: (START + HOUR) / 1000 }, seven_day: { utilization: 0.37, resetsAt: (START + 48 * HOUR) / 1000 } };
const REFUSED = [{ type: "assistant", error: "authentication_failed" }, { type: "result", is_error: true, api_error_status: 401, result: "Failed to authenticate" }];

// A stand-in for Claude Code: logs how it was started, prints the lines of `script.json`, or hangs.
const FAKE = `
import fs from "node:fs";
import path from "node:path";
const dir = process.env.CLAUDE_CONFIG_DIR;
fs.appendFileSync(path.join(dir, "runs.jsonl"), JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env).filter((name) => /^(CLAUDE|ANTHROPIC)/.test(name)).sort(), token: process.env.CLAUDE_CODE_OAUTH_TOKEN }) + "\\n");
const script = JSON.parse(fs.readFileSync(path.join(dir, "script.json"), "utf8"));
if (script.hang) setInterval(() => {}, 1000);
else { for (const line of script.lines) console.log(JSON.stringify(line)); process.exitCode = script.exit || 0; }
`;

async function account(t, script = { lines: [event(WINDOWS)] }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "quota-direct-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "account");
  await fs.mkdir(dir);
  const fake = path.join(root, "claude.mjs");
  await fs.writeFile(fake, FAKE);
  const say = (next) => fs.writeFile(path.join(dir, "script.json"), JSON.stringify(next));
  await say(script);
  await saveToken(dir, TOKEN, { now: START });
  const runs = async () => (await fs.readFile(path.join(dir, "runs.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { dir, say, runs, command: [process.execPath, fake] };
}

async function service(t, { script, stored = null, running = false, timeoutMs } = {}) {
  const fake = await account(t, script);
  const state = { now: START, running, quota: stored, warnings: [] };
  const quota = new ClaudeQuotaService({
    setupDir: fake.dir, now: () => state.now, running: async () => state.running, command: () => fake.command,
    ...(timeoutMs ? { readQuota: (dir, token, options) => readClaudeQuota(dir, token, { ...options, timeoutMs }) } : {}),
    store: { get: () => state.quota, set: async (_key, value) => { assert.ok(!JSON.stringify(value).includes("sk-ant-")); state.quota = value; } },
    fetchImpl: async () => assert.fail("a long-lived token asks the API nothing itself"),
    log: { warn: (line) => state.warnings.push(line) },
  });
  return { ...fake, quota, state };
}

const reading = (updatedAt, resetsAt = START + HOUR) => ({ source: "statusline-live", updatedAt: new Date(updatedAt).toISOString(), fiveHour: { remainingPercent: 60, resetsAt: new Date(resetsAt).toISOString() } });

test("Claude Code gives the figures, started bare and with the token in its environment only", async (t) => {
  const fake = await account(t);
  const result = await readClaudeQuota(fake.dir, TOKEN, { command: fake.command, env: { ...process.env, ANTHROPIC_API_KEY: "billed", CLAUDECODE: "1" } });
  assert.equal(result.status, "ok");
  assert.deepEqual([result.quota.fiveHour.remainingPercent, result.quota.sevenDay.remainingPercent], [81, 63]);
  assert.equal(result.quota.fiveHour.resetsAt, new Date(START + HOUR).toISOString());
  const [run] = await fake.runs();
  assert.ok(!run.args.join(" ").includes("sk-ant-"));
  for (const flag of ["--strict-mcp-config", "--no-session-persistence", "--setting-sources", "--tools"]) assert.ok(run.args.includes(flag), flag);
  assert.equal(run.token, TOKEN);
  assert.ok(!run.env.includes("ANTHROPIC_API_KEY") && !run.env.includes("CLAUDECODE"));
  assert.equal(await fs.realpath(run.cwd), await fs.realpath(path.join(fake.dir, ".noyau-quota-read")));
});

test("an older Claude Code, a missing one, a timeout and a refused token each say what happened", async (t) => {
  const fake = await account(t, { lines: [event(null)] });
  const read = (options = {}) => readClaudeQuota(fake.dir, TOKEN, { command: fake.command, ...options });
  assert.deepEqual(await read(), { status: "failed", reason: "no-figures" });
  assert.deepEqual(await read({ command: [path.join(fake.dir, "absent")] }), { status: "failed", reason: "no-cli" });
  await fake.say({ hang: true });
  assert.deepEqual(await read({ timeoutMs: 300 }), { status: "failed", reason: "timeout" });
  await fake.say({ lines: REFUSED, exit: 1 });
  assert.deepEqual(await read(), { status: "refused" });
  // A used up window is still a figure, whatever the answer to the turn.
  await fake.say({ lines: [event({ five_hour: { utilization: 1, resetsAt: START / 1000 } }), { type: "result", is_error: true, api_error_status: 429 }], exit: 1 });
  const spent = await read();
  assert.deepEqual([spent.status, spent.quota.fiveHour.remainingPercent, spent.quota.sevenDay], ["ok", 0, null]);
});

test("a screen looking at an old reading reads again, ten callers sharing one run", async (t) => {
  const { quota, state, runs } = await service(t, { stored: reading(START - 8 * HOUR) });
  await Promise.all(Array.from({ length: 10 }, () => quota.refresh({ looked: true })));
  assert.equal((await runs()).length, 1);
  assert.equal(state.quota.fiveHour.remainingPercent, 81);
  assert.equal(state.quota.updatedAt, new Date(START).toISOString());
  state.now += 9 * 60_000;
  await quota.refresh({ looked: true });
  assert.equal((await runs()).length, 1, "a recent reading is not read again");
  state.now += 60_000;
  await quota.refresh({ looked: true });
  assert.equal((await runs()).length, 2);
});

test("an idle account nobody looks at costs nothing; one with an agent is read every ten minutes", async (t) => {
  const { quota, state, runs } = await service(t, { stored: reading(START - 8 * HOUR) });
  await quota.refresh();
  assert.equal((await runs()).length, 0);
  state.running = true;
  await quota.refresh();
  assert.equal((await runs()).length, 1);
});

test("a window past its reset is read again, however recent the reading", async (t) => {
  const { quota, state, runs } = await service(t, { stored: reading(START - 60_000, START + 60_000) });
  await quota.refresh({ looked: true });
  assert.equal((await runs()).length, 0);
  state.now += 2 * 60_000;
  await quota.refresh({ looked: true });
  assert.equal((await runs()).length, 1);
});

test("after a failure the last figures stay, the next tries are spaced out, and the button goes at once", async (t) => {
  const stored = reading(START - 8 * HOUR);
  const { quota, state, runs, say } = await service(t, { script: { lines: [event(null)] }, stored });
  const look = async (minutes) => { state.now += minutes * 60_000; await quota.refresh({ looked: true }); return (await runs()).length; };
  assert.equal(await look(0), 1);
  assert.equal(state.quota, stored);
  assert.equal(quota.readFailed, true);
  assert.deepEqual([await look(0.5), await look(0.6), await look(1), await look(1.1)], [1, 2, 2, 3]);
  assert.equal(state.warnings.length, 1);
  await say({ lines: [event(WINDOWS)] });
  await quota.refresh({ forced: true });
  assert.equal(quota.readFailed, false);
  assert.equal(state.quota.fiveHour.remainingPercent, 81);
});

test("a timeout keeps the last figures", async (t) => {
  const stored = reading(START - 8 * HOUR);
  const { quota, state } = await service(t, { script: { hang: true }, stored, timeoutMs: 300 });
  await quota.refresh({ looked: true });
  assert.equal(state.quota, stored);
  assert.equal(quota.readFailed, true);
});

test("a refused token asks for a reconnection, and a new one is read at once", async (t) => {
  const { quota, state, runs, dir, say } = await service(t, { script: { lines: REFUSED, exit: 1 } });
  await quota.refresh({ looked: true });
  assert.equal(quota.tokenExpired, true);
  assert.equal(quota.readFailed, false);
  await saveToken(dir, `${TOKEN}y`, { now: START });
  await say({ lines: [event(WINDOWS)] });
  await quota.refresh({ looked: true });
  assert.equal(quota.tokenExpired, false);
  assert.equal(state.quota.sevenDay.remainingPercent, 63);
  assert.equal((await runs()).length, 2);
});

test("a refusal that was passing clears by itself, tried again ever less often, an hour apart at most", async (t) => {
  // A recent reading: the retry does not wait for it to age.
  const { quota, state, runs, say } = await service(t, { script: { lines: REFUSED, exit: 1 }, stored: reading(START) });
  const look = async (minutes) => { state.now += minutes * 60_000; await quota.refresh({ looked: true }); return (await runs()).length; };
  await quota.refresh({ forced: true });
  assert.deepEqual([await look(0.5), await look(0.6), await look(1), await look(1.1)], [1, 2, 2, 3]);
  for (const minutes of [5, 9, 17, 33, 61]) await look(minutes);
  assert.equal((await runs()).length, 8);
  assert.equal(await look(59), 8);
  assert.equal(await look(2), 9, "an hour apart at most");
  await say({ lines: [event(WINDOWS)] });
  assert.equal(await look(61), 10);
  assert.equal(quota.tokenExpired, false);
  assert.equal(state.quota.fiveHour.remainingPercent, 81);
});

test("a status line reading newer than the refusal clears it", async (t) => {
  const { quota, state, runs } = await service(t, { script: { lines: REFUSED, exit: 1 }, stored: reading(START - 8 * HOUR) });
  await quota.refresh({ looked: true });
  assert.equal(quota.tokenExpired, true);
  state.now += 60_000;
  state.quota = reading(state.now);
  assert.equal(quota.tokenExpired, false, "its agents work: nothing to reconnect");
  state.now += 2 * 60_000;
  await quota.refresh({ looked: true });
  assert.equal((await runs()).length, 1, "and the fresh figures are not read again");
});

test("a 403 that is not an authentication failure is a failed read", async (t) => {
  const stored = reading(START - 8 * HOUR);
  const { quota, state } = await service(t, { script: { lines: [{ type: "result", is_error: true, api_error_status: 403 }], exit: 1 }, stored });
  await quota.refresh({ looked: true });
  assert.deepEqual([quota.tokenExpired, quota.readFailed], [false, true]);
  assert.equal(state.quota, stored);
});

test("an account at its limit shows 0 % left, not a failed read", async (t) => {
  const spent = { five_hour: { utilization: 1, resetsAt: (START + HOUR) / 1000 }, seven_day: { utilization: 1, resetsAt: (START + 48 * HOUR) / 1000 } };
  const { quota, state } = await service(t, { script: { lines: [event(spent), { type: "result", is_error: true, api_error_status: 429 }], exit: 1 } });
  await quota.refresh({ looked: true });
  assert.deepEqual([state.quota.fiveHour.remainingPercent, state.quota.sevenDay.remainingPercent], [0, 0]);
  assert.deepEqual([quota.tokenExpired, quota.readFailed], [false, false]);
});

test("choosing an account reads an idle one at most hourly", async (t) => {
  const { quota, state, runs } = await service(t);
  const choose = async (minutes) => { state.now += minutes * 60_000; await quota.refresh({ choosing: true }); return (await runs()).length; };
  assert.deepEqual([await choose(0), await choose(50), await choose(10)], [1, 1, 2]);
});
