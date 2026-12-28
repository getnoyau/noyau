// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentMemoryService, redactMemory } from "./agent-memory.js";
import { AgentCommunicationService } from "./agent-tools.js";
import { SessionStore } from "./session-store.js";
import { TmuxController } from "./tmux.js";

const id = "noyau-agent-memory-beef";
const alias = "noyau-claude-memory-beef";

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-memory-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new SessionStore(path.join(directory, "sessions.json"));
  const metadata = { agentId: id, agentAliases: [alias], name: "Test", cwd: directory, assistant: "claude", projectId: "project-one", profileId: "owner" };
  await store.set(id, metadata);
  const options = { root: path.join(directory, "memory"), claudeRoot: path.join(directory, "claude"), store, script: "/noyau/scripts/noyau-agent.mjs" };
  const memory = new AgentMemoryService(options);
  const tmux = { list: async () => [{ ...store.get(id), id, managed: true, activityAt: "2026-10-27T10:00:00Z" }] };
  const communication = new AgentCommunicationService({ store, tmux, memory });
  return { directory, store, metadata, options, memory, communication };
}

test("durable notes survive engine changes, service reload and runtime replacement", async (t) => {
  const { memory, store, metadata, options, communication } = await fixture(t);
  await communication.writeMemory(alias, { text: "Production interdite sans validation." }, { profileId: "owner" });
  for (const assistant of ["codex", "antigravity", "claude"]) {
    await store.set(id, { ...metadata, assistant });
    assert.match((await memory.prepare(id, store.get(id))).instructions, /Production interdite sans validation/);
    assert.match((await communication.readMemory(alias, { profileId: "owner" })).notes, /Production interdite/);
  }
  const fresh = new AgentMemoryService(options);
  assert.equal((await fresh.read(id)).notes, "Production interdite sans validation.");
  await store.set("noyau-agent-restored-abcd", { ...metadata, assistant: "codex" });
  assert.equal((await fresh.read("noyau-agent-restored-abcd")).notes, "Production interdite sans validation.");
});

test("only an agent allowed on the real screen is told about noyau-screen", async (t) => {
  const { store, options } = await fixture(t);
  const told = async (screenControl) => (await new AgentMemoryService({ ...options, ...(screenControl ? { screenControl } : {}) }).prepare(id, store.get(id))).instructions;
  assert.doesNotMatch(await told(null), /noyau-screen/);
  assert.match(await told((sessionId) => sessionId === id), /noyau-screen\.mjs.*Never type a password/s);
});

