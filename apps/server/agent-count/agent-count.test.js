// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentDecision, decisionSentence } from "./decision.js";
import { filesWritten, placesInText, placesOfFiles } from "./places.js";
import { roomForOneMore } from "./room.js";
import { AgentCountTrial } from "./trial.js";
import { createAgentCountTrial } from "./trial-wiring.js";

const quota = { isAvailable: true, isKnown: true, isRunningOut: false, resetsAt: null, workingOnEngine: 1 };
const room = { isMemoryHigh: false, hasMemoryForOne: true, isProcessorFull: false, quota };
const agent = (id, more = {}) => ({ id, name: `Agent ${id}`, engine: "claude", isWorking: false, isVisible: true, isWritable: true, places: [], ...more });
const decide = (request, agents, more = {}) => agentDecision({ request: { places: [], ...request }, agents, room: { ...room, ...more } });
const tmpFolder = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-count-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

test("a request starts at once, waits for the agent on the same files, and never for an agent on something else", () => {
  const busy = agent("a", { isWorking: true, places: ["web/phone/"] });
  assert.deepEqual(decide({ places: ["web/phone/"] }, [busy, agent("b")]), { action: "wait", reason: "places", afterId: "a" });
  assert.deepEqual(decide({ agentId: "a", places: ["server/mail/"] }, [busy, agent("b")]), { action: "start", agentId: "b" });
  assert.deepEqual(decide({ agentId: "a" }, [busy, agent("b")]), { action: "wait", reason: "sameAgent", afterId: "a" });
  assert.deepEqual(decide({}, [busy]), { action: "start", agentId: null });
  assert.deepEqual(decide({ places: ["web/phone/"] }, [agent("b"), agent("c", { places: ["web/phone/"] })]), { action: "start", agentId: "c" });
});

test("one more agent needs memory, processor and quota; the first one and the person's choice only need quota", () => {
  const busy = [agent("a", { isWorking: true })];
  const short = { isMemoryHigh: true, hasMemoryForOne: false };
  assert.equal(decide({}, busy, short).reason, "memory");
  assert.equal(decide({}, busy, { isProcessorFull: true }).reason, "processor");
  assert.equal(decide({}, busy, { quota: { ...quota, isKnown: false } }).reason, "quotaUnread");
  assert.equal(decide({}, [], short).action, "start");
  assert.deepEqual(decide({ isPersonChoice: true }, busy, short), { action: "start", agentId: null, isOneByOne: true });
  assert.equal(decide({ isPersonChoice: true }, [], { quota: { ...quota, isAvailable: false } }).reason, "quota");
});

test("an agent the author cannot see or write to gets nothing, and is neither named nor hinted at", () => {
  const hidden = agent("h", { name: "Secret merger", isVisible: false, isWritable: false, places: ["web/phone/"] });
  const agents = [{ ...hidden, isWorking: true }];
  const decision = decide({ agentId: "h", places: ["web/phone/"] }, agents);
  assert.deepEqual(decision, { action: "wait", reason: "hidden" });
  assert.equal(decisionSentence(decision, agents), "It starts when its turn comes.");
  const readOnly = agent("r", { isWritable: false, places: ["web/phone/"] });
  assert.deepEqual(decide({ agentId: "r", places: ["web/phone/"] }, [readOnly, hidden]), { action: "start", agentId: null });
});

test("room: the heaviest agent must fit, and an unread or nearly used quota is told apart from a good one", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  const claude = (remainingPercent) => ({ claude: { updatedAt: new Date(now).toISOString(), fiveHour: { remainingPercent, resetsAt: "2027-01-01T14:30:00Z" } } });
  const read = (more) => roomForOneMore({ memory: { availableMb: 6000, level: "ok" }, largestAgentMb: 1000, loadAvg: 1, cores: 8, quotas: claude(90), engine: "claude", workingOnEngine: 1, now, ...more });
  assert.equal(read({}).hasMemoryForOne, true);
  assert.equal(read({ largestAgentMb: 4000 }).hasMemoryForOne, false);
  assert.equal(read({}).quota.isRunningOut, false);
  assert.equal(read({ quotas: claude(50) }).quota.isRunningOut, true);
  assert.equal(read({ quotas: claude(5) }).quota.isAvailable, false);
  assert.equal(read({ quotas: {} }).quota.isKnown, false);
});

