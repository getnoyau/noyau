// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { paneAgentState } from "../apps/server/agent-status.js";
import { parsePanePrompt } from "../apps/server/pane-prompt.js";

const BRIDGE = fileURLToPath(new URL("../apps/server/acp-bridge.mjs", import.meta.url));
const AGENT = fileURLToPath(new URL("../e2e/fake-acp-agent.mjs", import.meta.url));
const strip = (text) => text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

function launch(dir, state, extra = [], env = {}) {
  const child = spawn(process.execPath, [BRIDGE, "--state", state, ...extra, "--", process.execPath, AGENT], { cwd: dir, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const closed = new Promise((resolve) => child.once("close", resolve));
  const stop = () => { child.kill("SIGTERM"); return closed; };
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { output += chunk; });
  const until = async (pattern, count = 1, timeout = 8000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if ((strip(output).match(new RegExp(pattern.source, "g")) || []).length >= count) return strip(output);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error(`expected ${pattern} ×${count}, screen:\n${strip(output)}`);
  };
  return { child, until, write: (text) => child.stdin.write(text), screen: () => strip(output), stop };
}

test("bridge runs a full turn in yolo mode, keeps usage and resumes the session", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-acp-run-"));
  const state = path.join(dir, ".state", "agent.json");
  const first = launch(dir, state, ["--yolo", "--model", "fast", "--prompt", "écris bonjour"]);
  t.after(first.stop);
  const screen = await first.until(/── acp · ready/, 2);
  assert.match(screen, /Faux ACP 0\.1\.0/);
  assert.match(screen, /écho : écris bonjour/);
  assert.match(screen, /allowed: Écrire out\.txt/);
  assert.match(screen, /lecture hors dossier permise/);
  assert.match(screen, /contexte 75 % restant · 0\.01 USD/);
  assert.equal(await fs.readFile(path.join(dir, "out.txt"), "utf8"), "écris bonjour");
  assert.equal(paneAgentState(screen.split("\n").slice(-3).join("\n")), "available");
  const saved = JSON.parse(await fs.readFile(state, "utf8"));
  assert.match(saved.sessionId, /^sess-1-/);
  assert.equal(saved.usage.totalTokens, 50);
  assert.equal((await fs.stat(state)).mode & 0o777, 0o600);
  first.write("premier\r");
  await first.until(/écho : premier/);
  await first.stop();
  const second = launch(dir, state, ["--resume"]);
  t.after(second.stop);
  const resumed = await second.until(/── acp · ready/);
  assert.match(resumed, /historique repris/);
  assert.match(resumed, new RegExp(`session ${saved.sessionId.slice(0, 8)}`));
  second.write("\x1b[200~ligne 1\nligne 2\x1b[201~\r");
  await second.until(/écho : ligne 1\nligne 2/);
  await second.stop();
});

test("bridge asks before a tool without yolo and keeps reads inside the folder", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-acp-ask-"));
  const bridge = launch(dir, path.join(dir, "state.json"));
  t.after(bridge.stop);
  await bridge.until(/── acp · ready/);
  bridge.write("écris non\r");
  const menu = await bridge.until(/enter to select · esc to cancel/);
  const prompt = parsePanePrompt(menu);
  assert.deepEqual(prompt.options.map((option) => option.label), ["Autoriser une fois", "Refuser"]);
  bridge.write("\x1b[B\r");
  const done = await bridge.until(/── acp · ready/, 2);
  assert.match(done, /Refuser: Écrire out\.txt/);
  assert.match(done, /lecture hors dossier refusée/);
  await assert.rejects(fs.stat(path.join(dir, "out.txt")));
  await bridge.stop();
});
