// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StorageMaintenance, defaultSettings } from "./storage-maintenance.js";
import { transcriptEntries, clearConversationCache } from "./agent-conversation.js";
import { NativeSessions, importLaunch } from "./native-sessions.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-30T12:00:00Z");
const ids = { active: "11111111-1111-4111-8111-111111111111", archived: "22222222-2222-4222-8222-222222222222", orphan: "33333333-3333-4333-8333-333333333333", other: "44444444-4444-4444-8444-444444444444" };
const line = (text) => `${JSON.stringify({ type: "user", message: { role: "user", content: text }, timestamp: "2026-10-01T10:00:00Z" })}\n`;

async function write(file, content, ageDays) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  const time = new Date(NOW - ageDays * DAY);
  await fs.utimes(file, time, time);
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-storage-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, "home"), data = path.join(root, "data"), tmp = path.join(root, "tmp");
  const projects = path.join(home, ".claude", "projects", "-work");
  const files = {
    active: path.join(projects, `${ids.active}.jsonl`),
    activeSub: path.join(projects, ids.active, "subagents", "agent-a1.jsonl"),
    archived: path.join(projects, `${ids.archived}.jsonl`),
    orphan: path.join(projects, `${ids.orphan}.jsonl`),
    recentOrphan: path.join(projects, `${ids.other}.jsonl`),
  };
  const big = Array.from({ length: 400 }, (_, index) => line(`message ${index} ${"lorem ipsum ".repeat(20)}`)).join("");
  await write(files.active, big, 60);
  await write(files.activeSub, big, 60);
  await write(files.archived, big, 45);
  await write(files.orphan, big, 40);
  await write(files.recentOrphan, big, 3);
  const logs = path.join(home, ".gemini", "antigravity-cli", "log");
  await write(path.join(logs, "old.log"), "x".repeat(100), 40);
  await write(path.join(logs, "newest.log"), "x".repeat(100), 30);
  const scratch = path.join(tmp, "claude-1000", "-work");
  await write(path.join(scratch, "stale-session", "a.txt"), "x".repeat(500), 20);
  await write(path.join(scratch, "live-session", "old.txt"), "x".repeat(500), 20);
  await write(path.join(scratch, "live-session", "fresh.txt"), "x", 0);
  // Folder mtimes count too (a new entry is activity): age them like their content.
  const aged = new Date(NOW - 20 * DAY);
  for (const dir of ["stale-session", "live-session"]) await fs.utimes(path.join(scratch, dir), aged, aged);
  await write(path.join(data, "e2e-results", "shot.png"), "x".repeat(50), 30);
  await write(path.join(data, "captures", "today.png"), "x".repeat(50), 0);
  await write(path.join(data, "mobile-builds", "noyau-0.1.0-android-debug.apk"), "x".repeat(70), 90);
  await write(path.join(data, "mobile-builds", "noyau-0.2.0-android-debug.apk"), "x".repeat(70), 60);
  await write(path.join(data, "mobile-builds", "noyau-0.3.0-android-debug.apk"), "x".repeat(70), 1);
  await write(path.join(data, "mobile-releases.json"), JSON.stringify({ android: { filename: "noyau-0.1.0-android-debug.apk" } }), 1);
  await write(path.join(data, "uploads", "old.png"), "x".repeat(80), 400);
  await write(path.join(data, "uploads", "profiles", "bob", "bob.png"), "x".repeat(80), 400);
  const archives = [{ id: "arch", profileId: "alice", assistant: "claude", agentSessionId: ids.archived, transcriptPath: files.archived }];
  const service = new StorageMaintenance({
    dataDir: data, home, tmpDir: tmp, uid: 1000, now: () => NOW,
    activeEntries: () => ({ a: { agentSessionId: ids.active, transcriptPath: files.active } }),
    archives: async () => archives, profiles: () => [{ id: "alice" }, { id: "bob" }], primaryProfileId: "alice",
  });
  return { root, home, data, tmp, files, service, scratch };
}

const byKey = (plan) => Object.fromEntries(plan.categories.map((item) => [item.key, item]));
const exists = (file) => fs.stat(file).then(() => true, () => false);