test("places are the finest folder, or the file itself where folders are nested", async (t) => {
  const root = await tmpFolder(t);
  await fs.mkdir(path.join(root, "server/mail"), { recursive: true });
  for (const file of ["server/index.js", "server/mail/send.js"]) await fs.writeFile(path.join(root, file), "");
  assert.deepEqual(await placesInText(root, "Fix server/mail/send.js and server/index.js in server/, not feat/other or ../x/y.js"), ["server/mail/", "server/index.js"]);
  const copy = path.join(root, ".trees/one");
  await fs.mkdir(path.join(copy, "server/mail"), { recursive: true });
  await fs.writeFile(path.join(copy, "server/mail/new.js"), "");
  assert.deepEqual(await placesOfFiles({ root, roots: [root, copy], cwd: copy, files: ["server/mail/send.js", `${root}/server/index.js`, "/etc/hosts"] }), ["server/mail/", "server/index.js"]);
  const commands = [`cd ${copy} && cat > server/mail/new.js <<'E'`, "grep -n x server/index.js 2>/dev/null", "node server/mail/send.js > server/index.js", `sed -i '' s/a/b/ ${copy}/server/index.js`];
  assert.deepEqual(await filesWritten([root, copy], commands), ["server/mail/new.js", "server/index.js"]);
});

test("the trial notes a request once its work is done, drops what was not one, and keeps no word of it", async (t) => {
  const root = await tmpFolder(t);
  const file = path.join(root, "trial.json");
  let nowMs = 1_000_000, isWorking = false, work = { places: ["web/phone/"], hasCommitted: false };
  const trial = new AgentCountTrial({
    file, rootOf: () => root, roomFor: async () => room, turnEndedAt: () => 0, now: () => nowMs, workOf: async () => work,
    agentsOf: async () => [agent("a", { isWorking })],
  });
  const send = async () => {
    trial.observe({ kind: "message", projectId: "p", profileId: null, callerSessionId: "boss", engine: "claude", agentId: "a", text: "Rename the confidential button" })("a");
    await trial.chain;
  };
  await send();
  assert.equal(trial.notes, null, "nothing is noted where the trial was not turned on");

  await fs.writeFile(file, "{}");
  await trial.start();
  await send();
  await send();
  assert.equal(trial.notes.open.length, 1, "more words to the same agent are the same request");
  isWorking = true; nowMs += 10 * 60_000;
  await trial.sweep();
  assert.equal(trial.notes.open.length, 1);
  isWorking = false;
  await trial.sweep();
  work = { places: [], hasCommitted: false };
  await send();
  nowMs += 10 * 60_000;
  await trial.sweep();
  const saved = await fs.readFile(file, "utf8");
  assert.doesNotMatch(saved, /confidential|Rename/);
  const { done, open } = JSON.parse(saved);
  assert.equal(open.length, 0);
  assert.equal(done.length, 1);
  assert.deepEqual([done[0].sentence, done[0].editedPlaces], ["Agent a starts on it now.", ["web/phone/"]]);
});

test("what an agent changed is read from its own conversation, and other accounts' agents stay hidden", async (t) => {
  const root = await tmpFolder(t);
  await fs.mkdir(path.join(root, "web/phone"), { recursive: true });
  const transcript = path.join(root, "a.jsonl");
  const call = (id, file, at) => JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { content: [{ type: "tool_use", id, name: "Edit", input: { file_path: path.join(root, file), old_string: "a", new_string: "b" } }] } });
  await fs.writeFile(transcript, `${call("1", "web/old.js", Date.now() - 86_400_000)}\n${call("2", "web/phone/menu.js", Date.now())}\n`);
  const sessions = { a: { projectId: "p", assistant: "claude", cwd: root }, b: { projectId: "p", assistant: "claude", cwd: root, creatorId: "a" } };
  const trial = createAgentCountTrial({
    file: path.join(root, "trial.json"), projects: { get: () => ({ rootPath: root }) }, store: { get: (id) => sessions[id], all: () => sessions },
    sessionVisible: (_profile, id) => id === "a", sessionWritable: (_profile, id) => id === "a", transcriptFile: async (entry) => (entry === sessions.a ? transcript : null),
    agentCommunication: { list: async () => Object.keys(sessions).map((id) => ({ sessionId: id, name: id, projectId: "p", assistant: "claude", status: "working" })) },
  });
  const [first, second] = await trial.deps.agentsOf("p", "someone");
  assert.deepEqual([first.places, first.isLead, first.isVisible], [["web/phone/"], true, true]);
  assert.deepEqual([second.places, second.isVisible, second.isWritable], [[], false, false]);
});
