// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { currentGoal, handoverGoalLine, metadataWithGoal, parseGoalCommand, readCodexGoal, resumeWithGoal } from "./agent-goal.js";

test("parses /goal commands", () => {
  assert.deepEqual(parseGoalCommand("/goal ship the release"), { objective: "ship the release" });
  assert.deepEqual(parseGoalCommand("  /goal clear "), { clear: true });
  assert.equal(parseGoalCommand("/goal"), null);
  assert.equal(parseGoalCommand("/goal pause"), null);
  assert.equal(parseGoalCommand("/goals list"), null);
  assert.equal(parseGoalCommand("set a /goal please"), null);
});

test("keeps the goal on the agent metadata", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  const set = metadataWithGoal({ assistant: "antigravity" }, "/goal fix the badge", now);
  assert.deepEqual(set.goal, { objective: "fix the badge", at: now.toISOString() });
  assert.equal(metadataWithGoal(set, "/goal fix the badge", now), null);
  assert.equal(metadataWithGoal(set, "hello", now), null);
  assert.equal(metadataWithGoal(set, "/goal clear", now).goal, null);
  assert.equal(metadataWithGoal({}, "/goal clear", now), null);
});

test("resumes with the engine's /goal or carries the objective in the message", () => {
  const goal = { objective: "finish the migration" };
  assert.deepEqual(resumeWithGoal("antigravity", "Resume.", goal), ["/goal finish the migration"]);
  const [codex] = resumeWithGoal("codex", "Resume.", goal);
  assert.match(codex, /^Resume\.\n\nActive goal .*: finish the migration/);
  assert.deepEqual(resumeWithGoal("codex", "Resume.", null), ["Resume."]);
  assert.equal(handoverGoalLine(null), "");
  assert.match(handoverGoalLine(goal), /finish the migration/);
});

test("reads a live Codex thread goal, ignoring finished or paused ones", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-goal-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const database = new DatabaseSync(path.join(home, "goals_1.sqlite"));
  database.exec("CREATE TABLE thread_goals (thread_id TEXT PRIMARY KEY, goal_id TEXT, objective TEXT, status TEXT, created_at_ms INTEGER, updated_at_ms INTEGER)");
  const insert = database.prepare("INSERT INTO thread_goals VALUES (?, 'g', ?, ?, 0, 1764842400000)");
  insert.run("limited", "keep going", "usage_limited");
  insert.run("paused", "on hold", "paused");
  insert.run("done", "finished", "complete");
  database.close();
  assert.equal((await readCodexGoal(home, "limited")).objective, "keep going");
  assert.equal(await readCodexGoal(home, "paused"), null);
  assert.equal(await readCodexGoal(home, "done"), null);
  assert.equal(await readCodexGoal(home, "missing"), null);
  assert.equal(await readCodexGoal(path.join(home, "nowhere"), "limited"), null);
  assert.equal((await currentGoal({ assistant: "codex", threadId: "limited" }, { codexHome: home })).objective, "keep going");
  assert.equal((await currentGoal({ assistant: "codex", threadId: "limited", goal: { objective: "noyau" } }, { codexHome: home })).objective, "noyau");
  assert.equal(await currentGoal({ assistant: "claude" }), null);
});
