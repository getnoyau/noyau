// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ENGINE_REGISTRY, GENERIC_ENGINES, engineEntry, fillTemplate, genericLaunchArgs, normalizeCustomCommand, parseModelList, publicEngine } from "../apps/server/engine-registry.js";
import { EngineProviders } from "../apps/server/engine-providers.js";
import { RESTRICTABLE_ENGINES, normalizeRestrictions } from "../apps/server/agent-restrictions.js";
import { TmuxController } from "../apps/server/tmux.js";

test("every generic engine declares binary, launch and honest capabilities", () => {
  assert.deepEqual(GENERIC_ENGINES, ["opencode", "cursor", "grok", "muse", "kiro", "gemini", "copilot", "pi", "omp", "amp", "goose", "cline", "continue", "aider", "auggie", "codebuff", "droid", "kilocode", "kimi", "mistral-vibe", "qwen-code", "rovo-dev", "hermes", "freehand", "acp", "custom"]);
  for (const engine of ENGINE_REGISTRY.filter((item) => !item.builtin && !item.custom)) {
    assert.ok(engine.binaries?.length, engine.id);
    assert.ok(engine.install, engine.id);
    assert.ok(engine.login?.command, engine.id);
    assert.equal(typeof engine.capabilities.yolo, "boolean", engine.id);
    if (engine.capabilities.yolo) assert.ok(engine.launch.yolo?.length, `${engine.id} yolo flag`);
    if (engine.capabilities.prompt) assert.ok(engine.launch.prompt?.includes("{prompt}") || engine.launch.prompt?.some((part) => part.includes("{prompt}")), `${engine.id} prompt`);
    if (engine.capabilities.resume) assert.ok(engine.launch.continue?.length, `${engine.id} resume`);
  }
  const view = publicEngine(engineEntry("kiro"));
  assert.equal(view.installLabel, "curl -fsSL https://cli.kiro.dev/install | bash");
  assert.equal(JSON.stringify(view).includes("connected"), false);
});

test("templates drop a flag whose value is missing", () => {
  assert.deepEqual(fillTemplate(["--model", "{model}"], { model: "gpt-5" }), ["--model", "gpt-5"]);
  assert.deepEqual(fillTemplate(["--model", "{model}"], {}), []);
});

test("launch arguments follow the registry order and capabilities", () => {
  assert.deepEqual(genericLaunchArgs(engineEntry("kiro"), { model: "auto", yolo: true, resume: true, prompt: "salut" }), ["chat", "--model", "auto", "--trust-all-tools", "--resume", "salut"]);
  assert.deepEqual(genericLaunchArgs(engineEntry("gemini"), { yolo: true, prompt: "go" }), ["--yolo", "--prompt-interactive", "go"]);
  // No all-permissions mode: nothing is invented.
  assert.deepEqual(genericLaunchArgs(engineEntry("opencode"), { yolo: true, resume: true, sessionId: "ses_1" }), ["--session", "ses_1"]);
  assert.deepEqual(genericLaunchArgs(engineEntry("grok"), { prompt: "bonjour", resume: true }), []);
  assert.deepEqual(genericLaunchArgs(engineEntry("custom"), { custom: { args: ["--profile", "acp"] }, yolo: true }), ["--profile", "acp"]);
});

test("custom commands refuse shell syntax", () => {
  assert.deepEqual(normalizeCustomCommand({ command: "dsh", args: "--profile\nwork\n" }), { command: "dsh", args: ["--profile", "work"], label: "dsh" });
  assert.throws(() => normalizeCustomCommand({ command: "rm -rf /" }), /Invalid executable/);
  assert.throws(() => normalizeCustomCommand({ command: "a;b" }), /Invalid executable/);
  assert.throws(() => normalizeCustomCommand({ command: "ok", args: ["a\nb"] }), /Invalid arguments/);
});

test("model lists parse lines, bullets and JSON", () => {
  assert.deepEqual(parseModelList("anthropic/claude-sonnet-4-5\nopenai/gpt-5\n\nRésumé:\n", "lines").map((model) => model.id), ["anthropic/claude-sonnet-4-5", "openai/gpt-5"]);
  const grok = parseModelList("You are logged in.\n  * grok-code-fast-1 (default)\n  * grok-4\n", "bullets");
  assert.deepEqual(grok.map((model) => [model.id, model.isDefault]), [["grok-code-fast-1", true], ["grok-4", false]]);
  assert.deepEqual(parseModelList('noise {"models":[{"model_id":"claude-sonnet-4","display_name":"Sonnet"},"auto"]}', "json").map((model) => model.label), ["Sonnet", "auto"]);
});

