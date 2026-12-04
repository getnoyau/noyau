// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { AcpConnection, autoPermissionOption, mergeAcpUsage, parseAcpUsage } from "../apps/server/acp-client.js";
import { allowedPath, keys, parseBridgeArgs, sliceLines } from "../apps/server/acp-bridge.mjs";
import { engineEntry, genericLaunchArgs, publicEngine } from "../apps/server/engine-registry.js";
import { TmuxController } from "../apps/server/tmux.js";
import { terminalSubmitPayload } from "../apps/server/tmux-commands.js";
import { UsageService } from "../apps/server/usage.js";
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

test("connection pairs requests, answers agent requests and reports unknown methods", async () => {
  const toAgent = new PassThrough();
  const fromAgent = new PassThrough();
  const connection = new AcpConnection({ input: fromAgent, output: toAgent, handlers: { "fs/read_text_file": async () => ({ content: "ok" }) } });
  const sent = [];
  toAgent.setEncoding("utf8");
  toAgent.on("data", (chunk) => sent.push(...chunk.trim().split("\n").map((line) => JSON.parse(line))));
  const pending = connection.request("initialize", { protocolVersion: 1 });
  fromAgent.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1 } })}\n`);
  assert.deepEqual(await pending, { protocolVersion: 1 });
  const updates = [];
  connection.on("update", (params) => updates.push(params));
  fromAgent.write('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"plan","entries":[]}}}\n{"jsonrpc":"2.0","id":7,"method":"fs/read_text_file","params":{}}\n{"jsonrpc":"2.0","id":8,"method":"terminal/create","params":{}}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(updates.length, 1);
  assert.deepEqual(sent.find((message) => message.id === 7).result, { content: "ok" });
  assert.equal(sent.find((message) => message.id === 8).error.code, -32601);
  const failing = connection.request("session/new");
  fromAgent.end();
  await assert.rejects(failing, /closed its output stream/);
});

test("permissions, paths, keys and usage helpers", () => {
  assert.equal(autoPermissionOption([{ optionId: "r", kind: "reject_once" }, { optionId: "a", kind: "allow_always" }, { optionId: "o", kind: "allow_once" }]).optionId, "o");
  assert.equal(autoPermissionOption([{ optionId: "r", kind: "reject_once" }]), null);
  assert.equal(allowedPath("/work/a/b.txt", "/work/a", false), "/work/a/b.txt");
  assert.throws(() => allowedPath("/work/ab/c", "/work/a", false), /outside agent folder/);
  assert.throws(() => allowedPath("/work/a/../b", "/work/a", false), /outside agent folder/);
  assert.throws(() => allowedPath("relatif.txt", "/work/a", true), /Absolute path/);
  assert.equal(allowedPath("/etc/hosts", "/work/a", true), "/etc/hosts");
  assert.equal(sliceLines("1\n2\n3\n4", 2, 2), "2\n3");
  assert.deepEqual([...keys("a\x1b[200~x\ny\x1b[201~\r\x1b[B\x1b\x03")].map((key) => key.name), ["char", "paste-start", "char", "enter", "char", "paste-end", "enter", "down", "escape", "ctrl-c"]);
  assert.throws(() => parseBridgeArgs(["--state", "x"]), /Missing ACP agent command/);
  assert.deepEqual(parseBridgeArgs(["--yolo", "--state", "s", "--", "dsh", "--profile", "acp"]).args, ["--profile", "acp"]);
  const usage = mergeAcpUsage(mergeAcpUsage({}, { turn: { totalTokens: 50, inputTokens: 40, outputTokens: 10 } }), { update: { used: 2500, size: 10000, cost: { amount: 0.5, currency: "EUR" } } });
  assert.equal(usage.totalTokens, 50);
  assert.deepEqual(parseAcpUsage({ usage }), { usedTokens: 2500, remainingTokens: 7500, contextWindow: 10000, contextPercent: 75, rateRemainingPercent: null, rateResetsAt: null, cost: { amount: 0.5, currency: "EUR" }, sessionTokens: 50, estimated: false });
  assert.equal(parseAcpUsage({}), null);
});

test("the acp engine launches the Noyau bridge with the literal agent command", async () => {
  const engine = engineEntry("acp");
  assert.equal(publicEngine(engine).yoloFlag, "approve every ACP request");
  const args = genericLaunchArgs(engine, { custom: { command: "dsh", args: ["--profile", "acp"] }, bridge: { script: "/b.mjs", state: "/s/x.json" }, yolo: true, resume: true, model: "fast", prompt: "go" });
  assert.deepEqual(args, ["/b.mjs", "--state", "/s/x.json", "--yolo", "--resume", "--model", "fast", "--prompt", "go", "--", "dsh", "--profile", "acp"]);
  assert.equal(terminalSubmitPayload("acp", "a\nb"), "\x1b[200~a\nb\x1b[201~");
  const entries = {};
  const store = { get: (key) => entries[key], set: async (key, value) => { entries[key] = value; }, all: () => entries };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-acp-"));
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir(), acpStateRoot: root });
  const commands = [];
  controller.run = async (command) => { commands.push(command); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  await assert.rejects(controller.create({ name: "A", assistant: "acp", cwd: os.tmpdir() }), /Custom command required/);
  const created = await controller.create({ name: "A", assistant: "acp", cwd: os.tmpdir(), yolo: true, prompt: "Bonjour", customCommand: { command: "gemini", args: ["--experimental-acp"] } });
  assert.equal(created.yolo, true);
  const launchArgs = commands.find((command) => command[0] === "new-session");
  const tail = launchArgs.slice(launchArgs.indexOf(process.execPath));
  assert.deepEqual(tail.slice(0, 5), [process.execPath, BRIDGE, "--state", path.join(root, `${created.id}.json`), "--yolo"]);
  assert.deepEqual(tail.slice(-3), ["--", "gemini", "--experimental-acp"]);
  assert.equal(tail[tail.indexOf("--prompt") + 1], "Bonjour");
  commands.length = 0;
  await controller.restartAgent({ id: created.id, assistant: "acp", cwd: os.tmpdir(), yolo: false });
  const respawn = commands.find((command) => command[0] === "respawn-pane");
  assert.ok(respawn.includes("--resume"));
  assert.equal(respawn.includes("--yolo"), false);
  await fs.writeFile(path.join(root, `${created.id}.json`), JSON.stringify({ usage: { used: 1000, size: 4000 } }));
  const usage = await new UsageService({ acpRoot: root }).get({ id: created.id, assistant: "acp" });
  assert.equal(usage.contextPercent, 75);
});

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

test("bridge explains a missing login instead of crashing", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-acp-auth-"));
  const bridge = launch(dir, path.join(dir, "state.json"), [], { FAKE_ACP_AUTH: "1" });
  t.after(bridge.stop);
  const screen = await bridge.until(/Press Enter to restart/);
  assert.match(screen, /Sign-in required[\s\S]*fake login/);
  assert.equal(bridge.child.exitCode, null);
  await bridge.stop();
});

test("acp usage is summed per announced agent", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-acp-sum-"));
  await fs.writeFile(path.join(root, "a.json"), JSON.stringify({ sessionId: "1", agent: "Gemini 1.0", usage: { totalTokens: 100, cost: { amount: 0.5, currency: "USD" } } }));
  await fs.writeFile(path.join(root, "b.json"), JSON.stringify({ sessionId: "2", agent: "Gemini 1.0", usage: { totalTokens: 50, cost: { amount: 0.25, currency: "USD" } } }));
  await fs.writeFile(path.join(root, "c.json"), JSON.stringify({ agent: "sans session" }));
  await fs.writeFile(path.join(root, "d.json.123.tmp"), "{");
  const { summarizeAcpUsage } = await import("../apps/server/acp-client.js");
  assert.deepEqual(await summarizeAcpUsage(root), [{ agent: "Gemini 1.0", agents: 2, tokens: 150, costs: { USD: 0.75 }, updatedAt: null }]);
  assert.deepEqual(await summarizeAcpUsage(path.join(root, "absent")), []);
});
