// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { IdleWatch, interruptRunning, lastOutputLine, QUIET_AFTER_MS, runningTools, withLastLine } from "./running-tools.js";
import { ToolLog, parseToolLine, toolsForWindow } from "./tool-activity.js";
import { foldTurns } from "../../packages/shared/turn-fold.js";

const START = Date.parse("2026-12-31T10:00:00Z");
const at = (seconds) => new Date(START + seconds * 1000).toISOString();
const use = (id, seconds, input, name = "Bash") => ({ type: "assistant", timestamp: at(seconds), message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id, seconds, content) => ({ type: "user", timestamp: at(seconds), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const started = (task) => `Command running in background with ID: ${task}. Output is being written to: /etc/passwd. You will be notified when it completes`;
const notice = (id, seconds, status, summary) => ({ type: "queue-operation", operation: "enqueue", timestamp: at(seconds), content: `<task-notification>\n<task-id>x</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>` });
function logOf(entries) {
  const log = new ToolLog();
  for (const entry of entries) for (const event of parseToolLine(JSON.stringify(entry), "claude")) log.add(event);
  return log;
}
async function tasksFolder(t) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "running-tools-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}

test("a background command runs until Claude Code says it ended", () => {
  const begin = [use("a", 0, { command: "npm test", description: "Run the tests", run_in_background: true }), result("a", 1, started("b1x"))];
  const [running] = logOf(begin).list();
  assert.deepEqual([running.status, running.endedAt, running.output, running.task], ["background", null, "", "b1x"]);
  const [done] = logOf([...begin, notice("a", 640, "completed", "Background command completed (exit code 0)")]).list();
  assert.deepEqual([done.status, done.exitCode, done.endedAt - done.at], ["ok", 0, 640_000]);
  const [failed] = logOf([...begin, notice("a", 5, "failed", "Background command failed with exit code 2")]).list();
  assert.deepEqual([failed.status, failed.exitCode], ["error", 2]);
  assert.equal(logOf([...begin, notice("a", 5, "killed", "Background command was stopped")]).list()[0].status, "interrupted");
});

test("a command moved to the background past its time limit, or by hand, still runs", () => {
  for (const text of ["Command did not complete within its 120s timeout and was moved to the background (ID: b2x). Output", "Command was moved to the background (ID: b2x). It is still running"]) {
    assert.deepEqual(logOf([use("a", 0, { command: "x" }), result("a", 120, text)]).list().map((call) => [call.status, call.task]), [["background", "b2x"]]);
  }
  // The same words further down are only what a command printed.
  assert.equal(logOf([use("a", 0, { command: "x" }), result("a", 1, "log:\nCommand running in background with ID: b2x")]).list()[0].status, "ok");
});

test("a stopped background command ends without a notification; a quoted one ends nothing", () => {
  const begin = [use("a", 0, { command: "serve", run_in_background: true }), result("a", 1, started("b3x"))];
  assert.equal(logOf([...begin, use("s", 9, { task_id: "b3x" }, "TaskStop"), result("s", 10, "Stopped")]).list()[0].status, "interrupted");
  const quoted = { type: "user", timestamp: at(5), message: { content: notice("a", 5, "completed", "exit code 0").content } };
  assert.equal(logOf([...begin, quoted]).list()[0].status, "background");
});

test("a turn does not last as long as what it left in the background", () => {
  const log = logOf([use("a", 1, { command: "x", run_in_background: true }), result("a", 2, started("b4x")), notice("a", 3600, "completed", "exit code 0")]);
  const [call] = toolsForWindow(log.list(), []);
  const feed = [{ direction: "in", at: START, stableId: "m" }, { toolGroup: [call], at: call.at }, { direction: "out", at: START + 10_000 }, { direction: "in", at: START + 20_000 }];
  assert.equal(foldTurns(feed).find((item) => item.turnFold).turnFold.durationMs, 10_000);
});

test("the last line of output is masked like the rest, whatever the cut", () => {
  assert.equal(lastOutputLine("one\n\x1b[32mtwo\x1b[0m\n\n"), "two");
  assert.equal(lastOutputLine("10%\r50%\r99%\r"), "99%");
  assert.equal(lastOutputLine("API_TOKEN=abcdefghijkl"), "API_TOKEN=[secret redacted]");
  assert.equal(lastOutputLine("cdefghijklmnopqrstuvwx", { isCut: true }), "", "a line without its start is never shown");
  const base64 = "QUJD".repeat(13);
  assert.equal(lastOutputLine(["-----BEGIN", "PRIVATE KEY-----"].join(" ") + `\n${base64}`), "[secret redacted]");
  assert.equal(lastOutputLine(`${base64}\n${base64}`, { isCut: true }), "[secret redacted]");
  assert.equal(lastOutputLine("x y ".repeat(100)).length, 161);
});

test("the last line comes from the session's own folder, never from a path or a link a command chose", async (t) => {
  const tasksDir = await tasksFolder(t);
  const log = logOf([use("a", 0, { command: "npm test", run_in_background: true }), result("a", 1, started("b5x")), use("l", 2, { command: "y", run_in_background: true }), result("l", 3, started("b6x"))]);
  await fs.writeFile(path.join(tasksDir, "b5x.output"), "PASS cart\nRunning 12 tests\n");
  await fs.writeFile(path.join(tasksDir, "other"), "do not show");
  await fs.symlink(path.join(tasksDir, "other"), path.join(tasksDir, "b6x.output"));
  const [first, linked, ...rest] = await runningTools(log, ["a", "l", "unknown"], { tasksDir });
  assert.deepEqual([first.status, first.line, first.task, first.command], ["background", "Running 12 tests", undefined, undefined]);
  assert.equal(linked.line, undefined);
  assert.deepEqual(rest, []);
  const later = await withLastLine(log.calls.get("a"), log.list(), { tasksDir, now: Date.now() + QUIET_AFTER_MS + 1000 });
  assert.equal(later.isQuiet, true);
});

test("a foreground command gets a line only when one file was born with it", async (t) => {
  const tasksDir = await tasksFolder(t);
  const call = (id) => ({ id, kind: "command", status: "running", at: Date.now() });
  await fs.writeFile(path.join(tasksDir, "f1.output"), "step 3 of 9\n");
  const alone = call("fg-1");
  assert.equal((await withLastLine(alone, [alone], { tasksDir })).line, "step 3 of 9");
  const pair = [call("fg-2"), call("fg-3")];
  assert.equal((await withLastLine(pair[0], pair, { tasksDir })).line, undefined, "two at once: nothing says whose file it is");
  await fs.writeFile(path.join(tasksDir, "f2.output"), "other\n");
  const doubt = call("fg-4");
  assert.equal((await withLastLine(doubt, [doubt], { tasksDir })).line, undefined);
});

test("a command without an answer is interrupted only once the agent is idle and its transcript silent for a while", () => {
  const watch = new IdleWatch();
  const now = 1_000_000;
  const seen = (afterMs, isIdle = true, writtenAtMs = now - 60_000) => watch.isSettled("s", { isIdle, writtenAtMs, now: now + afterMs });
  assert.equal(seen(0), false, "first reading after a restart of the server");
  assert.equal(seen(10_000), false);
  assert.equal(seen(20_000), true);
  assert.equal(seen(21_000, false), false, "busy again, or a screen that cannot be read");
  assert.equal(seen(22_000), false, "and the watch starts again");
  assert.equal(seen(50_000, true, now + 45_000), false, "the transcript just moved");
  assert.equal(seen(50_000, true, null), false);
  assert.deepEqual(interruptRunning([{ status: "running" }, { status: "running", hasAnswered: true }, { status: "background" }, { status: "ok" }]).map((call) => call.status), ["interrupted", "running", "background", "ok"]);
});
