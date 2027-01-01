// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalizeCustomCommand } from "../apps/server/engine-registry.js";
import { EngineProviders } from "../apps/server/engine-providers.js";
import { TmuxController } from "../apps/server/tmux.js";

test("custom commands refuse shell syntax", () => {
  assert.deepEqual(normalizeCustomCommand({ command: "dsh", args: "--profile\nwork\n" }), { command: "dsh", args: ["--profile", "work"], label: "dsh" });
  assert.throws(() => normalizeCustomCommand({ command: "rm -rf /" }), /Invalid executable/);
  assert.throws(() => normalizeCustomCommand({ command: "a;b" }), /Invalid executable/);
  assert.throws(() => normalizeCustomCommand({ command: "ok", args: ["a\nb"] }), /Invalid arguments/);
});

async function fakeBinary(directory, name, script) {
  const file = path.join(directory, name);
  await fs.writeFile(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
}

test("detection skips installer shims and reads the login state passively", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-engines-"));
  const shims = path.join(home, "shims");
  const real = path.join(home, "real");
  await fs.mkdir(shims); await fs.mkdir(real);
  await fakeBinary(shims, "copilot", 'echo "GitHub Copilot CLI was not found. Run copilot to install it"');
  const copilot = await fakeBinary(real, "copilot", 'echo "1.0.4"');
  await fakeBinary(real, "grok", 'case "$1" in --version) echo "grok 0.9.1";; models) printf "You are logged in.\\n  * grok-4 (default)\\n";; esac');
  const providers = new EngineProviders({ home, env: { PATH: `${shims}:${real}` }, fetchLatest: async () => "9.9.9" });
  await providers.checkAll();
  const copilotView = providers.view("copilot");
  assert.equal(copilotView.binary, copilot);
  assert.equal(copilotView.version, "1.0.4");
  assert.equal(copilotView.available, true);
  assert.equal(copilotView.auth.state, "disconnected");
  assert.equal(providers.view("grok").auth.state, "connected");
  assert.equal(providers.view("opencode").installed, false);
  assert.equal(providers.view("custom").installed, true);
  assert.deepEqual((await providers.options("grok")).models.map((model) => model.id), ["grok-4"]);
  await fs.mkdir(path.join(home, ".copilot"));
  await fs.writeFile(path.join(home, ".copilot", "config.json"), '{"logged_in_users":[1]}');
  const env = { PATH: `${shims}:${real}`, GH_TOKEN: "secret-value" };
  const withToken = new EngineProviders({ home, env, fetchLatest: async () => null });
  await withToken.check("copilot");
  // The variable name only, never its value.
  assert.equal(withToken.view("copilot").auth.via, "variable GH_TOKEN");
  assert.equal(JSON.stringify(withToken.list()).includes("secret-value"), false);
});

test("install runs the registry command, never request text", async () => {
  const calls = [];
  const providers = new EngineProviders({ home: os.tmpdir(), env: { PATH: "/nonexistent" }, fetchLatest: async () => null, run: async (file, args) => { calls.push([path.basename(file), ...args]); return { stdout: "", stderr: "" }; } });
  await assert.rejects(providers.install("opencode"), /executable was not found on PATH/);
  assert.deepEqual(calls[0], ["npm", "install", "-g", "opencode-ai@latest"]);
  await assert.rejects(providers.install("custom"), /Unknown engine/);
});

test("tmux launches a registry engine with its detected binary, memory prompt and resume", async () => {
  const entries = {};
  const store = { get: (key) => entries[key], set: async (key, value) => { entries[key] = value; }, all: () => entries };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  controller.launchWindowMs = 0; // the watch of a launch would keep this file open for 15 s
  controller.engineBinary = (id) => (id === "gemini" ? "/opt/bin/gemini" : null);
  const created = await controller.create({ name: "G", assistant: "gemini", model: "gemini-2.5-pro", cwd: os.tmpdir(), prompt: "Bonjour", yolo: true });
  const launch = commands.find((args) => args[0] === "new-session");
  assert.deepEqual(launch.slice(launch.indexOf("/opt/bin/gemini")), ["/opt/bin/gemini", "--model", "gemini-2.5-pro", "--yolo", "--prompt-interactive", "Bonjour"]);
  assert.equal(created.yolo, true);
  commands.length = 0;
  await controller.restartAgent({ id: created.id, assistant: "gemini", model: null, cwd: os.tmpdir(), yolo: false });
  const respawn = commands.find((args) => args[0] === "respawn-pane");
  assert.deepEqual(respawn.slice(respawn.indexOf("/opt/bin/gemini")), ["/opt/bin/gemini", "--resume", "latest"]);
  // Restarted after a failed launch: the old error goes away and the new launch is watched.
  entries[created.id] = { ...entries[created.id], launchError: { engine: "gemini", message: "broken" } };
  const watched = [];
  controller.watchLaunch = (id) => { watched.push(id); };
  await controller.restartAgent({ id: created.id, assistant: "gemini", cwd: os.tmpdir() });
  assert.equal(entries[created.id].launchError, null);
  assert.deepEqual(watched, [created.id]);
  delete controller.watchLaunch;
  await assert.rejects(controller.create({ name: "O", assistant: "opencode", cwd: os.tmpdir() }), /OpenCode is not installed/);
  // No all-permissions mode in OpenCode: the agent is not marked yolo.
  controller.engineBinary = () => "/opt/bin/opencode";
  assert.equal((await controller.create({ name: "O", assistant: "opencode", cwd: os.tmpdir(), yolo: true })).yolo, false);
});
