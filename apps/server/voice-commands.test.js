// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { bestMatch, hasWakeWord, parseCommand, parseDictationNavigation } from "./voice-commands.js";

const agents = [
  { id: "noyau-codex-1", name: "Orbit" },
  { id: "noyau-codex-2", name: "Atlas" },
  { id: "noyau-claude-3", name: "Nimbus" },
];

test("the wake word opens the command and is not confused with an isolated word", () => {
  assert.equal(hasWakeWord("noyau ouvre l'agent orbit"), true);
  assert.equal(hasWakeWord("ouvre les todos"), false);
  assert.equal(parseCommand("Noyau, ouvre l'agent Orbit", { agents }).name, "Orbit");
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

const real = {
  agents: ["Kinvote", "Nimbus", "Vector Craft", "Orbit Scraper", "Atlas", "Page Builder", "Testeur"].map((name, index) => ({ id: `agent-${index}`, name })),
  projects: ["Site vitrine", "Boutique"].map((name, index) => ({ id: `project-${index}`, name })),
};

// Left: what people said or what Vosk wrote when these commands were read to it. Right: what must happen.
const HEARD = [
  ["sur l'onglet noyau va sur la vue de l'agent keen vote", "open-agent", "Kinvote"],
  ["switch à la conversation avec l'agent keen vote", "open-agent", "Kinvote"],
  ["noyau ouvre l'agent coin vote", "open-agent", "Kinvote"],
  ["sur l'onglet noyau va sur l'agent coin vod", "open-agent", "Kinvote"],
  ["noyau switch sur keen vote", "open-agent", "Kinvote"],
  ["noyau switch vers l'agent coin vote", "open-agent", "Kinvote"],
  ["noyau passe à la conversation avec coin vote", "open-agent", "Kinvote"],
  ["passe à la conversation de l'agent coin vote", "open-agent", "Kinvote"],
  ["ouvre la conversation avec coin vote", "open-agent", "Kinvote"],
  ["noyau ouvre la conversation de vector kraft", "open-agent", "Vector Craft"],
  ["noyau parle à coin vote", "open-agent", "Kinvote"],
  ["noyau montre-moi l'agent vector kraft", "open-agent", "Vector Craft"],
  ["noyau ouvre la jambe orbite scrapper", "open-agent", "Orbit Scraper"],
  ["noyau ouvre la jambe robbie scrapper", "open-agent", "Orbit Scraper"],
  ["noyau est-ce que tu peux ouvrir l'agent atlas s'il te plaît", "open-agent", "Atlas"],
  ["bon alors noyau euh va sur atlas", "open-agent", "Atlas"],
  ["noyau ouvre page builder", "open-agent", "Page Builder"],
  ["noyau ouvre le projet site vitrines", "open-project", "Site vitrine"],
  ["noyau ouvre l'agent boutique", "open-project", "Boutique"],
  ["noyau dit à l'agent qu'un vote de relancer les tests", "send-agent", "Kinvote"],
  ["noyau dit à l'agent coin vote de relancer les tests", "send-agent", "Kinvote"],
  ["noyau relance l'agent vector kraft", "restart", "Vector Craft"],
  ["noyau couple sont", "mute", undefined],
];
for (const [heard, action, name] of HEARD) {
  test(`heard "${heard}": ${action} ${name || ""}`, () => {
    const command = parseCommand(heard, real);
    assert.deepEqual([command?.action, command?.name], [action, name]);
    if (action === "send-agent") assert.equal(command.text, "relancer les tests");
  });
}

test("a sentence about something else does nothing, and an agent is only acted on when its name is clear", () => {
  for (const heard of ["je pense que le noyau du problème est ailleurs", "noyau ouvre la porte du garage", "noyau raconte une histoire", "noyau relance l'agent tort kraft de travers"]) {
    assert.equal(parseCommand(heard, real)?.action, "unknown", heard);
  }
  for (const heard of ["il faudrait que je rappelle le comptable demain matin", "relance la machine à café", "parle à ta mère", "passe à la boulangerie", "affiche un peu de respect", "montre à ta sœur", "montre à ta soeur", "dis à pierre de venir manger"]) {
    assert.equal(parseCommand(heard, real), null, heard);
  }
  assert.equal(parseCommand("noyau vide la conversation de nino", real).action, "unknown");
});

test("what was not understood is given back whole", () => {
  assert.equal(parseCommand("sur l'onglet noyau ouvre machin truc", real).heard, "sur l'onglet noyau ouvre machin truc");
});

const mains = [{ id: "noyau-claude-9", name: "Noyau" }, ...agents];
const projects = [{ id: "p1", name: "Harbor" }];
const nav = (text) => parseDictationNavigation(text, { agents: mains, projects });

test("while dictating, called or unambiguous navigation phrases open the target", () => {
  for (const phrase of ["Noyau, ouvre la conversation Noyau", "ouvre Noyau", "va sur Noyau", "Noyau, Noyau", "la conversation Noyau", "Noyau, la conversation Noyau", "l'agent Noyau", "open the Noyau conversation", "Noyau, go to agent Noyau", "open Noyau"]) {
    assert.equal(nav(phrase)?.action, "open-agent", phrase);
    assert.equal(nav(phrase)?.id, "noyau-claude-9", phrase);
  }
  assert.equal(nav("le projet Harbor")?.action, "open-project");
  assert.equal(nav("Noyau, va sur Harbor")?.action, "open-project");
  assert.equal(nav("ouvre l'agent Atlas")?.id, "noyau-codex-2");
});

test("while dictating, everything else stays dictation", () => {
  for (const phrase of [
    "Noyau", "bonjour tout le monde", "ouvre la porte", "il faut ouvrir la conversation Noyau demain matin avec toute l'équipe",
    "I will open the project plan tomorrow with the whole team", "la conversation était longue", "je pense que Noyau est bien", "va sur la plage",
  ]) assert.equal(nav(phrase), null, phrase);
});

test("what belongs to a project or an agent is not the project or the agent itself", () => {
  const projects = [{ id: "p1", name: "Harbor" }, { id: "p2", name: "Plan de Paris" }];
  assert.equal(parseCommand("affiche-moi les ventes de Harbor", { projects }), null);
  assert.equal(parseCommand("Noyau, affiche les ventes du projet Harbor", { projects }).action, "unknown");
  assert.equal(parseCommand("affiche la page du projet Harbor", { projects }).id, "p1");
  // The linking word is in the name, misheard or not.
  assert.equal(parseCommand("ouvre plan de Paris", { projects }).id, "p2");
  assert.equal(parseCommand("ouvre plane de Paris", { projects }).id, "p2");
});
