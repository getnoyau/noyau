// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { detectProjectStack, guardrailPack } from "./project-stack.js";

async function withFiles(files, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-stack-"));
  try {
    for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, name), text);
    return await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("a Node project suggests its tests, build and lint scripts", async () => {
  const result = await withFiles({ "package.json": JSON.stringify({ scripts: { test: "node --test", build: "vite build", lint: "eslint ." } }) }, detectProjectStack);
  assert.deepEqual(result, { stacks: ["node"], finishRules: { tests: true, build: true, version: false, commands: ["npm run lint"] } });
});

test("PHP, Python, Go and Rust projects suggest their usual checks", async () => {
  const result = await withFiles({
    "composer.json": JSON.stringify({ scripts: { test: "phpunit" } }),
    "pyproject.toml": "[tool.ruff]\n[tool.pytest.ini_options]\n",
    "go.mod": "module example.com/app\n",
    "Cargo.toml": "[package]\nname = \"app\"\n",
  }, detectProjectStack);
  assert.deepEqual(result.stacks, ["php", "python", "go", "rust"]);
  assert.deepEqual(result.finishRules.commands, ["composer test", "ruff check .", "pytest -q", "go vet ./...", "go test ./...", "cargo test --quiet"]);
  assert.equal(result.finishRules.tests, false);
});

test("an empty folder or a broken package.json gives no rule", async () => {
  assert.deepEqual(await withFiles({}, detectProjectStack), { stacks: [], finishRules: { tests: false, build: false, version: false, commands: [] } });
  const broken = await withFiles({ "package.json": "{" }, detectProjectStack);
  assert.deepEqual(broken.finishRules.commands, []);
});

test("a guardrail pack keeps only valid project fields", () => {
  assert.deepEqual(guardrailPack({ preset: "safe", secrets: "ask", rules: { tests: true, commands: ["npm run lint\nrm"] }, review: "main" }), {
    permissionPreset: "safe",
    agentSecrets: "ask",
    finishRules: { tests: true, build: false, version: false, commands: ["npm run lint rm"] },
    taskReview: { mode: "main" },
  });
  assert.deepEqual(guardrailPack({ preset: "yolo", secrets: "maybe", review: "always" }), {});
});
