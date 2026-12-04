// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { bestMatch, hasWakeWord, parseCommand, stripWake } from "./voice-commands.js";

const agents = [
  { id: "noyau-codex-1", name: "Orbit" },
  { id: "noyau-codex-2", name: "Atlas" },
  { id: "noyau-claude-3", name: "Nimbus" },
];

test("the wake word opens the command and is not confused with an isolated word", () => {
  assert.equal(hasWakeWord("noyau ouvre l'agent orbit"), true);
  assert.equal(hasWakeWord("ouvre les todos"), false);
  assert.deepEqual(stripWake("Noyau, ouvre l'agent Orbit"), { awake: true, rest: "ouvre l agent orbit" });
});

test("a badly transcribed proper name still finds its agent", () => {
  // Vosk renders "Orbit" as "orbite": the matching must hold.
  assert.equal(bestMatch("orbite", agents)?.name, "Orbit");
  assert.equal(bestMatch("at las", agents)?.name, "Atlas");
  assert.equal(bestMatch("nim bus", agents)?.name, "Nimbus");
  // An unrelated word must trigger nothing.
  assert.equal(bestMatch("température du salon", agents), null);
});

test("open commands target the right agent", () => {
  const command = parseCommand("noyau ouvre l'agent orbite", { agents });
  assert.equal(command.action, "open-agent");
  assert.equal(command.name, "Orbit");

  assert.equal(parseCommand("noyau affiche atlas", { agents }).name, "Atlas");
  assert.equal(parseCommand("noyau va sur les todos", { agents }).action, "view");
  assert.equal(parseCommand("noyau va sur les todos", { agents }).view, "todos");
  assert.equal(parseCommand("noyau budget", { agents }).view, "finances");
});

test("service commands are recognized", () => {
  assert.equal(parseCommand("noyau coupe le son").action, "mute");
  assert.equal(parseCommand("noyau remets le son").action, "unmute");
  assert.equal(parseCommand("noyau stop").action, "stop-listening");
  const dictation = parseCommand("noyau dicte relance les tests puis commit");
  assert.equal(dictation.action, "dictate");
  assert.equal(dictation.text, "relance les tests puis commit");
});

test("without a wake word, only a clear order goes through", () => {
  // A clear order to a known agent is enough: the call word becomes optional.
  assert.equal(parseCommand("ouvre l'agent orbit", { agents }).action, "open-agent");
  // A conversation that does not concern Noyau triggers nothing.
  assert.equal(parseCommand("orbit", { agents }), null);
  assert.equal(parseCommand("il faut que je rappelle le comptable demain", { agents }), null);
  assert.equal(parseCommand("arrete de raconter n importe quoi", { agents }), null);
  assert.equal(parseCommand("noyau").action, "wake");
  assert.equal(parseCommand("noyau ouvre la porte du garage", { agents }).action, "unknown");
});

test('"l\'agent" targets an agent, "le projet" targets a project', () => {
  const context = {
    agents: [{ id: "noyau-codex-1", name: "Orbit" }],
    projects: [{ id: "project-1", name: "Orbit" }],
  };
  assert.equal(parseCommand("noyau ouvre l'agent orbit", context).action, "open-agent");
  assert.equal(parseCommand("noyau ouvre le projet orbit", context).action, "open-project");
});

test("Noyau relays an order to an agent without opening its view", () => {
  const command = parseCommand("noyau dis a l'agent atlas de corriger la route de paiement", { agents });
  assert.equal(command.action, "send-agent");
  assert.equal(command.id, "noyau-codex-2");
  assert.equal(command.text, "corriger la route de paiement");
});

test("a running task is stopped by voice", () => {
  assert.equal(parseCommand("noyau arrete l'agent atlas", { agents }).action, "interrupt");
  assert.equal(parseCommand("noyau arrete l'agent atlas", { agents }).id, "noyau-codex-2");
  assert.equal(parseCommand("noyau annule sa tache", { agents }).id, null);
  assert.equal(parseCommand("noyau stop", { agents }).action, "stop-listening");
});

test("an agent view is shown as requested", () => {
  assert.equal(parseCommand("affiche la vue de l'agent atlas", { agents }).action, "open-agent");
  assert.equal(parseCommand("noyau affiche la page des todos", { agents }).view, "todos");
});

test("agent maintenance can also be requested by voice", () => {
  const compact = parseCommand("noyau compacte le contexte de atlas", { agents });
  assert.equal(compact.action, "optimize");
  assert.equal(compact.mode, "compact");
  assert.equal(compact.id, "noyau-codex-2");
  assert.equal(parseCommand("noyau vide la conversation de atlas", { agents }).mode, "clear");
  assert.equal(parseCommand("noyau relance l'agent atlas", { agents }).action, "restart");
});
