// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { WorkspaceFiles, mentionModels } from "./composer-mentions.js";

test("fichiers listés par git, mis en cache, classés", async () => {
  let calls = 0;
  const files = new WorkspaceFiles({ run: async (command) => { calls += 1; assert.equal(command, "git"); return { stdout: "src/main.jsx\0server/index.js\0src/main.jsx\0" }; } });
  assert.deepEqual(await files.search("/repo", "main"), ["src/main.jsx"]);
  assert.deepEqual(await files.list("/repo"), ["src/main.jsx", "server/index.js"]);
  assert.equal(calls, 1);
});

test("hors dépôt git : rg --files", async () => {
  const files = new WorkspaceFiles({ run: async (command) => { if (command === "git") throw new Error("not a git repository"); return { stdout: "notes.md\0" }; } });
  assert.deepEqual(await files.list("/dossier"), ["notes.md"]);
  assert.deepEqual(await files.list(""), []);
});

test("modèles de chaque moteur, un moteur en panne n'empêche pas les autres", async () => {
  const catalog = { options: async (engine) => { if (engine === "codex") throw new Error("absent"); return engine === "claude" ? { models: [{ id: "claude-opus-5-5", label: "Opus 5.5" }] } : { models: [] }; } };
  const providers = { list: () => [{ id: "opencode", label: "OpenCode", installed: true }, { id: "absent", installed: false }] };
  const models = await mentionModels({ catalog, providers });
  assert.deepEqual(models, [{ engine: "claude", engineLabel: "Claude", id: "claude-opus-5-5", label: "Opus 5.5" }]);
});
