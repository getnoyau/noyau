// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { aggregateQuotaStats, agentMarker, decodeAntigravityStep, parseCodexMeta, QuotaStatsScanner } from "./quota-stats.js";
import { budgetYieldFor } from "./autonomy-estimate.js";
import { addQuotaEstimates, filterQuotaStats, parseQuotaPeriod, QuotaLinks, QuotaStatsService } from "./quota-stats-service.js";
import { SessionStore } from "./session-store.js";

const T0 = Date.parse("2026-10-20T10:15:00.000Z");
const iso = (minutes = 0) => new Date(T0 + minutes * 60_000).toISOString();
const claudeLine = (id, { input = 10, output = 5, read = 100, minutes = 0, cwd = "/w/a" } = {}) => JSON.stringify({ type: "assistant", cwd, entrypoint: "cli", timestamp: iso(minutes), message: { id, model: "claude-opus-5", usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read } } });
const snapshot = (agent) => JSON.stringify({ attachment: { type: "prompt_snapshot", systemPrompt: [`[noyau:memory] Shared Noyau memory\n\nExtrait : node "/x/noyau-agent.mjs" memory ${agent} read`] } });
const codexMeta = (id, extra = {}) => JSON.stringify({ type: "session_meta", payload: { id, cwd: "/w/a", originator: "codex-tui", base_instructions: { text: "secret" }, ...extra } });
const codexCount = (input, cached, output, minutes = 0, last = { input_tokens: input, cached_input_tokens: cached, output_tokens: output }) => JSON.stringify({ timestamp: iso(minutes), payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output }, last_token_usage: last } } });

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "quota-stats-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const roots = { claudeRoot: path.join(root, "claude"), claudeAccountsRoot: path.join(root, "accounts"), codexRoot: path.join(root, "codex"), antigravityRoot: path.join(root, "agy"), proxyWorkdir: "/w/proxy", proxyState: path.join(root, "proxy.json"), stateDir: path.join(root, "state") };
  for (const dir of [roots.claudeRoot, roots.codexRoot, roots.antigravityRoot]) await fs.mkdir(dir, { recursive: true });
  return { root, roots };
}
const write = async (file, lines) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${lines.join("\n")}\n`);
};
const range = { from: T0 - 86_400_000, to: T0 + 86_400_000 };
const emptyRegistry = { agents: {}, links: {} };

test("le marqueur d'agent ne vient que du prompt système, jamais d'une citation", () => {
  assert.equal(agentMarker(snapshot("noyau-agent-abc-12ab"), "claude"), "noyau-agent-abc-12ab");
  const quoted = JSON.stringify({ type: "user", message: { content: 'MÉMOIRE NOYAU COMMUNE memory noyau-agent-abc-12ab read' } });
  assert.equal(agentMarker(quoted, "claude"), null);
  assert.equal(agentMarker(quoted, "codex"), null);
  const developer = JSON.stringify({ type: "response_item", payload: { type: "message", role: "developer", content: [{ text: "MÉMOIRE NOYAU COMMUNE ... memory noyau-agent-x-1234 read" }] } });
  assert.equal(agentMarker(developer, "codex"), "noyau-agent-x-1234");
});

test("a Codex session gives its parent without keeping its instructions", () => {
  const meta = parseCodexMeta(codexMeta("t2", { source: { subagent: { thread_spawn: { parent_thread_id: "t1", agent_path: "/root/audit_leger", agent_nickname: "Kuhn" } } } }));
  assert.deepEqual(meta, { thread: "t2", cwd: "/w/a", entry: "codex-tui", parent: "t1", desc: "audit_leger", type: "Kuhn" });
});

const varint = (value) => { const bytes = []; let rest = value; while (rest >= 128) { bytes.push((rest % 128) + 128); rest = Math.floor(rest / 128); } bytes.push(rest); return Buffer.from(bytes); };
const fieldVar = (field, value) => Buffer.concat([varint(field * 8), varint(value)]);
const fieldLen = (field, content) => Buffer.concat([varint(field * 8 + 2), varint(content.length), content]);
const antigravityStep = ({ seconds = T0 / 1000, id = "bot-1", input = 100, output = 20, write: written = 0, read = 500 }) => Buffer.concat([
  fieldLen(1, fieldVar(1, Math.floor(seconds))),
  fieldVar(3, 2),
  fieldLen(9, Buffer.concat([fieldVar(1, 1319), fieldVar(2, input), fieldVar(3, output), fieldVar(4, written), fieldVar(5, read), fieldLen(7, Buffer.from(id))])),
]);

test("an Antigravity step gives its usage and date", () => {
  assert.deepEqual(decodeAntigravityStep(antigravityStep({ write: 7 })), { id: "bot-1", at: Math.floor(T0 / 1000) * 1000, fresh: 127, cached: 500, input: 100, output: 20, cacheWrite: 7 });
  assert.equal(decodeAntigravityStep(antigravityStep({ id: "5j0Ua4CuA7WD7M8Pq93xiQE" }))?.id, "5j0Ua4CuA7WD7M8Pq93xiQE");
  assert.equal(decodeAntigravityStep(antigravityStep({ id: "x" })), null);
  assert.equal(decodeAntigravityStep(fieldLen(1, fieldVar(1, 5))), null);
  assert.equal(decodeAntigravityStep(Buffer.from("n'importe quoi")), null);
});

test("Claude: a multi-line reply counts once, even when copied into another file", async (t) => {
  const { roots } = await fixture(t);
  const file = path.join(roots.claudeRoot, "proj", "s1.jsonl");
  await write(file, [claudeLine("m1", { output: 1 }), claudeLine("m1", { output: 5 }), claudeLine("m2", { minutes: 90 })]);
  await write(path.join(roots.claudeRoot, "proj", "s2.jsonl"), [claudeLine("m2", { minutes: 90 })]);
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  const stats = scanner.query({ ...range, registry: emptyRegistry }).providers.claude;
  assert.deepEqual(stats.totals, { fresh: 30, cached: 200, messages: 2 });
});

test("the scan is incremental and survives a restart without recounting", async (t) => {
  const { roots } = await fixture(t);
  const file = path.join(roots.claudeRoot, "proj", "s1.jsonl");
  await write(file, [claudeLine("m1")]);
  const first = new QuotaStatsScanner(roots);
  await first.scan();
  await fs.appendFile(file, `${claudeLine("m2")}\n${claudeLine("m3").slice(0, 20)}`);
  await first.scan();
  assert.equal(first.query({ ...range, registry: emptyRegistry }).providers.claude.totals.messages, 2);
  const second = new QuotaStatsScanner(roots);
  await second.load();
  assert.equal(second.seen.size, 2);
  const again = await second.scan();
  assert.equal(second.query({ ...range, registry: emptyRegistry }).providers.claude.totals.messages, 2);
  assert.ok(again.bytes < 100);
  await fs.appendFile(file, `${claudeLine("m3").slice(20)}\n`);
  await second.scan();
  assert.equal(second.query({ ...range, registry: emptyRegistry }).providers.claude.totals.messages, 3);
});

test("a transcript erased by the CLI keeps its usage", async (t) => {
  const { roots } = await fixture(t);
  const file = path.join(roots.claudeRoot, "proj", "s1.jsonl");
  await write(file, [claudeLine("m1")]);
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  await fs.rm(file);
  await scanner.scan();
  assert.equal(scanner.query({ ...range, registry: emptyRegistry }).providers.claude.totals.fresh, 15);
});

test("a giant line is skipped without losing the next ones or shifting the file", async (t) => {
  const { roots } = await fixture(t);
  const file = path.join(roots.claudeRoot, "proj", "s1.jsonl");
  await write(file, [claudeLine("m1"), "x".repeat(17 * 1024 * 1024), claudeLine("m2")]);
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  assert.equal(scanner.query({ ...range, registry: emptyRegistry }).providers.claude.totals.messages, 2);
  await fs.appendFile(file, `${claudeLine("m3")}\n`);
  await scanner.scan();
  assert.equal(scanner.query({ ...range, registry: emptyRegistry }).providers.claude.totals.messages, 3);
});

test("Claude: a subagent follows its parent with its description, without content", async (t) => {
  const { roots } = await fixture(t);
  await write(path.join(roots.claudeRoot, "proj", "s1.jsonl"), [snapshot("noyau-agent-a-0001"), claudeLine("m1", { input: 100, output: 0 })]);
  const sub = path.join(roots.claudeRoot, "proj", "s1", "subagents", "agent-z.jsonl");
  await write(sub, [JSON.stringify({ type: "user", message: { content: "PROMPT PRIVE" } }), claudeLine("m2", { input: 25, output: 0 })]);
  await fs.writeFile(sub.replace(/\.jsonl$/, ".meta.json"), JSON.stringify({ description: "Audit des modules", agentType: "Explore" }));
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  const registry = { agents: { "noyau-agent-a-0001": { name: "Alpha", sessionId: "s-a" } }, links: {} };
  const { rows, attribution, outside } = scanner.query({ ...range, registry }).providers.claude;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "Alpha");
  assert.equal(rows[0].fresh, 125);
  assert.equal(rows[0].sub.fresh, 25);
  assert.equal(rows[0].sub.items[0].label, "Audit des modules");
  assert.equal(attribution.certain, 125);
  assert.equal(outside.fresh, 0);
  assert.equal(JSON.stringify(scanner.query({ ...range, registry })).includes("PROMPT PRIVE"), false);
  assert.equal((await fs.readFile(path.join(roots.stateDir, "state.json"), "utf8")).includes("PROMPT PRIVE"), false);
});

test("Codex: deltas between counters, subagent linked to the parent thread, exec outside an agent", async (t) => {
  const { roots } = await fixture(t);
  const threads = { parent: "11111111-1111-1111-1111-111111111111", child: "22222222-2222-2222-2222-222222222222", exec: "33333333-3333-3333-3333-333333333333" };
  await write(path.join(roots.codexRoot, `rollout-${threads.parent}.jsonl`), [codexMeta(threads.parent), codexCount(100, 40, 10), codexCount(100, 40, 10), codexCount(150, 60, 20, 5)]);
  await write(path.join(roots.codexRoot, `rollout-${threads.child}.jsonl`), [codexMeta(threads.child, { source: { subagent: { thread_spawn: { parent_thread_id: threads.parent, agent_path: "/root/recherche" } } } }), codexCount(30, 0, 5)]);
  await write(path.join(roots.codexRoot, `rollout-${threads.exec}.jsonl`), [codexMeta(threads.exec, { originator: "codex_exec", cwd: "/w/script" }), codexCount(50, 0, 0)]);
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  const registry = { agents: { b: { name: "Beta" } }, links: { [`codex:${threads.parent}`]: "b" } };
  const stats = scanner.query({ ...range, registry }).providers.codex;
  assert.equal(stats.rows[0].fresh, 90 + 20 + 35);
  assert.equal(stats.rows[0].cached, 60);
  assert.equal(stats.rows[0].sub.fresh, 35);
  assert.equal(stats.rows[0].sub.items[0].label, "recherche");
  assert.equal(stats.outside.folders[0].cwd, "/w/script");
  assert.equal(stats.outside.folders[0].reason, "scripted");
});

function aggregateFor(state, registry, file = "/c/p/x.jsonl") {
  const base = { provider: "claude", h: { [Math.floor(T0 / 3_600_000)]: [100, 900, 3] }, firstAt: T0, lastAt: T0, sub: false, cwd: "/w/a", entry: "cli", marker: null };
  return aggregateQuotaStats({ files: new Map([[file, { ...base, ...state }]]), registry, ...range, proxyWorkdir: "/w/proxy" }).providers.claude;
}

test("attribution: only agent in the folder = probable, several = outside agent, never at random", () => {
  const alone = aggregateFor({}, { agents: { a: { name: "A", cwd: "/w/a", createdAt: iso(-60) } }, links: {} });
  assert.equal(alone.rows[0].probableFresh, 100);
  assert.equal(alone.attribution.probable, 100);
  const shared = aggregateFor({}, { agents: { a: { name: "A", cwd: "/w/a" }, b: { name: "B", cwd: "/w/a" } }, links: {} });
  assert.equal(shared.rows.length, 0);
  assert.equal(shared.outside.folders[0].reason, "ambiguous");
  assert.equal(shared.outside.fresh, 100);
  // An agent created afterwards cannot be the author.
  const later = aggregateFor({}, { agents: { a: { name: "A", cwd: "/w/a", createdAt: iso(600) } }, links: {} });
  assert.equal(later.rows.length, 0);
  assert.equal(later.outside.folders[0].reason, "no-agent");
});

test("attribution: a script is never given to an agent; a deleted agent stays identified", () => {
  const scripted = aggregateFor({ entry: "sdk-cli" }, { agents: { a: { name: "A", cwd: "/w/a" } }, links: {} });
  assert.equal(scripted.rows.length, 0);
  assert.equal(scripted.outside.folders[0].reason, "scripted");
  const unknown = aggregateFor({ marker: "noyau-agent-gone-0001" }, emptyRegistry);
  assert.equal(unknown.rows[0].agentId, "noyau-agent-gone-0001");
  assert.equal(unknown.rows[0].deleted, true);
  const linked = aggregateFor({}, { agents: { a: { name: "Ancien", cwd: "/w/a", archived: true } }, links: { "claude:x": "a" } });
  assert.equal(linked.rows[0].name, "Ancien");
  assert.equal(linked.rows[0].deleted, true);
  assert.equal(linked.rows[0].probableFresh, 0);
  const alias = aggregateFor({ marker: "ancien-id" }, { agents: { a: { name: "Courant", aliases: ["ancien-id"] } }, links: {} });
  assert.equal(alias.rows[0].agentId, "a");
});

test("the llm-proxy folder is counted separately", () => {
  const stats = aggregateFor({ cwd: "/w/proxy" }, { agents: { a: { name: "A", cwd: "/w/proxy" } }, links: {} });
  assert.equal(stats.rows.length, 0);
  assert.equal(stats.proxy.fresh, 100);
  assert.equal(stats.attribution.proxy, 100);
});

test("the period excludes what is out of bounds", () => {
  const files = new Map([["/c/p/x.jsonl", { provider: "claude", h: { [Math.floor(T0 / 3_600_000)]: [100, 0, 1], [Math.floor(T0 / 3_600_000) - 48]: [7, 0, 1] }, firstAt: T0, lastAt: T0, cwd: "/w/a", entry: "cli" }]]);
  const stats = aggregateQuotaStats({ files, registry: emptyRegistry, from: T0 - 3_600_000, to: T0 + 3_600_000 }).providers.claude;
  assert.equal(stats.totals.fresh, 100);
  assert.equal(stats.firstDataAt, new Date(T0).toISOString());
});

test("period: defaults, free dates, invalid dates refused", () => {
  const now = Date.parse("2026-11-01T12:00:00");
  assert.deepEqual(parseQuotaPeriod({}, now), { period: "7d", from: now - 7 * 86_400_000, to: now });
  assert.equal(parseQuotaPeriod({ period: "24h" }, now).from, now - 86_400_000);
  assert.equal(parseQuotaPeriod({ period: "nimporte" }, now).period, "7d");
  const custom = parseQuotaPeriod({ from: "2026-10-01", to: "2026-10-03" }, now);
  assert.equal(custom.from, new Date(2026, 9, 1).getTime());
  assert.equal(custom.to, new Date(2026, 9, 4).getTime());
  assert.equal(parseQuotaPeriod({ from: "2026-10-05", to: "2026-10-03" }, now), null);
  assert.equal(parseQuotaPeriod({ from: "2026-10-05" }, now), null);
  assert.equal(parseQuotaPeriod({ from: "x", to: "2026-10-03" }, now), null);
});

test("links survive a transcript change and the agent's deletion", async (t) => {
  const { root } = await fixture(t);
  const file = path.join(root, "links.json");
  const links = new QuotaLinks({ file, debounceMs: 0 });
  links.observe("s1", { agentId: "a", name: "Alpha", assistant: "claude", transcriptPath: "/c/p/old.jsonl", agentSessionId: "old", cwd: "/w" });
  links.observe("s1", { agentId: "a", name: "Alpha", assistant: "claude", transcriptPath: "/c/p/new.jsonl", agentSessionId: "new", cwd: "/w" });
  links.observe("s2", { agentId: "b", name: "Bravo", assistant: "codex", threadId: "t9", agentAliases: ["old-b"] });
  links.observe("s3", { agentId: "c", name: "Agy", assistant: "antigravity", conversationId: "c1" });
  links.observe("s4", { assistant: "shell", name: "Terminal" });
  assert.deepEqual(links.data.links, { "claude:old": "a", "claude:new": "a", "codex:t9": "b", "antigravity:c1": "c" });
  assert.equal(links.data.agents.s4, undefined);
  links.sync({ s1: { agentId: "a", name: "Alpha", assistant: "claude" } }, []);
  assert.equal(links.data.agents.b.archived, true);
  assert.equal(links.data.agents.b.name, "Bravo");
  await links.flush();
  const again = new QuotaLinks({ file });
  await again.load();
  assert.equal(again.data.links["codex:t9"], "b");
  assert.equal(again.data.agents.a.archived, false);
});

test("the store reports each change: the link is taken before a fresh restart", async (t) => {
  const { root } = await fixture(t);
  const store = new SessionStore(path.join(root, "sessions.json"));
  const links = new QuotaLinks();
  store.onChange = (id, value) => links.observe(id, value);
  await store.set("s1", { agentId: "a", name: "Alpha", assistant: "claude", transcriptPath: "/c/p/one.jsonl" });
  await store.setMany([["s1", { agentId: "a", name: "Alpha", assistant: "claude" }]]);
  assert.equal(links.data.links["claude:one"], "a");
});

test("a profile gets neither the name nor the folders of what it cannot see", () => {
  const raw = { status: "ok", proxy: { workdir: "/secret/proxy", requests: null }, providers: { claude: {
    rows: [{ agentId: "a", name: "Mien", fresh: 10, cached: 1, messages: 1 }, { agentId: "b", name: "Prive", fresh: 20, cached: 2, messages: 2, sub: { items: [{ label: "description privée" }] } }],
    outside: { fresh: 5, cached: 5, messages: 5, folders: [{ cwd: "/secret/dossier" }] },
  } } };
  const filtered = filterQuotaStats(raw, { isAgentVisible: (row) => row.agentId === "a", canSeeFolders: false });
  const provider = filtered.providers.claude;
  assert.deepEqual(provider.rows.map((row) => row.name), ["Mien"]);
  assert.deepEqual(provider.hidden, { fresh: 20, cached: 2, messages: 2, agents: 1 });
  assert.equal(provider.outside.fresh, 5);
  const text = JSON.stringify(filtered);
  for (const secret of ["Prive", "description privée", "/secret/dossier", "/secret/proxy"]) assert.equal(text.includes(secret), false, secret);
  const admin = filterQuotaStats(raw, { isAgentVisible: () => true, canSeeFolders: true });
  assert.equal(admin.providers.claude.outside.folders[0].cwd, "/secret/dossier");
});

test("the weekly % exists only when the yield is reliable, and never for Antigravity", () => {
  const provider = () => ({ totals: { fresh: 100, cached: 0 }, rows: [{ fresh: 100, cached: 0 }], outside: { fresh: 0, cached: 0, folders: [] } });
  const raw = { status: "ok", providers: { claude: provider(), codex: provider(), antigravity: provider() } };
  const result = addQuotaEstimates(raw, { claude: { freshPerPercent: 10, allPerPercent: 10, source: "week" }, codex: { reason: "low-usage" } }).providers;
  assert.equal(result.claude.rows[0].percent, 10);
  assert.equal(result.claude.estimate.percent, 10);
  assert.deepEqual(result.codex.estimate, { available: false, reason: "low-usage" });
  assert.equal(result.codex.rows[0].percent, undefined);
  assert.equal(result.antigravity.estimate.available, false);
});

test("the yield reuses the current week, otherwise the last kept yield, never a stale quota", () => {
  const now = Date.parse("2026-11-01T12:00:00Z");
  const window = { usedPercent: 19.5, start: now - 2 * 86_400_000, resetsAt: now + 5 * 86_400_000, updatedAt: now };
  const week = budgetYieldFor("claude", window, { fresh: 2000, cached: 8000 }, {}, now);
  assert.deepEqual([week.source, week.freshPerPercent, week.allPerPercent], ["week", 100, 500]);
  const saved = { claude: { freshPerPercent: 7, allPerPercent: 9, at: new Date(now - 86_400_000).toISOString() } };
  assert.equal(budgetYieldFor("claude", { ...window, usedPercent: 1 }, { fresh: 1, cached: 0 }, saved, now).source, "previous");
  assert.equal(budgetYieldFor("claude", { ...window, updatedAt: now - 7 * 3_600_000 }, { fresh: 1, cached: 0 }, saved, now).reason, "stale-quota");
  assert.equal(budgetYieldFor("claude", null, null, saved, now).reason, "no-quota");
});

const hasPython = (() => { try { execFileSync("python3", ["-c", "import sqlite3"]); return true; } catch { return false; } })();
test("Antigravity: real read of a database without creating a file next to it", { skip: !hasPython }, async (t) => {
  const { roots } = await fixture(t);
  const make = String.raw`
