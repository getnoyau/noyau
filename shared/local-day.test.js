// SPDX-License-Identifier: AGPL-3.0-only
process.env.TZ = "Europe/Paris";
import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { localDay } from "./local-day.js";
import { FinanceService } from "../server/finance-service.js";
import { scratchDirectory } from "../server/thread-organization.js";

const AFTER_MIDNIGHT = new Date("2026-03-09T23:30:00Z"); // 10 mars, 00 h 30 à Paris

test("jour local, pas le jour UTC, juste après minuit", () => {
  assert.equal(localDay(AFTER_MIDNIGHT), "2026-03-10");
});

test("finances : une charge sans date commence aujourd'hui, heure locale", async () => {
  const data = {};
  const store = { get: (id) => data[id] || null, all: () => data, set: async (id, v) => { data[id] = v; }, setMany: async (e) => { for (const [id, v] of e) data[id] = v; }, remove: async (id) => { delete data[id]; } };
  const service = new FinanceService({ store, now: () => AFTER_MIDNIGHT });
  const rule = await service.addRecurring({ description: "Loyer", amount: 800 });
  assert.equal(rule.startDate, "2026-03-10");
});

test("fil sans projet : le dossier brouillon porte la date locale", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "local-day-"));
  const folder = await scratchDirectory(dir, "Idée", AFTER_MIDNIGHT, () => 0.5);
  assert.match(path.basename(folder), /^2026-03-10-idee-/);
  await fs.rm(dir, { recursive: true, force: true });
});
