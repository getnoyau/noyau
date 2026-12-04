// SPDX-License-Identifier: AGPL-3.0-only
import { parentPort, workerData } from "node:worker_threads";
import { QuotaStatsScanner } from "./quota-stats.js";

// Dedicated thread: the first scan reads several GB, the server's event loop must never feel it.
const scanner = new QuotaStatsScanner(workerData);
const loaded = scanner.load().catch((error) => console.warn(`[quota-stats] reading state: ${error.message}`));

parentPort.on("message", async ({ id, type, payload }) => {
  try {
    await loaded;
    const result = type === "scan" ? await scanner.scan() : type === "models" ? scanner.models(payload) : scanner.query(payload);
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