test("a Claude agent is told one way to the web: Claude in Chrome, or noyau-browser alone when computer control replaces it", async (t) => {
  const { store, options } = await fixture(t);
  const metadata = { ...store.get(id), assistant: "claude" };
  const told = async (over) => (await new AgentMemoryService({ ...options, ...over }).prepare(id, metadata)).instructions;
  assert.match(await told({}), /Claude in Chrome, one agent at a time/);
  assert.match(await told({ screenControl: () => true }), /Claude in Chrome, one agent at a time/, "allowed, while the global option is off");
  const replaced = await told({ screenControl: () => true, replacesChrome: () => true });
  assert.doesNotMatch(replaced, /Claude in Chrome|chrome --wait/);
  assert.match(replaced, /noyau-browser\.mjs.*it is your only browser/);
  assert.match(replaced, /Screen control: .*It is the first choice for the founder's browser and apps/);
  assert.match(await told({ screenControl: () => true }), /It is the fallback, not the first choice/);
});

test("a Claude agent on a long-lived sign-in is told Claude in Chrome does not work there, and what does", async (t) => {
  const { store, options } = await fixture(t);
  const lacksChrome = async (metadata) => metadata.claudeAccountId === "token-account";
  const told = async (claudeAccountId, over = {}) => (await new AgentMemoryService({ ...options, lacksChrome, ...over }).prepare(id, { ...store.get(id), assistant: over.assistant || "claude", claudeAccountId })).instructions;
  const refused = await told("token-account");
  assert.match(refused, /Claude in Chrome does not work with this Claude account's long-lived sign-in.*noyau-browser open <url> --chrome/);
  assert.doesNotMatch(refused, /chrome --wait|--restart|list_connected_browsers/);
  assert.match(await told("login-account"), /Claude in Chrome, one agent at a time.*chrome --wait/);
  const screen = await told("token-account", { screenControl: () => true, replacesChrome: () => true });
  assert.match(screen, /It is the first choice/);
  assert.doesNotMatch(screen, /long-lived sign-in/, "one way to the web, said once");
  assert.doesNotMatch(await told("token-account", { assistant: "codex" }), /Claude in Chrome/);
});

test("the short-replies setting covers chat replies only", async (t) => {
  const { store, options } = await fixture(t);
  const told = async (terse) => (await new AgentMemoryService({ ...options, terse: () => terse }).prepare(id, store.get(id))).instructions;
  assert.doesNotMatch(await told(false), /Short replies are turned on/);
  assert.match(await told(true), /complete sentences[^\n]*chat replies only: write code, documents, handovers and reports for their own readers/);
});

test("the agent's mission progress is in its injected context and in memory read", async (t) => {
  const { store, options } = await fixture(t);
  const asked = [];
  const missionProgress = async (projectId, agentIds) => { asked.push({ projectId, agentIds }); return "### CSV (mission csv) · 1/2 done\n- [done] Export (#abc123) · commit abc1234"; };
  const memory = new AgentMemoryService({ ...options, missionProgress });
  const { instructions } = await memory.prepare(id, store.get(id));
  assert.match(instructions, /<noyau_memory_data>[\s\S]*## Mission progress \(features and proofs\)\n### CSV \(mission csv\) · 1\/2 done[\s\S]*<\/noyau_memory_data>/);
  assert.match(instructions, /SPEC\.md[^\n]*once the founder says go there[^\n]*noyau-board\.mjs" progress <mission> set[^\n]*\(kpi\)[^\n]*\(report\)[^\n]*Dashboard/);
  assert.doesNotMatch(instructions, /spec <|<board>|\bboards\b|Planning|Suivi/);
  assert.deepEqual(asked[0], { projectId: "project-one", agentIds: [id, id] });
  const tmux = { list: async () => [{ ...store.get(id), id, managed: true }] };
  const read = await new AgentCommunicationService({ store, tmux, memory }).readMemory(alias, { profileId: "owner" });
  assert.match(read.text, /## Mission progress[\s\S]*\[done\] Export/);
  // A failing lookup never blocks the agent's start.
  const broken = new AgentMemoryService({ ...options, missionProgress: async () => { throw new Error("disk"); } });
  assert.doesNotMatch((await broken.prepare(id, store.get(id))).instructions, /## Mission progress/);
});

test("memory is isolated by agent, project, workspace and owner profile", async (t) => {
  const { memory, store, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "private state" });
  const other = "noyau-agent-other-abcd";
  await store.set(other, { ...metadata, agentId: other });
  assert.equal((await memory.read(other)).notes, "");
  for (const scope of [{ projectId: "project-two" }, { cwd: path.dirname(metadata.cwd) }, { profileId: "other" }]) {
    assert.equal((await memory.read(id, { ...metadata, ...scope })).notes, "");
  }
  await assert.rejects(memory.read(id, { ...metadata, agentId: "../outside" }), { publicCode: "memory-id-invalid" });
});

test("concurrent appends are serialized and stale edits cannot erase newer notes", async (t) => {
  const { memory } = await fixture(t);
  await Promise.all(Array.from({ length: 15 }, (_, index) => memory.writeNotes(id, { text: `decision-${index}`, append: true })));
  const state = await memory.read(id);
  assert.equal(state.revision, 15);
  for (let index = 0; index < 15; index++) assert.ok(state.notes.includes(`decision-${index}`));
  await assert.rejects(memory.writeNotes(id, { text: "overwrite", revision: 1 }), { publicCode: "memory-revision-conflict" });
  await assert.rejects(memory.writeNotes(id, { text: "", append: true }), { publicCode: "memory-note-empty" });
  await assert.rejects(memory.writeNotes(id, { text: "x".repeat(32_001) }), { publicCode: "memory-notes-limit" });
  assert.equal((await memory.read(id)).notes, state.notes);
});

test("automatic checkpoints are bounded, deduplicated and separate from durable notes", async (t) => {
  const { memory } = await fixture(t);
  await memory.writeNotes(id, { text: "long-term decision" });
  for (let index = 0; index < 9; index++) await memory.checkpoint(id, { assistant: "codex", text: `response-${index}` });
  const state = await memory.read(id);
  assert.equal(state.checkpoints.length, 6);
  assert.equal(state.checkpoints[0].text, "response-3");
  await memory.checkpoint(id, { assistant: "codex", text: "response-8" });
  assert.equal((await memory.read(id)).revision, state.revision);
  await memory.writeNotes(id, { text: "edited durable note" });
  assert.deepEqual((await memory.read(id)).checkpoints, state.checkpoints);
});

test("history purge removes automatic context across this profile's scopes without erasing durable notes or other profiles", async (t) => {
  const { memory, store, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "explicit durable note" });
  await memory.checkpoint(id, { assistant: "codex", text: "historical response" });
  const oldScope = { ...metadata, projectId: "former-project" };
  await memory.checkpoint(id, { assistant: "claude", text: "former conversation" }, oldScope);
  const other = "noyau-agent-other-abcd";
  await store.set(other, { ...metadata, agentId: other, profileId: "other" });
  await memory.checkpoint(other, { assistant: "claude", text: "other owner's conversation" });
  await memory.clearProfileContext("owner");
  assert.equal((await memory.read(id)).checkpoints.length, 0);
  assert.equal((await memory.read(id, oldScope)).checkpoints.length, 0);
  assert.equal((await memory.read(id)).notes, "explicit durable note");
  assert.equal((await memory.read(other)).checkpoints.length, 1);
});

test("capture uses only the identified conversation and preserves notes when history is missing", async (t) => {
  const { memory, store, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "durable" });
  let requested;
  memory.handover = { messages: async (options) => { requested = options; return [{ role: "user", text: "current task" }, { role: "assistant", text: "result" }]; } };
  await store.set(id, { ...metadata, conversationId: "identified-conversation" });
  await memory.capture(id);
  assert.equal(requested.strict, true);
  assert.equal(requested.conversationId, "identified-conversation");
  assert.match((await memory.read(id)).snapshot, /current task/);
  memory.handover.messages = async () => [];
  await memory.capture(id);
  assert.equal((await memory.read(id)).notes, "durable");
  assert.match((await memory.read(id)).snapshot, /current task/);
});

test("Claude legacy memory import is bounded to this project and never overwrites agent notes", async (t) => {
  const { memory, metadata, options, directory } = await fixture(t);
  const native = path.join(options.claudeRoot, directory.replace(/[^a-zA-Z0-9]/g, "-"), "memory");
  await fs.mkdir(native, { recursive: true });
  await fs.writeFile(path.join(native, "MEMORY.md"), "Decision Claude historique.");
  await fs.writeFile(path.join(native, "deploy.md"), "Validation fondateur avant production.");
  await fs.writeFile(path.join(native, "décisions.md"), "Note avec un nom de fichier français.");
  await fs.writeFile(path.join(directory, "not-memory.txt"), "unrelated secret source");
  await fs.symlink(path.join(directory, "not-memory.txt"), path.join(native, "unsafe.md"));
  await memory.writeNotes(id, { text: "manual agent note" });
  // Claude reads this folder by itself: only the other engines get the copy.
  assert.doesNotMatch((await memory.prepare(id, metadata)).instructions, /Decision Claude historique/);
  const context = await memory.prepare(id, { ...metadata, assistant: "codex" });
  assert.match(context.instructions, /Decision Claude historique/);
  assert.match(context.instructions, /Validation fondateur/);
  assert.match(context.instructions, /nom de fichier français/);
  assert.doesNotMatch(context.instructions, /unrelated secret/);
  assert.equal((await memory.read(id)).notes, "manual agent note");
  await fs.writeFile(path.join(native, "MEMORY.md"), "Nouvelle decision Claude.");
  await memory.prepare(id, metadata);
  assert.match((await memory.read(id)).claudeMemory, /Nouvelle decision/);
  assert.equal((await fs.stat(context.file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(context.file))).mode & 0o777, 0o700);
});

test("prompt excerpts preserve recent context and stay bounded; full memory remains readable", async (t) => {
  const { memory, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "N".repeat(30_000) });
  await memory.checkpoint(id, { assistant: "claude", text: "latest-recovery-point" });
  const context = await memory.prepare(id, metadata);
  assert.ok(context.instructions.length < 14_000);
  assert.match(context.instructions, /latest-recovery-point/);
  assert.match(context.instructions, /memory noyau-agent-memory-beef read/);
  assert.match(context.instructions, /After compaction/);
  assert.match(context.instructions, /continue any work, tests and deliveries/);
  assert.match(context.instructions, /without further authorization/);
  assert.ok((await memory.read(id)).notes.length === 30_000);
});

test("memory access respects visibility and shared-agent edits remain owner-only", async (t) => {
  const { memory, store, metadata, communication } = await fixture(t);
  await memory.writeNotes(id, { text: "owner note" });
  await assert.rejects(communication.readMemory(alias, { profileId: "visitor" }), /No active agent/);
  await store.set(id, { ...metadata, shared: true });
  assert.equal((await communication.readMemory(alias, { profileId: "visitor" })).notes, "owner note");
  await assert.rejects(communication.writeMemory(alias, { text: "overwrite" }, { profileId: "visitor" }), (error) => error.statusCode === 403);
});

test("obvious credentials are redacted in memory notes, imports and checkpoints", async (t) => {
  const { memory } = await fixture(t);
  const fake = "sk-" + "a".repeat(30);
  assert.doesNotMatch(redactMemory(`key ${fake} password=hunter2`), /hunter2|sk-/);
  await memory.writeNotes(id, { text: `Use API_KEY=${fake}` });
  await memory.checkpoint(id, { assistant: "codex", text: `-----BEGIN ${"PRIVATE"} KEY-----\nnot-a-real-key\n-----END ${"PRIVATE"} KEY-----` });
  const state = await memory.read(id);
  assert.doesNotMatch(JSON.stringify(state), /not-a-real-key|sk-/);
  assert.match(state.notes, /REDACTED/);
});

test("launch integrations preserve custom Codex instructions and use engine-native flags", async (t) => {
  const { memory, store, metadata, directory } = await fixture(t);
  await memory.writeNotes(id, { text: "shared decision" });
  const config = path.join(directory, "codex-config.toml");
  const controller = new TmuxController({ store, workspaceRoot: directory, memory, codexConfigFile: config });
  let launch = await controller.memoryLaunch(id, { ...metadata, assistant: "codex" });
  assert.equal(launch.args[0], "-c");
  assert.match(launch.args[1], /^developer_instructions=/);
  assert.match(launch.args[1], /shared decision/);
  await fs.writeFile(config, 'developer_instructions = "keep my instructions"\n');
  launch = await controller.memoryLaunch(id, { ...metadata, assistant: "codex" });
  assert.deepEqual(launch.args, []);
  assert.match(launch.initial, /shared decision/);
  await fs.writeFile(config, 'profiles.personal."developer_instructions" = "preserve dotted keys too"\n');
  assert.deepEqual((await controller.memoryLaunch(id, { ...metadata, assistant: "codex" })).args, []);
  launch = await controller.memoryLaunch(id, metadata);
  assert.equal(launch.args[0], "--append-system-prompt");
  launch = await controller.memoryLaunch(id, { ...metadata, assistant: "antigravity" });
  assert.equal(launch.args[0], "--add-dir");
  assert.match(launch.initial, /shared decision/);
  assert.deepEqual(await controller.memoryLaunch(id, { ...metadata, assistant: "shell" }), { args: [], initial: "" });
});

test("create, restart and boot restore all inject memory for each engine", async (t) => {
  const { memory, store, metadata, directory } = await fixture(t);
  await memory.writeNotes(id, { text: "common memory" });
  const controller = new TmuxController({ store, workspaceRoot: directory, memory, codexConfigFile: path.join(directory, "absent-config") });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  controller.list = async () => [];
  for (const assistant of ["codex", "claude", "antigravity"]) {
    await store.set(id, { ...metadata, assistant, autoRestore: true });
    await controller.create({ name: "Test", replaceId: id, assistant, cwd: directory, profileId: "owner", projectId: "project-one" });
    let command = commands.filter((args) => args[0] === "respawn-pane").at(-1);
    assert.match(command.join(" "), /common memory/);
    assert.equal(command.includes("--last"), false);
    assert.equal(command.includes("--continue"), false);
    await controller.restartAgent({ id, assistant, cwd: directory, resume: true });
    command = commands.filter((args) => args[0] === "respawn-pane").at(-1);
    assert.match(command.join(" "), /common memory/);
    await controller.restartAgent({ id, assistant, cwd: directory, resume: false });
    command = commands.filter((args) => args[0] === "respawn-pane").at(-1);
    assert.match(command.join(" "), /common memory/);
    assert.equal(command.includes("resume"), false);
    assert.equal(command.includes("--continue"), false);
    const restored = await controller.restorePersisted();
    assert.deepEqual(restored.failed, []);
    assert.match(commands.filter((args) => args[0] === "new-session").at(-1).join(" "), /common memory/);
    assert.equal(commands.filter((args) => args[0] === "new-session").at(-1).includes("--last"), false);
    assert.equal(commands.filter((args) => args[0] === "new-session").at(-1).includes("--continue"), false);
  }
});

test("memory usage reports only durable note capacity and follows edits", async (t) => {
  const { memory, communication } = await fixture(t);
  assert.deepEqual(await communication.memoryUsage(id, { profileId: "owner" }), { used: 0, limit: 32000 });
  await memory.checkpoint(id, { assistant: "codex", text: "automatic context" });
  await memory.writeNotes(id, { text: "x".repeat(32000) });
  assert.deepEqual(await communication.memoryUsage(id, { profileId: "owner" }), { used: 32000, limit: 32000 });
  await memory.writeNotes(id, { text: "short" });
  assert.deepEqual(await communication.memoryUsage(id, { profileId: "owner" }), { used: 5, limit: 32000 });
});

test("durable memory changes and daily snapshots preserve restorable private versions", async (t) => {
  const { memory, directory } = await fixture(t);
  await memory.writeNotes(id, { text: "first" });
  await memory.writeNotes(id, { text: "second", append: true });
  await memory.writeNotes(id, { text: "replacement" });
  let history = await memory.history(id);
  assert.equal(history.length, 3);
  const prior = history.find((item) => item.reason === "set" && item.size === "first\n\nsecond".length);
  assert.ok(prior);
  assert.equal((await memory.readVersion(id, prior.id)).notes, "first\n\nsecond");
  const stat = await fs.stat(path.join(directory, "memory", id, (await fs.readdir(path.join(directory, "memory", id)))[0], "history", `${prior.id}.json`));
  assert.equal(stat.mode & 0o777, 0o600);
  await memory.writeNotes(id, { text: (await memory.readVersion(id, prior.id)).notes, restore: true });
  assert.equal((await memory.history(id)).filter((version) => version.reason === "restore").length, 1);
  await memory.backupDailyAll(new Date("2026-11-06T12:00:00Z"));
  await memory.backupDailyAll(new Date("2026-11-06T18:00:00Z"));
  await memory.backupDailyAll(new Date("2026-11-07T12:00:00Z"));
  history = await memory.history(id);
  assert.equal(history.filter((version) => version.reason === "daily").length, 2);
  await assert.rejects(memory.readVersion(id, "../../memory.json"), { publicCode: "memory-version-invalid" });
});

test("history visibility follows agent access and restore is owner-only and revision-safe", async (t) => {
  const { memory, communication, store, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "initial" });
  await memory.writeNotes(id, { text: "new value" });
  const list = await communication.memoryHistory(id, { profileId: "owner" });
  const original = list.versions.find((version) => version.size === 7);
  assert.ok(original);
  assert.equal((await communication.memoryVersion(id, original.id, { profileId: "owner" })).notes, "initial");
  const current = await memory.read(id);
  await assert.rejects(communication.restoreMemory(id, original.id, { profileId: "owner", revision: current.revision - 1 }), { publicCode: "memory-revision-conflict" });
  await store.set(id, { ...metadata, shared: true });
  assert.ok((await communication.memoryHistory(id, { profileId: "visitor" })).versions.length);
  await assert.rejects(communication.restoreMemory(id, original.id, { profileId: "visitor", revision: current.revision }), (error) => error.statusCode === 403);
  const restored = await communication.restoreMemory(id, original.id, { profileId: "owner", revision: current.revision });
  assert.equal(restored.notes, "initial");
  assert.equal((await communication.memoryHistory(id, { profileId: "owner" })).versions[0].reason, "restore");
});

test("memory write fails closed if previous version cannot be backed up", async (t) => {
  const { memory } = await fixture(t);
  await memory.writeNotes(id, { text: "protected notes" });
  const location = memory.location(id);
  await fs.rename(path.join(location.directory, "history"), path.join(location.directory, "history-original"));
  await fs.writeFile(path.join(location.directory, "history"), "not a directory");
  await assert.rejects(memory.writeNotes(id, { text: "replacement" }));
  assert.equal((await memory.read(id)).notes, "protected notes");
});

test("restore preserves exact saved whitespace and requires a revision", async (t) => {
  const { memory, metadata, communication } = await fixture(t);
  await memory.update(id, metadata, () => ({ notes: "  legacy content  \n" }));
  await memory.writeNotes(id, { text: "new" });
  const version = (await memory.history(id)).find((item) => item.size === "  legacy content  \n".length);
  assert.ok(version);
  await assert.rejects(communication.restoreMemory(id, version.id, { profileId: "owner" }), { publicCode: "memory-revision-required" });
  const restored = await communication.restoreMemory(id, version.id, { profileId: "owner", revision: (await memory.read(id)).revision });
  assert.equal(restored.notes, "  legacy content  \n");
});

test("even an identical memory set takes a backup", async (t) => {
  const { memory } = await fixture(t);
  await memory.writeNotes(id, { text: "same" });
  const before = (await memory.history(id)).length;
  await memory.writeNotes(id, { text: "same" });
  assert.equal((await memory.history(id)).length, before + 1);
});

test("individual notes can be edited, archived, recovered and restored with their versions", async (t) => {
  const { memory } = await fixture(t);
  await memory.writeNotes(id, { text: "Première" });
  await memory.writeNotes(id, { text: "Seconde", append: true });
  let list = await memory.listNotes(id);
  assert.deepEqual(list.active.map((item) => item.text), ["Première", "Seconde"]);
  const first = list.active[0].id, second = list.active[1].id;
  await memory.mutateNote(id, { id: first, action: "edit", text: "Première corrigée", revision: list.revision });
  list = await memory.listNotes(id);
  assert.deepEqual(list.active.map((item) => item.text), ["Première corrigée", "Seconde"]);
  await assert.rejects(memory.mutateNote(id, { id: second, action: "delete", revision: list.revision - 1 }), { publicCode: "memory-revision-conflict" });
  await memory.mutateNote(id, { id: first, action: "archive", revision: list.revision });
  list = await memory.listNotes(id);
  assert.equal(list.archived[0].text, "Première corrigée");
  assert.equal((await memory.read(id)).notes, "Seconde");
  await memory.mutateNote(id, { id: first, action: "unarchive", revision: list.revision });
  list = await memory.listNotes(id);
  assert.deepEqual(list.active.map((item) => item.text), ["Seconde", "Première corrigée"]);
  const old = (await memory.history(id)).find((item) => item.reason === "archive");
  const version = await memory.readVersion(id, old.id);
  const restored = await memory.writeNotes(id, { text: version.notes, revision: list.revision, restore: true, restoreRecords: version.noteRecords, restoreArchive: version.archivedNotes });
  assert.equal(restored.notes, "Première corrigée\n\nSeconde");
  assert.deepEqual((await memory.listNotes(id)).active.map((item) => item.id), [first, second]);
  const archivedVersion = (await memory.history(id)).find((item) => item.reason === "unarchive");
  const archivedState = await memory.readVersion(id, archivedVersion.id);
  await memory.writeNotes(id, { text: archivedState.notes, revision: restored.revision, restore: true, restoreRecords: archivedState.noteRecords, restoreArchive: archivedState.archivedNotes });
  assert.equal((await memory.listNotes(id)).archived[0].id, first);
});

test("archived notes do not consume active capacity", async (t) => {
  const { memory } = await fixture(t);
  await memory.writeNotes(id, { text: "x".repeat(32000) });
  let list = await memory.listNotes(id);
  await memory.mutateNote(id, { id: list.active[0].id, action: "archive", revision: list.revision });
  await memory.writeNotes(id, { text: "new active", append: true });
  list = await memory.listNotes(id);
  assert.equal(list.archived[0].text.length, 32000);
  assert.equal((await memory.read(id)).notes, "new active");
  await assert.rejects(memory.mutateNote(id, { id: list.archived[0].id, action: "unarchive", revision: list.revision }), { publicCode: "memory-notes-limit" });
});

test("individual note APIs respect ownership and protect against stale edits", async (t) => {
  const { memory, communication, store, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "private note" });
  const list = await communication.memoryNotes(id, { profileId: "owner" });
  const note = list.active[0];
  await store.set(id, { ...metadata, shared: true });
  assert.equal((await communication.memoryNotes(id, { profileId: "visitor" })).active.length, 1);
  await assert.rejects(communication.mutateMemoryNote(id, note.id, { action: "archive", revision: list.revision }, { profileId: "visitor" }), (error) => error.statusCode === 403);
  await assert.rejects(communication.mutateMemoryNote(id, note.id, { action: "archive", revision: list.revision - 1 }, { profileId: "owner" }), { publicCode: "memory-revision-conflict" });
  await communication.mutateMemoryNote(id, note.id, { action: "archive", revision: list.revision }, { profileId: "owner" });
  assert.equal((await communication.memoryNotes(id, { profileId: "owner" })).archived.length, 1);
});

