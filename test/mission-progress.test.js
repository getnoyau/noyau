// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { featureStatus, MAX_FEATURES, progressCounts, removeFeature, renderProgress, upsertFeature } from "../apps/server/mission-progress.js";
import { acceptanceCriteria, specPrompt, transitionSpec } from "../apps/server/spec-state.js";
import { TrackingService } from "../apps/server/tracking-service.js";

test("feature statuses accept the usual aliases", () => {
  assert.equal(featureStatus("en cours"), "inProgress");
  assert.equal(featureStatus("WIP"), "inProgress");
  assert.equal(featureStatus("passing"), "done");
  assert.equal(featureStatus("bloqué"), "blocked");
  assert.equal(featureStatus("maybe"), null);
});

test("a feature is created, then updated by id or exact title, and done needs a proof", () => {
  let { features, feature, created } = upsertFeature([], "Export CSV");
  assert.equal(created, true);
  assert.equal(feature.status, "planned");
  assert.deepEqual(feature.proof, {});

  assert.throws(() => upsertFeature(features, "export csv", { status: "done" }), /needs a proof/);
  assert.throws(() => upsertFeature(features, "export csv", { status: "done", commit: "not-a-sha" }), /git hash/);
  assert.throws(() => upsertFeature(features, "export csv", { status: "shipped" }), /Unknown status/);

  ({ features, feature, created } = upsertFeature(features, "EXPORT CSV", { status: "done", commit: "ABCDEF1234", test: "test/export.test.js" }));
  assert.equal(created, false);
  assert.equal(features.length, 1);
  assert.deepEqual(feature.proof, { test: "test/export.test.js", commit: "abcdef1234" });

  // Clearing one proof keeps the others; an id addresses the same feature.
  ({ feature } = upsertFeature(features, `#${feature.id}`, { test: "" }));
  assert.deepEqual(feature.proof, { commit: "abcdef1234" });
  assert.equal(feature.status, "done");

  const counts = progressCounts([...features, ...upsertFeature([], "Import").features]);
  assert.deepEqual(counts, { planned: 1, inProgress: 0, done: 1, blocked: 0, total: 2 });

  const removed = removeFeature(features, feature.id);
  assert.equal(removed.features.length, 0);
  assert.throws(() => removeFeature([], "ghost"), /not found/);
});

test("the feature list is capped", () => {
  let features = [];
  for (let index = 0; index < MAX_FEATURES; index += 1) features = upsertFeature(features, `F${index}`).features;
  assert.throws(() => upsertFeature(features, "one more"), /Maximum/);
  assert.equal(upsertFeature(features, "F3", { status: "doing" }).feature.status, "inProgress");
});

