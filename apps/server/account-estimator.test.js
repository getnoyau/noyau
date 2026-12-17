// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AccountEstimator } from "./account-estimator.js";
import { AutonomyEstimator } from "./autonomy-estimate.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const DAY_MS = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const WORK = "claude-aaaaaaaaaaaaaaaaaaaaaaaa";
const claudeLine = (id, tokens) => `${JSON.stringify({ type: "assistant", timestamp: iso(NOW - DAY_MS), message: { id, model: "claude-sonnet-5-5", usage: { input_tokens: tokens, output_tokens: 0 } } })}\n`;
const codexLine = (tokens) => `${JSON.stringify({ timestamp: iso(NOW - DAY_MS), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: tokens }, last_token_usage: { input_tokens: tokens } } } })}\n`;

// The primary login died ten days ago; the agents run on the "work" account, read a minute ago.
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-accounts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const roots = { primary: path.join(root, "primary"), work: path.join(root, WORK, "projects"), codex: path.join(root, "codex") };
  for (const dir of Object.values(roots)) await fs.mkdir(dir, { recursive: true });
  const files = { own: path.join(roots.work, "own.jsonl"), other: path.join(roots.work, "other.jsonl"), old: path.join(roots.primary, "old.jsonl") };
  await fs.writeFile(files.own, claudeLine("own", 1000));
  await fs.writeFile(files.other, claudeLine("other", 19_000));
  await fs.writeFile(files.old, claudeLine("old", 500));
  await fs.writeFile(path.join(roots.codex, "rollout-t1.jsonl"), codexLine(3000));
  const isWork = (file) => file.includes(`/${WORK}/`);
  const machine = new AutonomyEstimator({
    claudeRoot: roots.primary, codexRoot: roots.codex, now: () => NOW, ownsTranscript: (file) => !isWork(file),
    quota: (provider) => (provider === "claude"
      ? { sevenDay: { remainingPercent: 94, resetsAt: iso(NOW - 4 * DAY_MS) }, updatedAt: iso(NOW - 10 * DAY_MS) }
      : { windows: [{ remainingPercent: 50, windowMinutes: 10080, resetsAt: iso(NOW + DAY_MS) }], updatedAt: iso(NOW) }),
  });
  const account = new AccountEstimator({
    machine, claudeRoot: roots.work, now: () => NOW, ownsTranscript: isWork,
    quota: (provider) => (provider === "claude" ? { sevenDay: { remainingPercent: 60, resetsAt: iso(NOW + 3 * DAY_MS) }, updatedAt: iso(NOW - 60_000) } : null),
  });
  const agent = { enabledAt: iso(NOW - 2 * DAY_MS), sources: { claude: [files.old, files.own], codex: ["t1"] } };
  return { machine, account, agent };
}

test("an agent is measured on the account it runs on, not on the machine's primary login", async (t) => {
  const { machine, account, agent } = await fixture(t);
  await account.refresh({ agents: [agent] });
  assert.equal(machine.measure(agent, "claude").reason, "no-quota");
  const measure = account.measure(agent, "claude");
  assert.equal(measure.status, "ok");
  // 20,000 tokens for 40.5 % of the week, 1,000 of them by this agent: the primary login's transcript stays out of it.
  assert.equal(measure.percent, Math.ceil((1000 / (20_000 / 40.5)) * 10) / 10);
  assert.equal(measure.tokens, 1000);
});

test("a manager's cap counts its reviews of the week, not the founder's own work with that agent", async (t) => {
  const { account, agent } = await fixture(t);
  await account.refresh({ agents: [agent] });
  const review = (finishedAt, freshTokens, provider = "claude") => ({ provider, finishedAt: iso(finishedAt), tokens: freshTokens, freshTokens, messages: 1 });
  const manager = { ...agent, mission: { kind: "review", text: "Look after it", cycles: [] } };
  assert.equal(account.measure(manager, "claude").percent, 0);
  manager.mission.cycles = [review(NOW - 6 * DAY_MS, 5000), review(NOW - DAY_MS, 200), review(NOW - DAY_MS, 300, "codex")];
  assert.equal(account.measure(manager, "claude").tokens, 200);
  const mission = { ...manager, mission: { ...manager.mission, kind: undefined } };
  assert.equal(account.measure(mission, "claude").tokens, 1000);
});

test("Codex is read once, by the machine's estimator, and measured the same from any account", async (t) => {
  const { machine, account, agent } = await fixture(t);
  await account.refresh({ agents: [agent] });
  assert.equal(account.measure(agent, "codex").status, "ok");
  assert.deepEqual(account.measure(agent, "codex"), machine.measure(agent, "codex"));
  assert.equal([...account.files.values()].some((file) => file.provider === "codex"), false);
  assert.equal(account.agentUsage(agent, 0).fresh, 4000);
  const before = account.snapshot(agent);
  assert.equal(before.claude.fresh, 1000);
  assert.equal(before.codex.fresh, 3000);
});
