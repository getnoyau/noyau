// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "./voice-commands.js";

const real = {
  agents: ["Kinvote", "Nimbus", "Vector Craft", "Orbit Scraper", "Atlas", "Page Builder", "Testeur"].map((name, index) => ({ id: `agent-${index}`, name })),
  projects: ["Site vitrine", "Boutique"].map((name, index) => ({ id: `project-${index}`, name })),
};

test("a sentence about something else does nothing, and an agent is only acted on when its name is clear", () => {
  for (const heard of ["je pense que le noyau du problème est ailleurs", "noyau ouvre la porte du garage", "noyau raconte une histoire", "noyau relance l'agent tort kraft de travers"]) {
    assert.equal(parseCommand(heard, real)?.action, "unknown", heard);
  }
  for (const heard of ["il faudrait que je rappelle le comptable demain matin", "relance la machine à café", "parle à ta mère", "passe à la boulangerie", "affiche un peu de respect", "montre à ta sœur", "montre à ta soeur", "dis à pierre de venir manger"]) {
    assert.equal(parseCommand(heard, real), null, heard);
  }
  assert.equal(parseCommand("noyau vide la conversation de nino", real).action, "unknown");
});