test("new engines can be restricted without changing the historic order", () => {
  assert.deepEqual(RESTRICTABLE_ENGINES.slice(0, 3), ["claude", "codex", "antigravity"]);
  assert.deepEqual(normalizeRestrictions({ engines: ["opencode"] }), { engines: ["opencode"], models: {} });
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

test("models needing a login are never listed before it", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-engines-"));
  let listed = false;
  await fakeBinary(home, "kiro-cli", 'echo "kiro-cli 1.2.3"');
  const providers = new EngineProviders({ home, env: { PATH: home }, fetchLatest: async () => null, run: async (file, args) => { if (args.includes("--list-models")) listed = true; return { stdout: args[0] === "--version" ? "1.2.3" : "", stderr: "" }; } });
  await providers.check("kiro");
  assert.equal(providers.view("kiro").installed, true);
  assert.deepEqual(await providers.models("kiro"), []);
  assert.equal(listed, false);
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

test("custom command agents keep their command for restarts", async () => {
  const entries = {};
  const store = { get: (key) => entries[key], set: async (key, value) => { entries[key] = value; }, all: () => entries };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  await assert.rejects(controller.create({ name: "C", assistant: "custom", cwd: os.tmpdir() }), /Custom command required/);
  const created = await controller.create({ name: "C", assistant: "custom", cwd: os.tmpdir(), customCommand: { command: "/usr/local/bin/dsh", args: ["--profile", "acp"] }, prompt: "ignored" });
  assert.deepEqual(entries[created.id].customCommand, { command: "/usr/local/bin/dsh", args: ["--profile", "acp"], label: "dsh" });
  commands.length = 0;
  await controller.restartAgent({ id: created.id, assistant: "custom", cwd: os.tmpdir() });
  const respawn = commands.find((args) => args[0] === "respawn-pane");
  assert.deepEqual(respawn.slice(-3), ["/usr/local/bin/dsh", "--profile", "acp"]);
});

test("curl install scripts are offered only where a POSIX shell exists", async () => {
  const calls = [];
  const run = async (file, args, options) => { calls.push([path.basename(file), args, options.shell || false]); return { stdout: "", stderr: "" }; };
  const windows = new EngineProviders({ home: os.tmpdir(), env: { PATH: "/nonexistent" }, fetchLatest: async () => null, run, platformName: "win32" });
  assert.equal(windows.view("kiro").installable, false);
  assert.match(windows.view("kiro").installLabel, /WSL/);
  assert.equal(windows.view("kiro").updatable, false);
  await assert.rejects(windows.install("kiro"), /installation manuelle uniquement/);
  assert.equal(windows.view("opencode").installable, true);
  await assert.rejects(windows.install("opencode"), /executable was not found on PATH/);
  assert.deepEqual(calls.at(-1), ["npm.cmd", ["install", "-g", "opencode-ai@latest"], true]);
  const linux = new EngineProviders({ home: os.tmpdir(), env: { PATH: "/nonexistent" }, fetchLatest: async () => null, run, platformName: "linux" });
  assert.equal(linux.view("kiro").installable, true);
  await assert.rejects(linux.install("kiro"), /executable was not found on PATH/);
  assert.deepEqual(calls.at(-1).slice(0, 2), ["sh", ["-c", "curl -fsSL https://cli.kiro.dev/install | bash"]]);
});

test("Freehand reads as signed in from its status output, not from the sign-in advice", () => {
  const { connected } = engineEntry("freehand").login.status;
  const signedOut = "Not signed in with ChatGPT (`freehand login`).\nNo API keys (`freehand login openai`, `freehand login anthropic`, or the environment).\nProvider of new sessions: openai-responses";
  assert.equal(connected.test(signedOut), false);
  assert.equal(connected.test("Not signed in with ChatGPT (`freehand login`).\nAPI key ANTHROPIC_API_KEY: saved"), true);
  assert.equal(connected.test("Signed in with ChatGPT as sam@example.com\nNo API keys (`freehand login openai`)."), true);
  assert.equal(engineEntry("freehand").models.requiresLogin, true);
});

test("static model lists offer no retired or superseded model", () => {
  const ids = (id) => ENGINE_REGISTRY.find((engine) => engine.id === id).models.static;
  assert.deepEqual(ids("copilot"), ["claude-opus-5.6", "claude-sonnet-5.6", "claude-haiku-5.5", "gpt-6.2-sol"]);
  assert.deepEqual(ids("gemini"), ["auto", "pro", "flash", "flash-lite"]);
});