test("storage plan: active agents' transcripts are never due, archived and orphan ones are", async (t) => {
  const { service } = await fixture(t);
  const plan = byKey(await service.plan({ profileId: "alice", admin: true, samples: true }));
  assert.equal(plan.archivedTranscripts.dueCount, 1);
  assert.equal(plan.orphanTranscripts.dueCount, 1, "only the orphan idle for 40 days, not the 3-day one nor the active session or its subagent");
  assert.equal(plan.orphanTranscripts.files, 2);
  assert.ok(plan.orphanTranscripts.samples[0].path.startsWith("~/.claude/projects/"));
  assert.equal(plan.engineLogs.dueCount, 1, "the newest log stays even when old");
  assert.equal(plan.engineScratch.dueCount, 1, "a session folder with a fresh file is still live");
  assert.equal(plan.testLeftovers.dueCount, 1);
  assert.equal(plan.mobileBuilds.dueCount, 1, "newest kept, published build kept");
  assert.equal(plan.uploads.enabled, false);
});

test("storage plan for a member: own profile categories only, file names without paths", async (t) => {
  const { service } = await fixture(t);
  const plan = await service.plan({ profileId: "bob", admin: false, samples: true });
  assert.deepEqual(plan.categories.map((item) => item.key).sort(), ["archivedTranscripts", "uploads"]);
  assert.equal(byKey(plan).archivedTranscripts.dueCount, 0, "alice's archive is not bob's");
  assert.equal(byKey(plan).uploads.files, 1);
});

test("storage run compresses reversibly: the app still reads the transcript, restore inflates it", async (t) => {
  const { service, files } = await fixture(t);
  const before = await fs.readFile(files.archived);
  const run = await service.run({ admin: true, profileIds: ["alice", "bob"] });
  const done = Object.fromEntries(run.categories.filter((item) => item.done).map((item) => [item.key, item]));
  const afterBytes = (await fs.stat(`${files.archived}.gz`)).size;
  assert.equal(done.archivedTranscripts.freed, before.length - afterBytes);
  t.diagnostic(`Isolated archive: ${before.length} bytes before, ${afterBytes} bytes after`);
  assert.ok(done.archivedTranscripts.freed > 0);
  assert.equal(await exists(files.archived), false);
  assert.equal(await exists(`${files.archived}.gz`), true);
  assert.equal(await exists(files.active), true, "active transcript untouched");
  assert.equal(await exists(files.activeSub), true, "active subagent transcript untouched");
  assert.equal(await exists(files.recentOrphan), true);
  clearConversationCache();
  const entries = await transcriptEntries(files.archived, "claude", { transcriptEntries: async () => [] });
  assert.equal(entries.length, 400);
  assert.match(entries.at(-1).text, /message 399/);
  assert.equal(await service.inflate({ agentSessionId: ids.archived, transcriptPath: files.archived }), 1);
  assert.deepEqual(await fs.readFile(files.archived), before);
  assert.equal(await exists(`${files.archived}.gz`), false);
  const after = byKey(await service.plan({ profileId: "alice", admin: true }));
  assert.equal(after.uploads.files, 1, "uploads stay: off by default");
});

test("storage run deletes only due reproducible data", async (t) => {
  const { service, data, home, scratch } = await fixture(t);
  await service.run({ admin: true, profileIds: ["alice"] });
  assert.equal(await exists(path.join(scratch, "stale-session")), false);
  assert.equal(await exists(path.join(scratch, "live-session", "old.txt")), true);
  assert.equal(await exists(path.join(home, ".gemini", "antigravity-cli", "log", "newest.log")), true);
  assert.equal(await exists(path.join(home, ".gemini", "antigravity-cli", "log", "old.log")), false);
  assert.equal(await exists(path.join(data, "captures", "today.png")), true);
  assert.equal(await exists(path.join(data, "e2e-results", "shot.png")), false);
  assert.deepEqual((await fs.readdir(path.join(data, "mobile-builds"))).sort(), ["noyau-0.1.0-android-debug.apk", "noyau-0.3.0-android-debug.apk"]);
  assert.equal(await exists(path.join(data, "uploads", "old.png")), true);
});

