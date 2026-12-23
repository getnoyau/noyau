// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UsageService, parseClaudeLimitResets, parseClaudeUsage, parseFreshClaudeUsage, parseAntigravityDb, parseAntigravityTranscript, refreshExpiredQuota } from "./usage.js";

const line = (usage) => JSON.stringify({ type: "assistant", message: { model: "claude-opus-5", usage } });

test("a transcript restarted from zero gives a full context", () => {
  const fresh = parseFreshClaudeUsage('{"type":"user","message":{"content":"salut"}}');
  assert.equal(fresh.contextPercent, 100);
  assert.equal(fresh.usedTokens, 0);
});

test("an already loaded transcript does not pass for new", () => {
  const text = line({ input_tokens: 120_000, output_tokens: 400 });
  assert.equal(parseFreshClaudeUsage(text), null);
  assert.equal(parseClaudeUsage(text).contextPercent, 40);
  assert.ok(parseClaudeUsage(text).model, "the running model is reported");
});

test("Antigravity DB parsing extracts tokens and computes the context", () => {
  // Simulates a SQLite fragment with a varint tag 0x28 (field 5) and a token count of 200_000
  // 200_000 en varint: 200000 = 0x30D40 -> 0xC0, 0x9A, 0x0C
  const buf = Buffer.concat([
    Buffer.from([0x28, 0xc0, 0x9a, 0x0c]),
    Buffer.from("bot-bdc96bbc-c3c0-4f8a-bf68-93eeac6c46cf"),
  ]);
  const parsed = parseAntigravityDb(buf, 1_000_000, { windows: [{ remainingPercent: 45, resetsAt: "2026-09-14T18:00:00.000Z" }] });
  assert.equal(parsed.usedTokens, 200_000);
  assert.equal(parsed.remainingTokens, 800_000);
  assert.equal(parsed.contextPercent, 80);
  assert.equal(parsed.rateRemainingPercent, 45);
  assert.equal(parsed.estimated, false);
});

test("Antigravity transcript fallback estimates tokens", () => {
  const text = "a".repeat(3800);
  const parsed = parseAntigravityTranscript(text, 1_000_000);
  assert.equal(parsed.usedTokens, 1000);
  assert.equal(parsed.remainingTokens, 999_000);
  assert.equal(parsed.contextPercent, 100);
  assert.equal(parsed.estimated, true);
});

test("parseClaudeLimitResets keeps only grants that can still be used", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const grant = { id: "g1", label: "New model launch", resets_total: 1, resets_left: 1, ends_at: "2027-03-09T00:00:00Z", clears: ["five_hour", "seven_day"], paused: false, usable_now: true };
  const body = { cedar_ember: { eligible: true, grants: [
    grant,
    { ...grant, id: "used", resets_left: 0 },
    { ...grant, id: "paused", paused: true },
    { ...grant, id: "expired", ends_at: "2026-12-01T00:00:00Z" },
    { ...grant, id: "later", resets_left: 2, resets_total: 3, usable_now: false, ends_at: null },
  ] } };
  assert.deepEqual(parseClaudeLimitResets(body, now), {
    left: 3,
    grants: [
      { id: "g1", label: "New model launch", left: 1, total: 1, usableNow: true, endsAt: "2027-03-09T00:00:00.000Z", clears: ["five_hour", "seven_day"] },
      { id: "later", label: "New model launch", left: 2, total: 3, usableNow: false, endsAt: null, clears: ["five_hour", "seven_day"] },
    ],
  });
  assert.deepEqual(parseClaudeLimitResets({ cedar_ember: { eligible: false, grants: [] } }, now), { left: 0, grants: [] });
  assert.equal(parseClaudeLimitResets({ five_hour: {} }, now), null);
});

test("a window paused by a used-up limit stops being paused once that limit renewed", () => {
  const quota = { windows: [{ label: "7 j", windowMinutes: 10_080, remainingPercent: 0, resetsAt: "2026-12-12T23:18:04.000Z" }], unavailableWindows: [{ label: "5 h", windowMinutes: 300, disabled: true }] };
  const renewsAt = Date.parse(quota.windows[0].resetsAt);
  assert.equal(refreshExpiredQuota(quota, renewsAt - 1).unavailableWindows.length, 1);
  const renewed = refreshExpiredQuota(quota, renewsAt);
  assert.deepEqual(renewed.unavailableWindows, []);
  assert.equal(renewed.windows[0].remainingPercent, 100);
});

test("an unchanged transcript is measured once, a longer one or another window again", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-usage-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const transcriptPath = path.join(directory, "agent.jsonl");
  await fs.writeFile(transcriptPath, `${line({ input_tokens: 1000 })}\n`);
  const service = new UsageService({ claudeRoot: directory });
  let reads = 0;
  const readTail = service.readClaudeUsageTail.bind(service);
  service.readClaudeUsageTail = (...args) => { reads += 1; return readTail(...args); };
  const used = async (extra = {}) => (await service.get({ assistant: "claude", transcriptPath, ...extra })).usedTokens;

  assert.equal(await used(), 1000);
  assert.equal(await used(), 1000);
  assert.equal(reads, 1);
  await fs.appendFile(transcriptPath, `${line({ input_tokens: 2000 })}\n`);
  assert.equal(await used(), 2000);
  assert.equal(reads, 2);
  assert.equal((await service.get({ assistant: "claude", transcriptPath, claudeContextWindow: 4000 })).contextPercent, 50);
  assert.equal(reads, 3);
});

test("the Codex quota read from transcripts is the most recent reading, not the last file touched", async (t) => {
  const codexRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-codex-readings-"));
  t.after(() => fs.rm(codexRoot, { recursive: true, force: true }));
  const resetsAt = Math.floor(Date.now() / 1000) + 86_400;
  const write = async (name, agoMs, usedPercent, touchedAgoMs) => {
    const file = path.join(codexRoot, name);
    await fs.writeFile(file, JSON.stringify({ timestamp: new Date(Date.now() - agoMs).toISOString(), type: "event_msg", payload: { type: "token_count", info: {}, rate_limits: { primary: { used_percent: usedPercent, window_minutes: 10_080, resets_at: resetsAt } } } }));
    const touched = new Date(Date.now() - touchedAgoMs);
    await fs.utimes(file, touched, touched);
  };
  await write("older.jsonl", 3_600_000, 43, 0);
  await write("newer.jsonl", 60_000, 62, 60_000);
  const [week] = await new UsageService({ codexRoot }).latestCodexRateWindows();
  assert.equal(week.remainingPercent, 38);
});
