// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PlaybookService } from "./playbooks.js";

const t = (en) => ({ en, fr: en, es: en, de: en });
const BOOK = {
  id: "ck", title: t("Checkpoints"), settings: [],
  steps: [
    { id: "a", kind: "auto", title: t("Make A"), detect: { files: ["a.txt"] } },
    { id: "b", kind: "auto", needs: ["a"], title: t("Make B"), detect: { files: ["b.txt"] } },
    { id: "c", kind: "auto", needs: ["b"], check: "text", optional: true, title: t("Write C") },
    { id: "d", kind: "auto", check: "proof", needs: ["c"], title: t("Publish D") },
    { id: "e", kind: "founder", needs: ["d"], title: t("Founder E") },
  ],
};

async function fixture(extraDeps = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-checkpoints-"));
  await fs.mkdir(path.join(dir, "catalog")); await fs.mkdir(path.join(dir, "repo"));
  await fs.writeFile(path.join(dir, "catalog", "ck.json"), JSON.stringify(BOOK));
  const clock = { at: 1_000_000 };
  const told = [], stuck = [], asked = [];
  const deps = {
    project: () => ({ rootPath: path.join(dir, "repo") }), vaultNames: async () => ({ entries: [] }),
    sendAgent: async (_profile, id, message) => { told.push({ id, message }); }, notifyStuck: (_run, info) => stuck.push(info), notifyQuestion: (_run, question) => asked.push(question),
    checkUrl: async () => true, ...extraDeps,
  };
  const service = new PlaybookService({ file: path.join(dir, "p.json"), catalogDir: path.join(dir, "catalog"), deps, now: () => clock.at });
  await service.load();
  const { run } = await service.apply("me", "p1", "ck", {});
  const live = service.store.get(run.id);
  Object.assign(live, { launchedAt: clock.at, agentIds: { worker: "ag1" } });
  const write = (name) => fs.writeFile(path.join(dir, "repo", name), "x");
  const remove = (name) => fs.rm(path.join(dir, "repo", name), { force: true });
  return { dir, service, live, clock, told, stuck, asked, write, remove, end: () => fs.rm(dir, { recursive: true, force: true }) };
}

test("an agent closes a step only with a proof that holds", async () => {
  const urls = new Set(["https://ok.test/page"]);
  const f = await fixture({ checkUrl: async (url) => urls.has(url) });
  try {
    await f.write("a.txt"); await f.write("b.txt");
    await f.service.checkpoint(f.live, { startup: true });
    const close = (step, extra) => f.service.setStep("p1", f.live.id, step, { state: "done", by: "agent", ...extra });
    // A step with a text check wants words; a step that asks for a proof wants something verifiable.
    await assert.rejects(close("c"), /say in a few words/);
    assert.equal((await close("c", { note: "C written" })).steps.find((step) => step.id === "c").state, "done");
    await assert.rejects(close("d", { proof: "done, trust me" }), /needs a proof that can be checked/);
    await assert.rejects(close("d", { proof: "https://down.test/x" }), /does not answer/);
    await assert.rejects(close("d", { proof: "file:missing.md" }), /does not exist in the project/);
    await assert.rejects(close("d", { proof: "vault:NOPE" }), /vault entry NOPE is missing/);
    await assert.rejects(close("d", { proof: "file:../escape.md" }), /does not exist/);
    const view = await close("d", { proof: "https://ok.test/page" });
    assert.deepEqual(view.steps.find((step) => step.id === "d").proof, { kind: "url", value: "https://ok.test/page" });
    // A step with its own check ignores words: its check decides.
    await f.remove("a.txt");
    await assert.rejects(close("a", { note: "done" }), /its check does not pass yet: none of the files exists/);
  } finally { await f.end(); }
});

test("a step that waits for the founder's approval is never closed by its check alone", async () => {
  const f = await fixture();
  try {
    f.service.book("ck").steps.push({ id: "g", kind: "auto", gate: "approve", title: t("Gated"), detect: { files: ["g.txt"] } });
    f.live.steps.g = { state: "todo", by: null, at: null, note: "" };
    await f.write("g.txt");
    await f.service.checkpoint(f.live, { startup: true });
    assert.equal(f.live.steps.g.state, "todo", "the file exists, but the founder still approves");
    // The agent proves its part (the file exists) and the step goes to the founder, not to done.
    const view = await f.service.setStep("p1", f.live.id, "g", { state: "done", by: "agent" });
    assert.equal(view.steps.find((step) => step.id === "g").state, "waiting");
  } finally { await f.end(); }
});
