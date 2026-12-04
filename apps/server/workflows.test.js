// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WorkflowEngine, defineWorkflow } from "./workflows.js";

test("WorkflowEngine runs with checkpoints, human ask and resume without re-running a step", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-wf-"));
  try {
    const engine = new WorkflowEngine({ dataDir: tmp, workflowsDir: path.join(tmp, "defs") });
    await engine.init();
    let stepCalls = 0;
    engine.register(defineWorkflow("release", { version: 1 }, async (ctx, input) => {
      await ctx.title(`Release ${input.tag}`);
      const notes = await ctx.step("notes", async () => {
        stepCalls += 1;
        return `notes:${input.tag}`;
      });
      const ans = await ctx.ask("confirm", { title: "Publier ?", choices: ["Oui", "Non"] });
      return { notes, choice: ans.choice };
    }));

    const started = await engine.start("release", { input: { tag: "v1.0" }, key: "rel-1" });
    // Poll rather than sleep: under a loaded machine the run takes longer than any fixed delay to reach its question.
    for (let waited = 0; engine.getRun(started.id).status !== "waiting_human" && waited < 5000; waited += 10) await new Promise((r) => setTimeout(r, 10));
    const paused = engine.getRun(started.id);
    assert.equal(paused.status, "waiting_human");
    assert.equal(stepCalls, 1);

    const resumed = await engine.signal(started.id, { choice: "Oui" });
    assert.equal(resumed.status, "completed");
    assert.equal(stepCalls, 1);
    assert.deepEqual(resumed.result, { notes: "notes:v1.0", choice: "Oui" });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("WorkflowEngine: concurrent saves never interleave and always leave valid state", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-wf-"));
  try {
    const engine = new WorkflowEngine({ dataDir: tmp, workflowsDir: path.join(tmp, "defs") });
    await engine.init();
    const saves = Array.from({ length: 40 }, (_, index) => { engine.store[`k${index}`] = index; return engine.saveState(); });
    await Promise.all(saves);
    const files = await fs.readdir(path.dirname(engine.stateFile));
    assert.deepEqual(files.filter((name) => name.endsWith(".tmp")), [], "no temp file left behind");
    const saved = JSON.parse(await fs.readFile(engine.stateFile, "utf8"));
    assert.equal(saved.store.k39, 39);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
