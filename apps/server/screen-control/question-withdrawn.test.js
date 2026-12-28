// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { PlaybookService } from "../playbooks.js";
import { createWaitingAlerts } from "./waiting-alerts.js";

const t = (en) => ({ en, fr: en, es: en, de: en });
const BOOK = { id: "ask", title: t("Ask"), settings: [], steps: [{ id: "a", kind: "auto", title: t("Make A"), detect: { files: ["a.txt"] } }] };

test("a withdrawn playbook question ends its alert: notification taken back, nothing brought forward", async (context) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-withdrawn-"));
  context.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, "catalog"));
  await fs.writeFile(path.join(dir, "catalog", "ask.json"), JSON.stringify(BOOK));

  const log = [];
  const alerts = createWaitingAlerts({
    screenControl: { get: () => ({ controller: "agent", driver: null }), pendingRequests: () => [] },
    notifier: { notify: async (message) => { log.push(`posted ${message.key}`); return { ok: true }; }, dismiss: async (key) => { log.push(`dismissed ${key}`); }, open: async () => { log.push("opened"); }, idleMs: async () => 60_000 },
    inboxNotify: async () => ({ devices: 0 }), nameOf: () => "Atlas", ownerIsLooking: () => false, localOrigin: () => "http://localhost:4242", isEnabled: () => true,
    raiseDelayMs: 60, watchMs: 5,
  });
  context.after(() => alerts.close());

  const service = new PlaybookService({
    file: path.join(dir, "playbooks.json"), catalogDir: path.join(dir, "catalog"),
    deps: { project: () => ({ rootPath: dir }), vaultNames: async () => ({ entries: [] }), notifyQuestion: (_run, question) => { void alerts.question("agent-1", question, "/?view=playbooks"); } },
  });
  await service.load();
  const { run } = await service.apply("me", "p1", "ask", {});
  const { question } = await service.ask("p1", run.id, { question: "Which one?", agentId: "agent-1" });
  await pause(20);
  assert.deepEqual(log, [`posted question:${question.id}`]);

  await service.withdraw("p1", run.id, question.id);
  await pause(120);
  assert.deepEqual(log, [`posted question:${question.id}`, `dismissed question:${question.id}`]);
});
