// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { bootSimulator, listSimulators, stopSimulator } from "./device-simulators.js";

export function deviceSimulatorsRoutes({ isPrimary }) {
  const router = express.Router();
  router.use((request, response, next) => {
    if (!isPrimary(request)) return response.status(403).json({ error: "Administrators only." });
    next();
  });

  router.get("/", async (_request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await listSimulators()); } catch (error) { next(error); }
  });
  router.post("/boot", async (request, response, next) => {
    try { response.json(await bootSimulator(request.body || {})); } catch (error) { next(error); }
  });
  router.post("/stop", async (request, response, next) => {
    try { response.json(await stopSimulator(request.body || {})); } catch (error) { next(error); }
  });

  return router;
}