import sqlite3,sys,binascii
db=sqlite3.connect(sys.argv[1])
db.execute("pragma journal_mode=wal")
db.execute("create table steps(idx integer primary key, metadata blob)")
db.execute("create table gen_metadata(idx integer primary key, data blob)")
db.execute("create table trajectory_metadata_blob(id text, data blob)")
for i,h in enumerate(sys.argv[3:]): db.execute("insert into steps values(?,?)",(i,binascii.unhexlify(h)))
db.execute("insert into gen_metadata values(0,?)",(("[noyau:memory] ... memory noyau-agent-g-0001 read").encode()+b"\n\x0froot_cascade_id\x12$"+sys.argv[2].encode(),))
db.execute("insert into trajectory_metadata_blob values('main',?)",(b"\x0a\x20file:///w/agy%20x\x00",))
db.commit();db.close()`;
  const conversation = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const file = path.join(roots.antigravityRoot, `${conversation}.db`);
  const shared = antigravityStep({ id: "bot-1" }).toString("hex");
  execFileSync("python3", ["-c", make, file, conversation, shared, shared, antigravityStep({ id: "5j0Ua4CuA7WD7M8Pq93xiQE", input: 50, output: 5, read: 0 }).toString("hex")]);
  const before = (await fs.readdir(roots.antigravityRoot)).sort();
  const dbStat = await fs.stat(file);
  const scanner = new QuotaStatsScanner(roots);
  const scan = await scanner.scan();
  assert.equal(scan.antigravityError, null);
  assert.deepEqual((await fs.readdir(roots.antigravityRoot)).sort(), before);
  assert.equal((await fs.stat(file)).mtimeMs, dbStat.mtimeMs);
  const registry = { agents: { "noyau-agent-g-0001": { name: "Gamma" } }, links: {} };
  const stats = scanner.query({ ...range, registry }).providers.antigravity;
  assert.deepEqual(stats.totals, { fresh: 175, cached: 500, messages: 2 });
  assert.equal(stats.rows[0].name, "Gamma");
  const again = await scanner.scan();
  assert.equal(again.databases, 0);
  assert.equal(scanner.query({ ...range, registry }).providers.antigravity.totals.fresh, 175);
});

test("Antigravity without python: engine reported unavailable, nothing invented", async (t) => {
  const { roots } = await fixture(t);
  await fs.writeFile(path.join(roots.antigravityRoot, "x.db"), "");
  const scanner = new QuotaStatsScanner({ ...roots, python: "/nonexistent/python3" });
  const scan = await scanner.scan();
  assert.equal(scan.antigravityError, "python3-missing");
  assert.equal(scanner.query({ ...range, registry: emptyRegistry }).providers.antigravity.totals.fresh, 0);
});

test("the stats thread answers requests: pending before the first scan, figures afterwards", async (t) => {
  const { roots } = await fixture(t);
  await write(path.join(roots.claudeRoot, "proj", "s1.jsonl"), [claudeLine("m1")]);
  const service = new QuotaStatsService({ links: new QuotaLinks(), scanner: roots });
  t.after(() => service.stop());
  assert.equal((await service.query(range)).status, "pending");
  await service.scan();
  const result = await service.query(range);
  assert.equal(result.status, "ok");
  assert.equal(result.providers.claude.totals.fresh, 15);
});

test("the stats thread ends when idle and the next request answers the same from disk", async (t) => {
  const { roots } = await fixture(t);
  await write(path.join(roots.claudeRoot, "proj", "s1.jsonl"), [claudeLine("m1")]);
  await fs.writeFile(roots.proxyState, JSON.stringify({ claude: { requests: [1, 2] } }));
  const service = new QuotaStatsService({ links: new QuotaLinks(), scanner: roots, idleMs: 20 });
  t.after(() => service.stop());
  await service.query(range);
  const first = service.worker;
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(service.worker, first, "nothing on disk yet: the thread stays");
  await service.scan();
  const before = await service.query(range);
  while (service.worker) await new Promise((resolve) => setTimeout(resolve, 10));
  const after = await service.query(range);
  assert.notEqual(service.worker, first);
  assert.deepEqual(after, before);
  assert.ok(after.proxy.requests);
  await service.scan();
  assert.equal((await service.query(range)).providers.claude.totals.fresh, 15, "ids already counted stay deduplicated");
});

test("Claude: conversations of Noyau accounts are counted like those of the main profile", async (t) => {
  const { roots } = await fixture(t);
  await write(path.join(roots.claudeRoot, "proj", "s1.jsonl"), [claudeLine("m1")]);
  await write(path.join(roots.claudeAccountsRoot, "claude-0123456789abcdef01234567", "projects", "proj", "s2.jsonl"), [claudeLine("m2", { minutes: 30 })]);
  await write(path.join(roots.claudeAccountsRoot, "pas-un-compte", "projects", "proj", "s3.jsonl"), [claudeLine("m3")]);
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  assert.equal(scanner.query({ ...range, registry: emptyRegistry }).providers.claude.totals.messages, 2);
  const state = [...scanner.files.entries()].find(([file]) => file.endsWith("s2.jsonl"))[1];
  assert.equal(state.session, "s2");
});

test("per-model breakdown: Claude deduplicated, Codex per turn model, catch-up of an old state", async (t) => {
  const { roots } = await fixture(t);
  const claude = path.join(roots.claudeRoot, "proj", "s1.jsonl");
  await write(claude, [claudeLine("m1", { output: 1 }), claudeLine("m1", { output: 5 }), claudeLine("m2", { minutes: 90 })]);
  await write(path.join(roots.claudeRoot, "proj", "s2.jsonl"), [claudeLine("m2", { minutes: 90 })]);
  const codex = path.join(roots.codexRoot, "2026", "01", "01", "rollout-11111111-1111-1111-1111-111111111111.jsonl");
  const turn = (model) => JSON.stringify({ type: "turn_context", payload: { model } });
  await write(codex, [codexMeta("t1"), turn("gpt-5.5"), codexCount(100, 40, 10), turn("GPT-5.5-mini"), codexCount(150, 60, 30, 5)]);
  const scanner = new QuotaStatsScanner(roots);
  await scanner.scan();
  const { models, unsplit } = scanner.models(range);
  const byKey = Object.fromEntries(models.map((row) => [`${row.provider}/${row.model}`, row]));
  assert.deepEqual(byKey["claude/claude-opus-5"], { provider: "claude", model: "claude-opus-5", input: 20, output: 10, cacheWrite: 0, cacheRead: 200, messages: 2 });
  assert.deepEqual(byKey["codex/gpt-5.5"], { provider: "codex", model: "gpt-5.5", input: 60, output: 10, cacheWrite: 0, cacheRead: 40, messages: 1 });
  assert.deepEqual(byKey["codex/gpt-5.5-mini"], { provider: "codex", model: "gpt-5.5-mini", input: 30, output: 20, cacheWrite: 0, cacheRead: 20, messages: 1 });
  assert.deepEqual(unsplit, []);

  // State written before the breakdown: re-read once, totals unchanged; a vanished file stays "unbroken down".
  await scanner.save();
  const saved = JSON.parse(await fs.readFile(path.join(roots.stateDir, "state.json"), "utf8"));
  for (const state of Object.values(saved.files)) { delete state.u; delete state.uv; }
  saved.files["/disparu.jsonl"] = { provider: "claude", h: { [String(Math.floor(T0 / 3_600_000))]: [70, 7, 1] }, offset: 0, size: 0 };
  await fs.writeFile(path.join(roots.stateDir, "state.json"), JSON.stringify(saved));
  const again = new QuotaStatsScanner(roots);
  await again.load();
  await again.scan();
  const after = again.models(range);
  assert.deepEqual(after.models.find((row) => row.model === "claude-opus-5"), byKey["claude/claude-opus-5"]);
  assert.deepEqual(after.unsplit, [{ provider: "claude", fresh: 70, cached: 7 }]);
  assert.deepEqual(again.query({ ...range, registry: emptyRegistry }).providers.claude.totals, { fresh: 100, cached: 207, messages: 3 });
});
