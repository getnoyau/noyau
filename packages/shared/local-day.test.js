// SPDX-License-Identifier: AGPL-3.0-only
process.env.TZ = "Europe/Paris";
import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { localDay } from "./local-day.js";
import { scratchDirectory } from "../../apps/server/thread-organization.js";

const AFTER_MIDNIGHT = new Date("2026-03-09T23:30:00Z"); // March 10, 00:30 in Paris

test("local day, not the UTC day, just after midnight", () => {
  assert.equal(localDay(AFTER_MIDNIGHT), "2026-03-10");
});

test("thread without project: the draft folder carries the local date", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "local-day-"));
  const folder = await scratchDirectory(dir, "Idée", AFTER_MIDNIGHT, () => 0.5);
  assert.match(path.basename(folder), /^2026-03-10-idee-/);
  await fs.rm(dir, { recursive: true, force: true });
});
