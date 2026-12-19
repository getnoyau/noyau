// SPDX-License-Identifier: AGPL-3.0-only
import os from "node:os";
import { jsonWriteStats } from "../json-file.js";
import { lastCrash, scrubPrivate } from "../observability.js";
import { pendingStoreWrites } from "../session-store.js";
import { createRouter } from "./router.js";

// Client error reporting and admin-only server health diagnostics.
export function healthRoutes({
  appVersion,
  backgroundTasks,
  clientErrors,
  crashFile,
  dataDir,
  engineUpdates,
  healthMonitor,
  isAdminRequest,
  machineMemory,
  root,
}) {
  const router = createRouter();

  router.post("/api/client-log", (request, response) => {
    const accepted = clientErrors.record(request.profile.id, request.body || {});
    response.status(accepted ? 204 : 429).end();
  });

  router.get("/api/health", async (request, response) => {
    // Declared before the agent policy: an admin's agent token must not read machine diagnostics either.
    if (request.agentSessionId) {
      return response.status(403).json({
        error: "This action requires a signed-in person and is not available to agents.",
        code: "person-only",
      });
    }
    if (!isAdminRequest(request)) {
      return response.status(403).json({ error: "Administrators only." });
    }
    const writes = { json: jsonWriteStats(), stores: pendingStoreWrites() };
    const background = backgroundTasks.list();
    response.json(scrubPrivate({
      version: appVersion,
      ...healthMonitor.snapshot(),
      machine: await machineMemory(request.profile.id),
      writes,
      background,
      queues: {
        pendingWrites: writes.json.inFlight + writes.stores,
        failedWrites: writes.json.failures,
        backgroundFailing: background.filter((task) => task.failures > 0).length,
      },
      engines: engineUpdates.list().map(({ engine, label, installed, latest, available, updating, error, checkedAt }) => ({
        engine,
        label,
        installed,
        latest,
        available,
        updating,
        error,
        checkedAt,
      })),
      clientErrors: clientErrors.recent(),
      lastCrash: await lastCrash(crashFile),
    }, { paths: [dataDir, root, os.homedir()] }));
  });

  return router;
}
