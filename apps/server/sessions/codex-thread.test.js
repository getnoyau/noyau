// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { UsageService } from "../usage.js";
import { createCodexThreadKeeper } from "./codex-thread.js";

const ID = "noyau-codex-a";
const storeWith = (data) => ({ get: (id) => data[id] || null, set: async (id, value) => { data[id] = value; }, all: () => data });

test("the id is looked up once when something happens to an agent that lacks it, then never again", async () => {
  const data = { [ID]: { assistant: "codex" }, other: { assistant: "claude" } };
  let looks = 0, answer = null;
  const keeper = createCodexThreadKeeper({ store: storeWith(data), find: async () => { looks += 1; return answer; }, wait: async () => {} });
  await keeper.keep(ID);
  await keeper.keep("other");
  assert.deepEqual([looks, data[ID].threadId], [1, undefined]);
  answer = "thread-1";
  await Promise.all([keeper.keep(ID), keeper.keep(ID)]);
  await keeper.keep(ID);
  assert.deepEqual([looks, data[ID].threadId], [2, "thread-1"]);
});

test("a thread is an agent's own only when its processes hold that one alone, and no other agent has it", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-own-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const rollout = (id) => path.join(root, `rollout-2027-01-01T10-00-00-${id}.jsonl`);
  await fs.writeFile(rollout(ids[0]), `{"type":"session_meta","payload":{"source":"cli"}}\n`);
  await fs.writeFile(rollout(ids[1]), `{"type":"session_meta","payload":{"source":"cli"}}\n`);
  let held = [];
  const usage = new UsageService({ codexRoot: root });
  usage.processTree = async () => [1, 2];
  const own = () => usage.ownCodexThread(1, {}, async (pid) => (pid === 2 ? held.map(rollout) : []));
  assert.equal(await own(), null);
  held = [ids[0]];
  assert.equal(await own(), ids[0]);
  held = ids;
  assert.equal(await own(), null);
  const data = { [ID]: { assistant: "codex" }, b: { assistant: "codex", threadId: ids[0] } };
  const keeper = createCodexThreadKeeper({ store: storeWith(data), find: async () => ids[0], wait: async () => {} });
  await keeper.keep(ID);
  assert.equal(data[ID].threadId, undefined);
});