test("new agents inherit durable notes of other agents of the same project, bounded and deduplicated", async () => {
  const fsp = fs;
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "mem-know-"));
  const write = async (agent, scope, notes) => { const dir = path.join(root, agent, "a".repeat(24)); await fsp.mkdir(dir, { recursive: true }); await fsp.writeFile(path.join(dir, "memory.json"), JSON.stringify({ scope, notes })); };
  await write("noyau-agent-one", { projectId: "p1", cwd: "/x" }, "### Règles\n- ### Git\nDéploiement via deploy.sh\nNe jamais toucher prod");
  await write("noyau-agent-two", { projectId: "p1", cwd: "/y" }, "déploiement   via deploy.sh");
  await write("noyau-agent-other", { projectId: "p2", cwd: "/x" }, "Secret projet 2");
  const memory = new AgentMemoryService({ root, store: { get: () => null } });
  const text = await memory.projectKnowledge({ projectId: "p1", cwd: "/z" }, "noyau-agent-self");
  assert.equal(text.split("\n").length, 2);
  assert.match(text, /Ne jamais toucher prod/);
  assert.doesNotMatch(text, /Secret projet 2/);
  assert.doesNotMatch(await memory.projectKnowledge({ projectId: "p1", cwd: "/z" }, "noyau-agent-one", { limit: 5000 }), /Ne jamais/);
});

