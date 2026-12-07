// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createDemoRouter } from "./demo-mode.js";
import { setDemoScene, TALK_CYCLE_MS, REPAIR_START_MS, REPAIR_DONE_MS } from "./map-demo.js";

const T0 = Date.parse("2026-11-26T12:00:00Z");

function clockRouter() {
  let now = T0;
  const route = createDemoRouter(undefined, () => now);
  return { route, at: (ms) => { now = T0 + ms; } };
}

test("\"talk\" scene: question, answer, delegated review then return, replayed in a loop", (t) => {
  t.after(() => setDemoScene(null));
  const { route, at } = clockRouter();
  const before = route("GET", "/api/map/exchanges?project=all").exchanges.length;
  setDemoScene("talk", T0);
  at(TALK_CYCLE_MS - 1);
  const first = route("GET", "/api/map/exchanges?project=all").exchanges.slice(before);
  assert.deepEqual(first.map((item) => `${item.from}>${item.to}`), [
    "Articles de lancement>API publique v2",
    "API publique v2>Articles de lancement",
    "API publique v2>Tests de bout en bout",
    "Tests de bout en bout>API publique v2",
  ]);
  // The question carries the agent's answer, as in the real exchange log.
  assert.equal(first[0].reply, first[1].text);
  at(TALK_CYCLE_MS * 2 - 1);
  const second = route("GET", "/api/map/exchanges?project=all").exchanges.slice(before);
  assert.equal(second.length, 8);
  assert.equal(new Set(second.map((item) => item.id)).size, 8);
  // Filtre par projet du destinataire, comme le serveur.
  assert.ok(route("GET", "/api/map/exchanges?project=lumen").exchanges.every((item) => item.projectId === "lumen"));
});

test("\"machine\" scene: the service goes down, the founder writes to the agent, it turns green again", (t) => {
  t.after(() => setDemoScene(null));
  const { route, at } = clockRouter();
  const worker = (map) => map.nodes.find((node) => node.id === "ext:worker");
  const pilot = (map) => map.links.find((link) => link.source === "founder" && link.target === "agent:demo-atlas-checkout");
  const calm = route("GET", "/api/map?project=atlas");
  assert.equal(worker(calm).status, "ok");
  // No made-up link: no agent linked to a service, "drives" only from a module to a unit.
  const types = new Map(calm.nodes.map((node) => [node.id, node.type]));
  assert.ok(calm.links.every((link) => !(types.get(link.source) === "agent" && ["service", "timer", "cron"].includes(types.get(link.target)))));
  assert.ok(calm.links.filter((link) => link.kind === "controls").every((link) => types.get(link.source) === "module"));
  assert.ok(calm.links.filter((link) => link.kind === "triggers").every((link) => types.get(link.source) === "timer"));

  setDemoScene("machine", T0);
  let map = route("GET", "/api/map?project=atlas");
  assert.equal(worker(map).status, "err");
  assert.equal(map.kpis.errors, 1);
  assert.equal(pilot(map).live, false);
  const broken = route("GET", "/api/map/node?project=atlas&node=ext%3Aworker");
  assert.equal(broken.node.status, "err");
  assert.ok(broken.errors.some((line) => line.text.includes("SMTP_PORT")));

  at(REPAIR_START_MS);
  map = route("GET", "/api/map?project=atlas");
  assert.equal(worker(map).status, "err");
  assert.equal(pilot(map).live, true);

  at(REPAIR_DONE_MS);
  map = route("GET", "/api/map?project=atlas");
  assert.equal(worker(map).status, "ok");
  assert.equal(map.kpis.errors, 0);
  const fixed = route("GET", "/api/map/node?project=atlas&node=ext%3Aworker");
  assert.ok(fixed.logs.some((line) => line.text.includes("Started atlas-mailer.service")));

  setDemoScene(null);
  assert.equal(worker(route("GET", "/api/map?project=atlas")).status, "ok");
});
