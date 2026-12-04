// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EngineCatalog } from "../apps/server/engine-catalog.js";

test("Codex never launched: empty model list, no error", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "catalog-"));
  try {
    const result = await new EngineCatalog({ home }).load("codex");
    assert.deepEqual(result.models, []);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