test("storage member run never touches machine categories", async (t) => {
  const { service, data } = await fixture(t);
  const run = await service.run({ admin: false, profileIds: ["bob"], profileId: "bob" });
  assert.ok(run.categories.every((item) => ["archivedTranscripts", "uploads"].includes(item.key)));
  assert.equal(await exists(path.join(data, "e2e-results", "shot.png")), true);
});

test("storage settings: opt-in uploads cleanup per profile, clamped durations", async (t) => {
  const { service, data } = await fixture(t);
  await service.update({ key: "uploads", enabled: true, days: 5, profileId: "bob" });
  assert.equal(service.profileSettings("bob").uploads.days, 30, "clamped to the minimum");
  assert.equal(service.profileSettings("alice").uploads.enabled, false);
  await service.run({ admin: false, profileIds: ["bob"], profileId: "bob" });
  assert.equal(await exists(path.join(data, "uploads", "profiles", "bob", "bob.png")), false);
  assert.equal(await exists(path.join(data, "uploads", "old.png")), true);
  await assert.rejects(service.update({ key: "agentMemory", enabled: true }), /Unknown category/);
  const saved = JSON.parse(await fs.readFile(path.join(data, "storage-maintenance.json"), "utf8"));
  assert.equal(saved.profiles.bob.uploads.enabled, true);
  assert.equal(saved.profileDefaults, undefined);
  assert.deepEqual(Object.keys(defaultSettings().machine).sort(), ["caches", "engineLogs", "engineScratch", "mobileBuilds", "oldCompressedTranscripts", "orphanTranscripts", "testLeftovers", "voiceTemp"]);
});

test("storage automatic job: first pass is a dry run, the next one applies", async (t) => {
  const { service, files } = await fixture(t);
  let now = NOW;
  service.now = () => now;
  service.start({ firstDelayMs: 1000, everyMs: 3_600_000 });
  t.after(() => service.stop());
  assert.equal(await service.tick(), null, "not before the first delay");
  now += 2000;
  const first = await service.tick();
  assert.equal(first.dryRun, true);
  assert.ok(first.categories.some((item) => item.key === "archivedTranscripts" && item.done === 1));
  assert.equal(await exists(files.archived), true, "dry run changes nothing");
  assert.equal(await service.tick(), null, "next pass waits a full interval");
  now += 25 * 3_600_000;
  const second = await service.tick();
  assert.equal(second.dryRun, false);
  assert.equal(await exists(`${files.archived}.gz`), true);
  const view = await service.view({ profileId: "alice", admin: true });
  assert.equal(view.lastRun.dryRun, false);
  assert.ok(Date.parse(view.nextRunAt) > now);
});

test("storage: a compressed orphan transcript stays listed in existing conversations, deletion stays opt-in", async (t) => {
  const { service, files, home } = await fixture(t);
  const head = `${JSON.stringify({ type: "user", sessionId: ids.orphan, cwd: "/work", message: { role: "user", content: "fix the login" } })}\n`;
  const recent = 5;
  await write(files.orphan, head.repeat(50), recent);
  await service.update({ key: "orphanTranscripts", enabled: true, days: 3 });
  await service.run({ admin: true, keys: ["orphanTranscripts"] });
  assert.equal(await exists(`${files.orphan}.gz`), true);
  const native = new NativeSessions({ home, now: () => NOW, codexRoot: path.join(home, "none"), piRoot: path.join(home, "none") });
  const row = (await native.list()).find((item) => item.id === ids.orphan);
  assert.equal(row?.title, "fix the login");
  assert.equal(importLaunch(row).transcriptPath, files.orphan);
  const plan = byKey(await service.plan({ profileId: "alice", admin: true }));
  assert.equal(plan.oldCompressedTranscripts.enabled, false);
  assert.equal(plan.oldCompressedTranscripts.files, 1);
});

