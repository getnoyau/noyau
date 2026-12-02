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

test("scène « talk » : question, réponse, relecture déléguée puis retour, rejoués en boucle", (t) => {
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
  // La question porte la réponse de l'agent, comme dans le vrai journal des échanges.
  assert.equal(first[0].reply, first[1].text);
  at(TALK_CYCLE_MS * 2 - 1);
  const second = route("GET", "/api/map/exchanges?project=all").exchanges.slice(before);
  assert.equal(second.length, 8);
  assert.equal(new Set(second.map((item) => item.id)).size, 8);
  // Filtre par projet du destinataire, comme le serveur.
  assert.ok(route("GET", "/api/map/exchanges?project=lumen").exchanges.every((item) => item.projectId === "lumen"));
});

test("scène « machine » : le service tombe, le fondateur écrit à l'agent, il repasse au vert", (t) => {
  t.after(() => setDemoScene(null));
  const { route, at } = clockRouter();
  const worker = (map) => map.nodes.find((node) => node.id === "ext:worker");
  const pilot = (map) => map.links.find((link) => link.source === "founder" && link.target === "agent:demo-atlas-checkout");
  const calm = route("GET", "/api/map?project=atlas");
  assert.equal(worker(calm).status, "ok");
  // Aucun lien inventé : pas d'agent relié à un service, « pilote » seulement d'un module vers une unité.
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
