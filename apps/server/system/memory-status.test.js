// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { memoryStatus, topConsumers } from "./memory-status.js";

const guardAt = (state) => ({ level: async () => state });

test("consumers rank RAM and swap together, once per process", () => {
  const swapped = { pid: 2, name: "node", agentName: "Shop", rssMb: 100, swapMb: 1500, command: "node --token=secret" };
  const consumers = topConsumers({ topMemory: [{ pid: 1, name: "llama-server", rssMb: 900 }, { ...swapped }], topSwap: [swapped] });
  assert.deepEqual(consumers, [
    { name: "node", agentName: "Shop", memoryMb: 100, swapMb: 1500 },
    { name: "llama-server", agentName: null, memoryMb: 900, swapMb: 0 },
  ], "command lines stay out");
  assert.deepEqual(topConsumers(), []);
});

test("processes are read only under pressure; a slow or failing reading keeps the warning", async () => {
  let reads = 0;
  const readResources = async () => { reads += 1; return { topMemory: [{ pid: 1, name: "a", rssMb: 10 }] }; };
  const calm = await memoryStatus({ memoryGuard: guardAt({ level: "ok", availableMb: 9000, totalMb: 16_000, swapUsedRatio: 0.1 }), readResources });
  assert.deepEqual([calm.level, calm.swapUsedPercent, calm.consumers, reads], ["ok", 10, [], 0]);
  const tight = { level: "tight", availableMb: 2000, totalMb: 16_000, swapUsedRatio: 0.654 };
  assert.deepEqual(await memoryStatus({ memoryGuard: guardAt(tight), readResources }), { level: "tight", availableMb: 2000, totalMb: 16_000, swapUsedPercent: 65, consumers: [{ name: "a", agentName: null, memoryMb: 10, swapMb: 0 }] });
  const failing = async () => { throw new Error("no /proc"); };
  for (const broken of [failing, () => new Promise(() => {})]) {
    assert.deepEqual((await memoryStatus({ memoryGuard: guardAt(tight), readResources: broken, timeoutMs: 5 })).consumers, []);
  }
  const unknown = await memoryStatus({ memoryGuard: guardAt({ level: "ok" }), readResources });
  assert.equal(unknown.totalMb, null, "monitoring off");
});