test("progress renders one line per feature with its proof and the spec state", () => {
  const { features } = upsertFeature(upsertFeature([], "Login").features, "Logout", { status: "done", capture: "logout.png" });
  const text = renderProgress([{ id: "auth", title: "Auth", features, spec: { status: "approved", version: 2, text: "x" } }, { id: "empty", title: "Empty", features: [] }]);
  assert.match(text, /^### Auth \(board auth\) · 1\/2 done/);
  assert.match(text, /Spec version 2: approved/);
  assert.match(text, /- \[planned\] Login \(#[0-9a-f]{6}\)/);
  assert.match(text, /- \[done\] Logout \(#[0-9a-f]{6}\) · capture logout\.png/);
  assert.doesNotMatch(text, /Empty/);
  assert.match(renderProgress([{ id: "auth", title: "Auth", features }], { limit: 20 }), /\[…\]$/);
});

test("spec state machine: submit, approve with edits, reject, start, resubmit", () => {
  assert.throws(() => transitionSpec(null, "approve"), /No spec/);
  assert.throws(() => transitionSpec(null, "submit", { text: "  " }), /empty/);
  assert.throws(() => transitionSpec(null, "launch"), /Unknown spec event/);

  const pending = transitionSpec(null, "submit", { text: "# Goal\nShip", by: "Builder" }, { now: "2026-12-17T10:00:00.000Z" });
  assert.equal(pending.status, "pending");
  assert.equal(pending.version, 1);
  assert.equal(pending.submittedBy, "Builder");
  assert.throws(() => transitionSpec(pending, "start"), (error) => error.statusCode === 409 && /pending: cannot start/.test(error.message));

  const approved = transitionSpec(pending, "approve", { text: "# Goal\nShip it", by: "Founder", note: "Keep it small" });
  assert.equal(approved.status, "approved");
  assert.equal(approved.text, "# Goal\nShip it");
  assert.equal(approved.edited, true);
  assert.equal(approved.note, "Keep it small");
  assert.throws(() => transitionSpec(approved, "reject"), /approved: cannot reject/);

  const unchanged = transitionSpec(pending, "approve", { text: pending.text });
  assert.equal(unchanged.edited, false);

  const started = transitionSpec(approved, "start", { sessionId: "noyau-claude-1" });
  assert.equal(started.status, "started");
  assert.equal(started.sessionId, "noyau-claude-1");
  assert.throws(() => transitionSpec(started, "start"), /started: cannot start/);

  const rejected = transitionSpec(transitionSpec(started, "submit", { text: "v2" }), "reject", { note: "Too big" });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.version, 2);
  assert.equal(transitionSpec(rejected, "submit", { text: "v3" }).version, 3);
});

test("acceptance criteria are read from their section only", () => {
  const spec = "# Goal\n- not a criterion\n\n## Acceptance criteria\n- [ ] Exports CSV\n2. Imports CSV\n* Works offline\n\n## Out of scope\n- PDF";
  assert.deepEqual(acceptanceCriteria(spec), ["Exports CSV", "Imports CSV", "Works offline"]);
  assert.deepEqual(acceptanceCriteria("# Goal\n- a"), []);
  const prompt = specPrompt({ spec: { version: 1, text: spec, edited: true, note: "" }, board: { id: "csv", title: "CSV" }, boardCommand: "/x/noyau-board.mjs" });
  assert.match(prompt, /fresh session/);
  assert.match(prompt, /edited by the founder/);
  assert.match(prompt, /progress csv set/);
  assert.match(prompt, /<approved_spec>\n# Goal/);
});

test("tracking boards hold progress and specs; approval seeds features from the criteria", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-progress-"));
  const service = new TrackingService({ dir });
  try {
    const spec = await service.submitSpec("p1", "csv", { text: "# Goal\nCSV\n## Acceptance criteria\n- Export\n- Import", agentId: "noyau-agent-a", agentName: "Builder" });
    assert.equal(spec.status, "pending");
    let { boards, specs } = await service.list("p1");
    assert.equal(boards[0].agentId, "noyau-agent-a");
    assert.deepEqual(boards[0].spec, { status: "pending", version: 1 });
    assert.equal(specs[0].boardId, "csv");
    assert.deepEqual(await service.counts("p1"), { boards: 1, waiting: 1 });

    const { spec: approved, board } = await service.decideSpec("p1", "csv", { decision: "approve", by: "Founder" });
    assert.equal(approved.status, "approved");
    assert.equal(board.agentId, "noyau-agent-a");
    assert.deepEqual((await service.get("p1", "csv")).features.map((feature) => feature.title), ["Export", "Import"]);
    await assert.rejects(service.decideSpec("p1", "csv", { decision: "approve" }), /approved: cannot approve/);
    await assert.rejects(service.decideSpec("p1", "csv", { decision: "maybe" }), /approve or reject/);
    assert.equal((await service.markSpecStarted("p1", "csv", { sessionId: "s1" })).status, "started");

    const result = await service.setFeature("p1", "csv", "export", { status: "done", commit: "1234567" });
    assert.equal(result.created, false);
    assert.deepEqual(result.progress, { planned: 1, inProgress: 0, done: 1, blocked: 0, total: 2 });
    ({ boards, specs } = await service.list("p1"));
    assert.equal(boards[0].progress.done, 1);
    assert.equal(specs.length, 0);
    await service.removeFeature("p1", "csv", "import");
    await assert.rejects(service.setFeature("p1", "nope", "x"), /not found/);

    // Another agent's board stays out of this agent's context.
    await service.set("p1", "other", { agentId: "noyau-agent-b" });
    await service.setFeature("p1", "other", "Other");
    const mine = await service.progressOf("p1", ["noyau-agent-a", "noyau-claude-a"]);
    assert.deepEqual(mine.map((entry) => entry.id), ["csv"]);
    assert.deepEqual(await service.progressOf("p1", []), []);
    assert.deepEqual(await service.progressOf("../p1", ["noyau-agent-a"]), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
