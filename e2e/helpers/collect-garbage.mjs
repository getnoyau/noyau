// SPDX-License-Identifier: AGPL-3.0-only
import v8 from "node:v8";
import vm from "node:vm";

const EVERY_MS = 10_000;

/**
 * Collects a Playwright worker's garbage regularly. With memory to spare Node lets it pile up: a worker that holds 60 MB grew to 450 MB,
 * and eight of them took 3 GB of the test machine, down to the point where pages crashed (docs/merge-queue.md).
 */
export function collectGarbageInWorkers(env = process.env, everyMs = EVERY_MS) {
  if (env.TEST_WORKER_INDEX === undefined) return null;
  v8.setFlagsFromString("--expose-gc");
  const collect = vm.runInNewContext("gc");
  return setInterval(collect, everyMs).unref();
}
