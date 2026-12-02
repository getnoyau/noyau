// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClaudeQuotaService } from "./claude-quota.js";

test("a throttled usage request preserves the last real quota and timestamp", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "claude-quota-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "credentials.json");
  await fs.writeFile(file, JSON.stringify({ claudeAiOauth: { accessToken: "fake" } }));
  const previous = { source: "usage-live", updatedAt: "2026-01-01T00:00:00Z", fiveHour: { remainingPercent: 65 } };
  let stored = previous;
  const service = new ClaudeQuotaService({ credentialsFile: file, store: { get: () => stored, set: async (_key, value) => { stored = value; } }, fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.deepEqual(await service.refresh(), previous);
  assert.deepEqual(stored, previous);
  stored = null;
  assert.equal(await service.refresh(), null);
});