test("safe defaults preserve native sessions, voice assets and profile homes", async (t) => {
  const { service, data, files } = await fixture(t);
  const oldDownload = path.join(data, "voice", "model.zip");
  const thumb = path.join(data, "logo-thumbs", "old.webp");
  const interrupted = path.join(data, "voice", "parakeet.tar.bz2.part");
  for (const file of [oldDownload, interrupted, thumb]) await write(file, "scratch", 31);
  const keep = [
    ["voice/piper.tar.gz", 7], ["voice/voices/model.onnx", 100], ["voice/sample.wav", 40],
    ["voice/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx", 100],
    ["sandbox-homes/alice/user.txt", 400], ["logo-thumbs/recent.webp", 1],
  ];
  for (const [file, age] of keep) await write(path.join(data, file), "keep", age);
  const run = await service.run({ admin: true, profileIds: ["alice"] });
  for (const file of [oldDownload, interrupted, thumb]) assert.equal(await exists(file), false);
  for (const [file] of keep) assert.equal(await exists(path.join(data, file)), true);
  assert.equal(await exists(files.orphan), true);
  assert.equal(run.categories.find((row) => row.key === "voiceTemp").freed, 14);
});

test("Codex resume files survive cleanup; only an opted-in stale, unowned gzip is deleted", async (t) => {
  const { home, service, files } = await fixture(t);
  const sessions = path.join(home, ".codex", "sessions", "2026", "10", "01");
  const live = path.join(sessions, `rollout-old-${ids.active}.jsonl`);
  const gz = path.join(sessions, `rollout-old-${ids.orphan}.jsonl.gz`);
  const liveGz = path.join(sessions, `rollout-old-${ids.active}.jsonl.gz`);
  await write(live, "resume", 500);
  await write(liveGz, "protected", 500);
  await write(gz, "unowned", 500);
  await service.run({ admin: true, profileIds: ["alice"] });
  assert.equal(await exists(gz), true);
  await service.update({ key: "oldCompressedTranscripts", enabled: true });
  await service.run({ admin: true, keys: ["oldCompressedTranscripts"] });
  assert.equal(await exists(gz), false);
  assert.equal(await fs.readFile(live, "utf8"), "resume");
  assert.equal(await fs.readFile(liveGz, "utf8"), "protected");
  assert.equal(await exists(files.activeSub), true);
});

test("a stale plan cannot compress a session that has since become live", async (t) => {
  const { service, files } = await fixture(t);
  await service.load();
  const context = await service.context();
  service.activeEntries = () => ({ resumed: { agentSessionId: ids.archived } });
  const result = await service.apply("archivedTranscripts", { context, profileId: "alice" });
  assert.equal(result.done, 0);
  assert.equal(await exists(files.archived), true);
});

test("legacy orphan defaults do not opt native CLI sessions into compression", async (t) => {
  const { service, data } = await fixture(t);
  await write(path.join(data, "storage-maintenance.json"), JSON.stringify({ machine: { orphanTranscripts: { enabled: true } } }), 0);
  assert.equal((await service.load()).machine.orphanTranscripts.enabled, false);
  await service.update({ key: "orphanTranscripts", enabled: true });
  service.state = null;
  assert.equal((await service.load()).machine.orphanTranscripts.enabled, true);
});

test("300 MiB inline output is skipped by the reader but round-trips through archive storage", async (t) => {
  const { service, files } = await fixture(t);
  const marker = line("after the large tool output");
  const file = await fs.open(files.archived, "w");
  try {
    await file.write('{"type":"tool_result","content":"');
    const block = Buffer.alloc(1024 * 1024, 65);
    for (let i = 0; i < 300; i++) await file.writeFile(block);
    await file.writeFile('"}\n' + marker);
  } finally { await file.close(); }
  const time = new Date(NOW - 45 * DAY);
  await fs.utimes(files.archived, time, time);
  const before = (await fs.stat(files.archived)).size;
  const { categories } = await service.run({ admin: true, profileIds: ["alice"], keys: ["archivedTranscripts"] });
  const after = (await fs.stat(`${files.archived}.gz`)).size;
  assert.equal(categories[0].freed, before - after);
  const entries = await transcriptEntries(files.archived, "claude", {});
  assert.deepEqual(entries.map((entry) => entry.text), ["after the large tool output"]);
  assert.equal(await service.inflate({ agentSessionId: ids.archived }), 1);
  assert.equal((await fs.stat(files.archived)).size, before);
  t.diagnostic(`Synthetic repeated tool output, not production: ${before} bytes before, ${after} bytes compressed, ${before} bytes restored.`);
});
