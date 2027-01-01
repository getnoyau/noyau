// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { lateWork, missingInstall, nextAlerts, stillReady } from "./integrator-watch.mjs";

const MINUTE = 60_000;
const NOW = Date.parse("2027-01-01T18:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * MINUTE).toISOString();
const facts = { ready: [], isMachineIdle: true, idleSinceMs: NOW - 60 * MINUTE, missing: "nothing", mainVersion: "0.10.0", mainAtMs: NOW - 15 * MINUTE, liveStartedAtMs: NOW - 120 * MINUTE, now: NOW };
const minutes = (change) => lateWork({ ...facts, ...change }).late.map((item) => item.minutes);

test("in service: the folder on main, and nothing the server loads changed since it started", () => {
  const missing = (sinceFolder, sinceStart = sinceFolder) => missingInstall({ changedSinceFolder: sinceFolder, changedSinceStart: sinceStart });
  const screen = ["apps/web/src/shell/calm-sidebar.css", "docs/merge-queue.md"];
  assert.equal(missing([], screen), "nothing", "an interface installed without a restart, as 0.405.0 was");
  assert.equal(missing(screen), "folder");
  assert.equal(missing(["apps/site/changelog.mjs", "AGENTS.md", "apps/web/src/locales/fr.json", ".claude/skills/verify/SKILL.md", "apps/server/tmux.test.js"]), "nothing", "texts and tests alone");
  assert.equal(missing([], ["apps/server/tmux.js"]), "restart", "the folder has it, the process does not");
  assert.equal(missing([], ["package-lock.json"]), "restart", "other dependencies");
  assert.equal(missing([], ["packages/shared/approval-card.js"]), "restart");
  assert.equal(missing(null, []), null);
  assert.equal(missing([], null), null);
});

test("a ready branch is late only while the machine is free", () => {
  const ready = [{ branch: "fix/a", at: ago(30) }, { branch: "fix/b", at: ago(3) }];
  assert.deepEqual(minutes({ ready }), [30]);
  assert.deepEqual(minutes({ ready, idleSinceMs: NOW - 4 * MINUTE }), [4], "a gate just ended");
  assert.deepEqual(minutes({ ready, isMachineIdle: false }), []);
  assert.deepEqual(minutes({ ready, isMachineIdle: null }), [], "unknown is not late");
});

test("an installation is late once it is allowed: one restart an hour, 15 minutes after a vault session was announced", () => {
  assert.deepEqual(minutes({}), []);
  assert.deepEqual(minutes({ missing: "restart" }), [15]);
  assert.deepEqual(minutes({ missing: "restart", liveStartedAtMs: NOW - 50 * MINUTE }), [-10]);
  assert.deepEqual(minutes({ missing: "folder", liveStartedAtMs: NOW - 50 * MINUTE }), [15], "no restart, no hour to wait");
  assert.deepEqual(minutes({ missing: "folder", heldAtMs: NOW - 5 * MINUTE }), [-10]);
  assert.deepEqual(minutes({ missing: "folder", heldAtMs: NOW - 27 * MINUTE }), [12]);
  for (const failed of [{ missing: null }, { missing: "restart", liveStartedAtMs: null }, { missing: "folder", mainVersion: null }, { missing: "folder", mainAtMs: 0 }]) assert.deepEqual(minutes(failed), []);
});

test("the coordinator at 10 minutes, the founder at 20, each once, and the question closes when it is over", () => {
  let told = {};
  const heard = [];
  const over = [];
  for (let minute = 0; minute <= 60; minute += 1) {
    const isUnread = minute % 7 === 0;
    const late = minute < 50 && !isUnread ? [{ key: "install:0.10.0", minutes: minute, text: "" }] : [];
    const step = nextAlerts({ late, unknown: isUnread ? ["install:"] : [] }, told);
    heard.push(...step.alerts.map((alert) => [alert.who, minute]));
    over.push(...step.over.map((key) => [key, minute]));
    ({ told } = step);
  }
  assert.deepEqual(heard, [["coordinator", 10], ["founder", 20]], "a failed reading in between repeats nothing");
  assert.deepEqual(over, [["install:0.10.0", 50]]);
});

test("a branch handed over stops waiting once landed, ejected or changed", () => {
  const entry = { branch: "fix/a", sha: "aaa", at: ago(30) };
  assert.equal(stillReady([entry], [{ branch: "fix/a", status: "merged", at: ago(60) }], { "fix/a": "aaa" }).length, 1, "an older landing of the same name");
  assert.equal(stillReady([entry], [{ branch: "fix/a", status: "ejected", at: ago(5) }], { "fix/a": "aaa" }).length, 0);
  assert.equal(stillReady([entry], [], { "fix/a": "bbb" }).length, 0);
  assert.equal(stillReady([entry], [], null).length, 1, "origin did not answer");
});
