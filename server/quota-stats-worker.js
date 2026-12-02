// SPDX-License-Identifier: AGPL-3.0-only
import { parentPort, workerData } from "node:worker_threads";
import { QuotaStatsScanner } from "./quota-stats.js";

// Thread dédié: le premier scan lit plusieurs Go, la boucle d'événements du serveur ne doit jamais le sentir.
const scanner = new QuotaStatsScanner(workerData);
const loaded = scanner.load().catch((error) => console.warn(`[quota-stats] lecture de l'état: ${error.message}`));

parentPort.on("message", async ({ id, type, payload }) => {
  try {
    await loaded;
    const result = type === "scan" ? await scanner.scan() : type === "models" ? scanner.models(payload) : scanner.query(payload);
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
