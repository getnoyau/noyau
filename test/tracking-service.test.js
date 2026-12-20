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

test("a KPI keeps its note and its previous value, so the Reports tab shows the change", async (t) => {
  const { service } = await fixture(t);
  await service.setKpi("p1", "audience", { label: "Visits", value: "1200", note: "7 d" }, { agentId: "a1", agentName: "Marketing" });
  const [first] = (await service.get("p1", "audience")).kpis;
  assert.deepEqual({ ...first, updatedAt: undefined }, { label: "Visits", value: "1200", note: "7 d", updatedAt: undefined });
  await service.setKpi("p1", "audience", { label: "visits", value: "1300" });
  // The same value again is not a change.
  await service.setKpi("p1", "audience", { label: "Visits", value: "1300", note: "30 d" });
  const { kpis: [kpi], agentId } = await service.get("p1", "audience");
  assert.equal(agentId, "a1");
  assert.deepEqual({ ...kpi, changedAt: undefined, updatedAt: undefined }, { label: "Visits", value: "1300", note: "30 d", previous: "1200", changedAt: undefined, updatedAt: undefined });
  assert.ok(Date.parse(kpi.updatedAt) >= Date.parse(kpi.changedAt));
  // The history holds each change once, and only the Reports tab receives it.
  const { boards: [{ kpis: [tracked] }] } = await service.reports("p1");
  assert.deepEqual(tracked.history.map((point) => point.value), ["1200", "1300"]);
  await assert.rejects(service.setKpi("p1", "audience", { label: " " }), /label required/);
  await service.setKpi("p1", "audience", { label: "VISITS", remove: true });
  assert.deepEqual((await service.get("p1", "audience")).kpis, []);
  await assert.rejects(service.setKpi("p1", "nope", { label: "Visits", remove: true }), /not found/);
});

test("a full board refuses a new KPI instead of dropping it", async (t) => {
  const { service } = await fixture(t);
  for (let index = 0; index < 40; index += 1) await service.setKpi("p1", "audience", { label: `K${index}`, value: "1" });
  await assert.rejects(service.setKpi("p1", "audience", { label: "one more", value: "1" }), /Maximum 40 KPIs/);
  await service.setKpi("p1", "audience", { label: "K3", value: "2" });
});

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

test("the Reports tab and its counts follow every write, and leave out boards that only hold steps", async (t) => {
  const { service } = await fixture(t);
  assert.deepEqual(await service.counts("p1"), { kpis: 0, reports: 0, latestReportAt: null });
  await service.setFeature("p1", "launch", "Pricing page");
  assert.deepEqual(await service.counts("p1"), { kpis: 0, reports: 0, latestReportAt: null });
  await service.setKpi("p1", "audience", { label: "Visits", value: "12" });
  await service.addReport("p1", "audience", { title: "November", url: "https://example.com/november" });
  const counts = await service.counts("p1");
  assert.deepEqual({ ...counts, latestReportAt: null }, { kpis: 1, reports: 1, latestReportAt: null });
  assert.ok(Date.parse(counts.latestReportAt));
  const { boards } = await service.reports("p1");
  assert.deepEqual(boards.map((board) => board.id), ["audience"]);
  assert.equal(boards[0].reports[0].title, "November");
});

test("fields of older boards stay on disk after a write, and are no longer returned", async (t) => {
  const { dir, service } = await fixture(t);
  const item = { id: "a1b2c3", column: "waiting", title: "Pick a price", detail: "Three plans", decision: { value: "go" } };
  const spec = { status: "pending", version: 1, text: "# Goal" };
  await fs.mkdir(path.join(dir, "p1"));
  const file = path.join(dir, "p1", "launch.json");
  await fs.writeFile(file, JSON.stringify({ title: "Launch", agentId: "a1", items: [item], spec }));
  // Steps kept as items still count in the mission progress.
  assert.deepEqual((await service.list("p1")).boards[0].current, { title: "Pick a price", status: "waiting" });
  await service.setKpi("p1", "launch", { label: "Sign-ups", value: "3" });
  const stored = JSON.parse(await fs.readFile(file, "utf8"));
  assert.deepEqual(stored.items, [item]);
  assert.deepEqual(stored.spec, spec);
  assert.equal((await service.get("p1", "launch")).spec, undefined);
});