test("full memory: compacted via the summary, original kept in history, dubious summary rejected", async (t) => {
  const { memory, communication } = await fixture(t);
  const long = Array.from({ length: 300 }, (_, index) => `- Décision ${index} : garder ce point précis pour la suite du projet.`).join("\n");
  await communication.writeMemory(alias, { text: long }, { profileId: "owner" });
  memory.compactor = async () => "";
  await assert.rejects(() => communication.compactMemory(alias, { profileId: "owner" }), { publicCode: "memory-summary-invalid" });
  assert.equal((await communication.readMemory(alias, { profileId: "owner" })).notes, long);
  let received = null;
  memory.compactor = async (notes, { target }) => { received = { notes, target }; return "## Décisions\n" + "- Décisions 0 à 299 : garder ces points pour la suite.\n".repeat(10); };
  const result = await communication.compactMemory(alias, { profileId: "owner" });
  assert.equal(result.compacted, true);
  assert.equal(received.notes, long);
  assert.ok(received.target > 5000 && received.target < 32000);
  assert.match((await communication.readMemory(alias, { profileId: "owner" })).notes, /^## Décisions/);
  const history = await communication.memoryHistory(alias, { profileId: "owner" });
  assert.ok(history.versions.some((version) => version.reason === "compact"));
});

test("note rejected because memory is full: compaction, then note added", async (t) => {
  const { memory, communication } = await fixture(t);
  await communication.writeMemory(alias, { text: "x".repeat(31_990) }, { profileId: "owner" });
  memory.compactor = async () => "Résumé court de la mémoire de l'agent, décisions conservées. ".repeat(10);
  const state = await communication.writeMemory(alias, { text: "Nouvelle décision importante", append: true }, { profileId: "owner" });
  assert.match(state.notes, /^Résumé court/);
  assert.match(state.notes, /Nouvelle décision importante$/);
});

test("compaction: a note added during the summary is kept", async (t) => {
  const { memory, communication } = await fixture(t);
  const long = Array.from({ length: 200 }, (_, index) => `- Point ${index} à garder pour la suite du projet.`).join("\n");
  await communication.writeMemory(alias, { text: long }, { profileId: "owner" });
  memory.compactor = async () => {
    await communication.writeMemory(alias, { text: "Note arrivée pendant le résumé", append: true }, { profileId: "owner" });
    return "Résumé des points à garder pour la suite du projet. ".repeat(12);
  };
  const result = await communication.compactMemory(alias, { profileId: "owner" });
  assert.equal(result.compacted, true);
  const notes = (await communication.readMemory(alias, { profileId: "owner" })).notes;
  assert.match(notes, /^Résumé des points/);
  assert.match(notes, /Note arrivée pendant le résumé$/);
});

test("full memory with no summary possible: the note goes through, the oldest are archived", async (t) => {
  const { memory, communication } = await fixture(t);
  await communication.writeMemory(alias, { text: Array.from({ length: 40 }, (_, i) => `Ancienne note ${i} ${"x".repeat(780)}`).join("\n\n") }, { profileId: "owner" });
  memory.compactor = async () => "";
  const state = await communication.writeMemory(alias, { text: `Nouvelle décision importante ${"y".repeat(300)}`, append: true }, { profileId: "owner" });
  assert.match(state.notes, /Nouvelle décision importante y+$/);
  assert.ok(state.notes.length <= 32_000);
  assert.ok(!state.notes.includes("Ancienne note 0 "));
  assert.ok((await memory.listNotes((await communication.resolve(alias, { profileId: "owner" })).sessionId)).archived.some((item) => /Ancienne note 0 /.test(item.text)));
});

test("memory backups: manual deletion and automatic purge (30 max / 30 days)", async (t) => {
  const { communication } = await fixture(t);
  for (let i = 0; i < 34; i += 1) {
    await communication.writeMemory(alias, { text: `Version ${i}` }, { profileId: "owner" });
  }
  const { versions } = await communication.memoryHistory(alias, { profileId: "owner" });
  assert.equal(versions.length, 30);
  await communication.deleteMemoryVersion(alias, versions[0].id, { profileId: "owner" });
  const afterDelete = await communication.memoryHistory(alias, { profileId: "owner" });
  assert.equal(afterDelete.versions.length, 29);
  assert.ok(!afterDelete.versions.some((v) => v.id === versions[0].id));
});

test("daily backup ignores a truncated historical snapshot without discarding it", async (t) => {
  const { memory, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "Current notes" });
  const directory = path.join(memory.location(id, metadata).directory, "history");
  const damaged = path.join(directory, `${Date.now()}-0123456789abcdef.json`);
  await fs.writeFile(damaged, '{"id":');
  const now = new Date();
  for (let attempt = 0; attempt < 2; attempt += 1) await memory.backupDailyAll(now);
  const versions = (await memory.history(id)).filter((version) => version.reason === "daily");
  assert.equal(versions.length, 1);
  assert.equal((await memory.readVersion(id, versions[0].id)).notes, "Current notes");
  assert.equal(await fs.readFile(damaged, "utf8"), '{"id":');
});

