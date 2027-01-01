// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ProjectFacts } from "./project-facts.js";

const agent = { profileId: "owner", agentId: "noyau-agent-a", name: "Atlas", sessionId: "noyau-agent-a" };
const visitor = { profileId: "other", agentId: "noyau-agent-b", name: "Orbit" };
const person = { profileId: "owner", isPerson: true };

async function fixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-facts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-25T10:00:00Z") };
  const make = () => new ProjectFacts({ root, now: () => clock.now, ...options });
  return { root, clock, facts: make(), make };
}

test("an agent cannot lift, reword or time-limit a constraint: a person decides, on the request they read", async (t) => {
  const { facts } = await fixture(t);
  const { fact } = await facts.set("p1", { key: "deploy.approval", text: "No deployment without the founder.", kind: "constraint" }, agent);
  assert.equal((await facts.archive("p1", fact.id, agent)).request.action, "archive");
  assert.ok((await facts.set("p1", { key: "deploy.approval", text: "Deploy freely." }, agent)).request);
  assert.ok((await facts.set("p1", { key: "deploy.approval", text: "No deployment without the founder.", kind: "state" }, agent)).request);
  assert.ok((await facts.set("p1", { key: "deploy.approval", text: "No deployment without the founder.", days: 1 }, agent)).request);
  assert.equal((await facts.list("p1", "owner"))[0].text, "No deployment without the founder.");
  const [{ request }] = await facts.requests("p1", "owner");
  await assert.rejects(facts.decide("p1", fact.id, true, agent, request.at), { publicCode: "memory-person-only" });
  await assert.rejects(facts.decide("p1", fact.id, true, person, "2020-01-01"), { publicCode: "memory-request-changed" });
  await facts.decide("p1", fact.id, false, person, request.at);
  assert.equal((await facts.requests("p1", "owner")).length, 0);
  await facts.archive("p1", fact.id, agent);
  await facts.decide("p1", fact.id, true, person, (await facts.requests("p1", "owner"))[0].request.at);
  assert.equal((await facts.list("p1", "owner")).length, 0);
});

test("a private fact stays invisible to other profiles, in lists, search, reads and errors", async (t) => {
  const { facts } = await fixture(t);
  const { fact } = await facts.set("p1", { key: "client.name", text: "The client is Acme.", visibility: "private" }, agent);
  assert.equal((await facts.list("p1", "other")).length, 0);
  assert.equal((await facts.list("p1", null)).length, 0);
  assert.equal((await facts.search("p1", "client Acme", "other")).length, 0);
  assert.equal(await facts.get("p1", fact.id, "other"), null);
  await assert.rejects(facts.archive("p1", fact.id, visitor), { publicCode: "memory-fact-not-found" });
  const same = await facts.set("p1", { key: "client.name", text: "The client is Acme." }, visitor);
  assert.deepEqual([same.replaced, same.similar], [null, []], "writing the same thing reveals nothing");
  assert.equal((await facts.list("p1", "owner")).length, 2);
});

test("concurrent writes all land, and a damaged file falls back to the previous copy", async (t) => {
  const { facts, make, root } = await fixture(t);
  await Promise.all(Array.from({ length: 12 }, (_, index) => facts.set("p1", { key: `key${index}`, text: `Text ${index}` }, agent)));
  assert.equal((await make().list("p1", "owner")).length, 12);
  await fs.writeFile(path.join(root, "p1.json"), '{"facts":[');
  assert.equal((await make().list("p1", "owner")).length, 11);
});
