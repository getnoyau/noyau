// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readQuarantine, quarantinePattern, quarantineProjects } from "../e2e/quarantine.mjs";

const entry = { id: "e2e/agent-toasts.spec.mjs:88", title: "toasts stack (and snooze)", date: "2026-12-17", owner: "integrator", reason: "fixed wait", issue: "todo *B859" };

function withFile(t, data) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-quarantine-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "quarantine.json");
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

test("the versioned quarantine file is valid and every entry names an owner and an issue", () => {
  const { tests } = readQuarantine();
  for (const { id } of tests) assert.ok(fs.existsSync(id.replace(/:\d+$/, "")), `${id} points at an existing spec`);
});

test("entries without owner, issue, a file:line id or an ISO date are refused", (t) => {
  assert.throws(() => readQuarantine(withFile(t, { tests: [{ ...entry, owner: "" }] })), /lacks owner/);
  assert.throws(() => readQuarantine(withFile(t, { tests: [{ ...entry, issue: undefined }] })), /lacks issue/);
  assert.throws(() => readQuarantine(withFile(t, { tests: [{ ...entry, id: "agent-toasts.spec.mjs" }] })), /is not e2e/);
  assert.throws(() => readQuarantine(withFile(t, { tests: [{ ...entry, date: "17/12/2026" }] })), /YYYY-MM-DD/);
  assert.throws(() => readQuarantine(withFile(t, { retries: -1, tests: [] })), /retries/);
  assert.deepEqual(readQuarantine(withFile(t, { tests: [entry] })), { retries: 2, tests: [entry] });
});

test("the pattern matches the quarantined test in its own file only, title taken literally", () => {
  const pattern = quarantinePattern([entry]);
  assert.match("quarantine agent-toasts.spec.mjs toasts stack (and snooze)", pattern);
  assert.match("main agent-toasts.spec.mjs group toasts stack (and snooze) @slow", pattern);
  assert.doesNotMatch("main other.spec.mjs toasts stack (and snooze)", pattern);
  assert.doesNotMatch("main agent-toasts.spec.mjs toasts stack (and snooze) twice", pattern);
  assert.equal(quarantinePattern([]), null);
});

test("projects: quarantined tests retried apart, none without entries or with --browser", () => {
  const [main, quarantine] = quarantineProjects({ retries: 3, tests: [entry] }, { browserName: "webkit" });
  assert.deepEqual([main.name, main.use, main.retries, quarantine.name, quarantine.retries, quarantine.use], ["main", { browserName: "webkit" }, undefined, "quarantine", 3, { browserName: "webkit" }]);
  assert.equal(String(main.grepInvert), String(quarantine.grep));
  assert.equal(quarantineProjects({ retries: 2, tests: [] }), undefined);
  assert.equal(quarantineProjects({ retries: 2, tests: [entry] }, { browserFlag: true }), undefined);
});
