// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { suggestAgentDescription } from "./agent-description.js";

test("suggestAgentDescription uses the matching heuristics", async () => {
  const shellDesc = await suggestAgentDescription({ name: "Laptop", assistant: "shell" });
  assert.match(shellDesc, /shell terminal/i);

  const scraperDesc = await suggestAgentDescription({ name: "Orbit Scraper", assistant: "claude", projectName: "Orbit" });
  assert.match(scraperDesc, /scraping/i);
  assert.match(scraperDesc, /Orbit/);

  const canvaDesc = await suggestAgentDescription({ name: "Canva", assistant: "codex" });
  assert.match(canvaDesc, /visuals|graphic/);

  const noyauDesc = await suggestAgentDescription({ name: "Noyau", assistant: "antigravity", cwd: "/srv/projects/noyau" });
  assert.match(noyauDesc, /Noyau/);
});

test("suggestAgentDescription uses the fallback when there is no keyword", async () => {
  const desc = await suggestAgentDescription({ name: "Agent Inconnu", assistant: "codex", projectName: "SuperApp" });
  assert.equal(desc, "Development and maintenance of the SuperApp project.");
});

test("suggestAgentDescription calls the LLM when available", async () => {
  const mockLlm = {
    async chat() {
      return "Supervision globale et monitoring des flux.";
    }
  };
  const desc = await suggestAgentDescription({ name: "Surveillance", assistant: "codex", localLlm: mockLlm });
  assert.equal(desc, "Supervision globale et monitoring des flux.");
});
