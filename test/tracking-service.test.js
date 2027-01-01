// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TrackingService } from "../apps/server/tracking-service.js";

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tracking-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, service: new TrackingService({ dir }) };
}

test("reports are confined files or https links", async (t) => {
  const { service } = await fixture(t);
  const report = await service.addReport("p1", "audit", { title: "Audit", fileName: "../../audit.html", content: Buffer.from("<h1>Audit</h1>").toString("base64") }, { agentId: "a1" });
  assert.match(report.file, /^[0-9a-f]{6}-audit\.html$/);
  assert.equal((await service.get("p1", "audit")).agentId, "a1");
  const served = await service.reportFile("p1", "audit", report.file);
  assert.equal(path.dirname(served.file), service.filesDir("p1", "audit"));
  await assert.rejects(service.reportFile("p1", "audit", "../audit.json"));
  await assert.rejects(service.addReport("p1", "audit", { title: "x", fileName: "run.sh", content: "aGk=" }), /html, pdf/);
  await assert.rejects(service.addReport("p1", "audit", { title: "x", url: "http://a.b" }), /https/);
  await assert.rejects(service.set("p1", "../evil", {}), /Invalid/i);
  await assert.rejects(service.list("../p1"), /Invalid/i);
  await service.removeReport("p1", "audit", report.id);
  await assert.rejects(fs.stat(served.file));
});