test("the hourly backup reads each agent's history once a day", async (t) => {
  const { memory } = await fixture(t);
  await memory.writeNotes(id, { text: "Notes" });
  let reads = 0;
  const history = memory.history.bind(memory);
  memory.history = (...args) => { reads += 1; return history(...args); };
  for (const hour of ["08", "09", "10"]) await memory.backupDailyAll(new Date(`2026-11-06T${hour}:00:00Z`));
  assert.equal(reads, 1);
  await memory.backupDailyAll(new Date("2026-11-07T08:00:00Z"));
  assert.equal(reads, 2);
  assert.deepEqual((await history(id)).filter((version) => version.reason === "daily").map((version) => version.day).sort(), ["2026-11-06", "2026-11-07"]);
});

test("launch rules stay short: procedures live in each CLI's help, the prompt keeps one-line pointers", async (t) => {
  const { memory, metadata } = await fixture(t);
  const { instructions } = await memory.prepare(id, metadata);
  const rules = instructions.slice(0, instructions.indexOf("<noyau_memory_data>"));
  assert.ok(rules.length < 3000, `launch rules are ${rules.length} characters`);
  for (const pointer of [/noyau-browser\.mjs.*help/, /noyau-file\.mjs" put/, /chrome --wait/, /chrome --release/, /--engine-strict/, /```copy/, /```html-preview/, /Never enter a password/]) assert.match(rules, pointer);
});
