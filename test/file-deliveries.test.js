// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readFileDeliveries, recordFileDelivery } from "../apps/server/file-deliveries.js";

test("keeps the latest delivery of each existing file and hides other projects", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "deliveries-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [projectId, name] of [["a", "one.pdf"], ["b", "two.pdf"]]) {
    await fs.mkdir(path.join(dir, "project-files", projectId), { recursive: true });
    await fs.writeFile(path.join(dir, "project-files", projectId, name), "x");
  }
  await recordFileDelivery(dir, "agent-1", { projectId: "a", name: "one.pdf", at: "2026-01-01T00:00:00.000Z" });
  await recordFileDelivery(dir, "agent-1", { projectId: "a", name: "gone.pdf", at: "2026-01-01T00:00:01.000Z" });
  await recordFileDelivery(dir, "agent-1", { projectId: "b", name: "two.pdf", at: "2026-01-01T00:00:02.000Z" });
  await recordFileDelivery(dir, "agent-1", { projectId: "a", name: "one.pdf", at: "2026-01-01T00:00:03.000Z" });
  assert.deepEqual((await readFileDeliveries(dir, "agent-1")).map((entry) => [entry.name, entry.at.slice(-6)]), [["two.pdf", "2.000Z"], ["one.pdf", "3.000Z"]]);
  assert.deepEqual((await readFileDeliveries(dir, "agent-1", { allowProject: (id) => id === "a" })).map((entry) => entry.name), ["one.pdf"]);
  assert.deepEqual(await readFileDeliveries(dir, "../evil"), []);
  assert.deepEqual(await readFileDeliveries(dir, "unknown"), []);
});
