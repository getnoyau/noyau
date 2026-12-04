// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { assistantItems, resourceSummary, runnerCommand, runnerState, secondsLeft, shareCommand, SHARE_APPS } from "./runner-assistant.js";

const blender = SHARE_APPS.find((item) => item.app === "blender");
const ollama = SHARE_APPS.find((item) => item.app === "ollama");

test("commande de partage adaptée au système du runner", () => {
  assert.equal(shareCommand(ollama, "linux"), 'node ~/.local/share/noyau-runner/noyau-runner.mjs share tcp ollama 127.0.0.1:11434 --protocol http --app ollama --label "Ollama"');
  assert.match(shareCommand(blender, "darwin"), /^node "\$HOME\/Library\/Application Support\/noyau-runner\/bin\/noyau-runner\.mjs" share mcp blender --app blender --label "Blender" -- uvx blender-mcp$/);
  assert.equal(runnerCommand("win32").shell, "powershell");
  assert.match(shareCommand(ollama, "win32"), /LOCALAPPDATA\\noyau-runner\\noyau-runner\.mjs" share tcp/);
});

test("assistant : logiciels lancés d'abord, déjà partagés à la fin, prérequis signalés", () => {
  const items = assistantItems({
    detected: [{ app: "ollama", running: true, installed: true }, { app: "blender", running: false, installed: true }],
    resources: [{ id: "lmstudio", app: "lmstudio", kind: "tcp" }],
  });
  assert.deepEqual(items.slice(0, 2).map((item) => [item.app, item.state]), [["ollama", "running"], ["blender", "installed"]]);
  assert.equal(items.at(-1).app, "lmstudio");
  assert.equal(items.at(-1).shared, true);
  assert.equal(items.find((item) => item.app === "blender").missing, "uvx");
  assert.equal(assistantItems({ detected: [{ app: "uvx", installed: true }] }).find((item) => item.app === "blender").missing, null);
});

test("état, résumé des ressources et compte à rebours", () => {
  assert.equal(runnerState({ online: true }).tone, "online");
  assert.equal(runnerState({ online: false }).tone, "never");
  assert.equal(runnerState({ online: false, lastSeenAt: 1000 }, 61_000).since, 60_000);
  assert.deepEqual(resourceSummary({ id: "o", kind: "tcp", protocol: "http" }, { endpoints: { o: "127.0.0.1:4100" } }), { type: "HTTP", where: "127.0.0.1:4100" });
  assert.deepEqual(resourceSummary({ id: "b", kind: "mcp-stdio" }, { mcp: {} }), { type: "MCP", where: null });
  assert.equal(secondsLeft(10_500, 1000), 10);
  assert.equal(secondsLeft(0, 1000), 0);
});
