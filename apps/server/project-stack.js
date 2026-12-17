// SPDX-License-Identifier: AGPL-3.0-only
// Stack detection and guardrail packs for project creation (starter packs).
import fs from "node:fs/promises";
import path from "node:path";
import { PERMISSION_PRESETS, SECRET_MODES, finishRules } from "../../packages/shared/agent-guardrails.js";
import { REVIEW_MODES } from "./task-review.js";

const NODE_SCRIPT_COMMANDS = ["lint", "typecheck", "check"];

async function readText(dir, name) {
  try {
    return await fs.readFile(path.join(dir, name), "utf8");
  } catch {
    return null;
  }
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Stacks found at the root of `dir` and the finish rules they suggest.
 * Returns { stacks: ["node", "php", "python", "go", "rust"], finishRules }.
 */
export async function detectProjectStack(dir) {
  const [packageText, composerText, pyproject, goMod, cargo, phpunit] = await Promise.all(
    ["package.json", "composer.json", "pyproject.toml", "go.mod", "Cargo.toml", "phpunit.xml"].map((name) => readText(dir, name)),
  );
  const stacks = [];
  const commands = [];
  let tests = false;
  let build = false;
  if (packageText !== null) {
    stacks.push("node");
    const scripts = parseJson(packageText)?.scripts || {};
    tests = typeof scripts.test === "string";
    build = typeof scripts.build === "string";
    for (const name of NODE_SCRIPT_COMMANDS) if (typeof scripts[name] === "string") commands.push(`npm run ${name}`);
  }
  if (composerText !== null) {
    stacks.push("php");
    const scripts = parseJson(composerText)?.scripts || {};
    if (scripts.test) commands.push("composer test");
    else if (phpunit !== null) commands.push("vendor/bin/phpunit");
  }
  if (pyproject !== null) {
    stacks.push("python");
    if (/\bruff\b/.test(pyproject)) commands.push("ruff check .");
    if (/\bpytest\b/.test(pyproject)) commands.push("pytest -q");
  }
  if (goMod !== null) {
    stacks.push("go");
    commands.push("go vet ./...", "go test ./...");
  }
  if (cargo !== null) {
    stacks.push("rust");
    commands.push("cargo test --quiet");
  }
  return { stacks, finishRules: finishRules({ tests, build, version: false, commands }) };
}

/**
 * Project body fields for a guardrail pack, to merge into a project create or PATCH body.
 * Unknown values are left out so the project defaults apply.
 */
export function guardrailPack({ preset, secrets, rules, review } = {}) {
  const body = {};
  if (PERMISSION_PRESETS.includes(preset)) body.permissionPreset = preset;
  if (SECRET_MODES.includes(secrets)) body.agentSecrets = secrets;
  if (rules && typeof rules === "object") body.finishRules = finishRules(rules);
  if (REVIEW_MODES.includes(review)) body.taskReview = { mode: review };
  return body;
}
