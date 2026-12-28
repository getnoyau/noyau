// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { agentsStatus, remoteStatus, lanAddresses, findBinary, systemStatus, INSTALL_ONE_LINERS, engineSignedIn } from "./setup-status.js";
import { defaultModules, migratedModules, resolveModules } from "./app-modules.js";

const created = [];
after(() => Promise.all(created.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

async function fakeHome() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-setup-"));
  created.push(home);
  const bin = path.join(home, "bin");
  await fs.mkdir(bin);
  for (const name of ["codex", "cloudflared"]) { await fs.writeFile(path.join(bin, name), "#!/bin/sh\n"); await fs.chmod(path.join(bin, name), 0o755); }
  await fs.mkdir(path.join(home, ".codex"));
  await fs.writeFile(path.join(home, ".codex/auth.json"), "{}");
  const net = path.join(home, "net");
  await fs.mkdir(net);
  for (const name of ["lo", "eth0", "wg0"]) await fs.mkdir(path.join(net, name));
  return { home, env: { PATH: bin }, net };
}
const run = async (bin, args) => {
  if (args[0] === "--version") return { stdout: `${path.basename(bin)} 1.2.3\n` };
  if (bin === "pgrep") return { stdout: "42\n" };
  throw new Error("inattendu");
};

test("agents: installed and connected detected without running a real command", async () => {
  const { home, env } = await fakeHome();
  const agents = await agentsStatus({ home, env: { PATH: env.PATH }, run, agents: [
    { id: "codex", label: "Codex", bin: "codex", credentials: [".codex/auth.json"] },
    { id: "ghost", label: "Ghost", bin: "noyau-binaire-absent", credentials: [] },
  ] });
  assert.deepEqual(agents.map(({ id, installed, signedIn, version }) => ({ id, installed, signedIn, version })), [
    { id: "codex", installed: true, signedIn: true, version: "codex 1.2.3" },
    { id: "ghost", installed: false, signedIn: false, version: null },
  ]);
});

test("agents: CODEX_BIN designates the binary even outside the PATH", async () => {
  const { home } = await fakeHome();
  const forced = path.join(home, "outils", "mon-codex");
  await fs.mkdir(path.dirname(forced), { recursive: true });
  await fs.writeFile(forced, "#!/bin/sh\n", { mode: 0o755 });
  const agents = await agentsStatus({ home, env: { PATH: "/nonexistent", CODEX_BIN: forced }, run, agents: [{ id: "codex", label: "Codex", bin: "codex-absent", credentials: [] }] });
  assert.deepEqual(agents.map(({ installed, version }) => ({ installed, version })), [{ installed: true, version: "mon-codex 1.2.3" }]);
});

test("remote access: wg interface and cloudflared tunnel detected", async () => {
  const { home, env, net } = await fakeHome();
  // Interfaces come from the fake folder on every OS; macOS would otherwise list the runner's real ones.
  const implementation = { networkInterfaceNames: async ({ netDir }) => fs.readdir(netDir), isProcessRunning: async () => true };
  const remote = await remoteStatus({ home, env, run, netDir: net, implementation });
  assert.equal(remote.wireguard.interfaceUp, true);
  assert.equal(remote.cloudflare.installed, true);
  assert.equal(remote.cloudflare.running, true);
  assert.equal(await findBinary("noyau-binaire-absent", { home, env }), null);
});

test("local addresses without docker or loopback", () => {
  assert.deepEqual(lanAddresses({ lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }], docker0: [{ family: "IPv4", internal: false, address: "172.17.0.1" }], wlan0: [{ family: "IPv4", internal: false, address: "192.168.1.50" }, { family: "IPv6", internal: false, address: "fe80::1" }] }), ["192.168.1.50"]);
});

test("modules: new install reduced, old install unchanged", () => {
  assert.deepEqual(defaultModules("", ""), { projects: true, todos: true, notes: true, calendar: false, groceries: false, budget: false });
  assert.equal(defaultModules("", "budget").budget, true);
  assert.equal(defaultModules("todos", "").todos, false);
  assert.deepEqual(migratedModules(null, true, ""), { projects: true, todos: true, notes: true, calendar: true, groceries: true, budget: true });
  assert.equal(migratedModules(null, true, "groceries").groceries, false);
  assert.equal(migratedModules(null, false, "").groceries, false);
  assert.equal(migratedModules({ budget: true }, true, ""), null);
  assert.equal(resolveModules({ budget: true }, defaultModules("", "")).budget, true);
  assert.equal(resolveModules({ projects: true, todos: true }, defaultModules("", "")).notes, true, "a stored choice made before Notes existed shows it");
});

test("the getting-started guide lists the registry engines with their checked state", async () => {
  const { SETUP_AGENTS } = await import("./setup-status.js");
  const ids = SETUP_AGENTS.map((agent) => agent.id);
  assert.deepEqual(ids.slice(0, 3), ["claude", "codex", "antigravity"]);
  for (const id of ["opencode", "cursor", "grok", "kiro", "gemini", "copilot", "pi", "omp"]) assert.ok(ids.includes(id), id);
  assert.equal(ids.includes("custom"), false);
  for (const agent of SETUP_AGENTS) for (const field of ["id", "label", "bin", "login", "docs", "credentials"]) assert.ok(agent[field] !== undefined, `${agent.id}.${field}`);
  // The VS Code relay /usr/bin/copilot is not counted: the state comes from the registry detection.
  const providers = { view: (id) => (id === "copilot" ? { installed: false, version: null, auth: { state: "unknown" } } : id === "gemini" ? { installed: true, version: "0.10.0", auth: { state: "connected" } } : null) };
  const agents = await agentsStatus({ env: { PATH: "/nonexistent" }, home: os.tmpdir(), run: async () => ({ stdout: "" }), providers, agents: SETUP_AGENTS.filter((agent) => ["copilot", "gemini"].includes(agent.id)) });
  assert.deepEqual(agents.map(({ id, installed, signedIn, version }) => ({ id, installed, signedIn, version })), [
    { id: "gemini", installed: true, signedIn: true, version: "0.10.0" },
    { id: "copilot", installed: false, signedIn: false, version: null },
  ]);
});

test("machine: install commands according to the detected system", async () => {
  const implementation = (name) => ({ name, isWsl: () => false, service: { status: async () => ({ kind: "systemd", installed: false, active: false, state: "non installé" }) } });
  const finder = (present) => async (name) => (present.includes(name) ? `/usr/bin/${name}` : null);
  const linux = await systemStatus({ implementation: implementation("linux"), find: finder(["dnf", "git"]), node: "22.13.0" });
  assert.equal(linux.label, "Linux");
  assert.equal(linux.packageManager, "dnf");
  assert.equal(linux.commands.packages, "sudo dnf install -y tmux");
  assert.equal(linux.commands.wireguard, "sudo dnf install -y wireguard-tools");
  assert.equal(linux.commands.oneLiner, INSTALL_ONE_LINERS.unix);
  assert.deepEqual([linux.nodeOk, linux.service.installed], [true, false]);
  const wsl = await systemStatus({ implementation: implementation("linux"), wsl: true, find: finder(["apt-get", "git", "tmux"]), node: "18.0.0" });
  assert.deepEqual([wsl.label, wsl.commands.packages, wsl.commands.wireguard, wsl.nodeOk], ["Linux (WSL2)", null, "sudo apt install -y wireguard", false]);
  const mac = await systemStatus({ implementation: implementation("darwin"), find: finder(["brew"]) });
  assert.deepEqual([mac.label, mac.commands.packages, mac.commands.tailscale], ["macOS", "brew install tmux git", "brew install --cask tailscale"]);
  const windows = await systemStatus({ implementation: implementation("win32"), find: finder([]) });
  assert.deepEqual([windows.commands.oneLiner, windows.commands.service], [INSTALL_ONE_LINERS.windows, null]);
});

test("network addresses proposed only if the server listens there", async () => {
  const { reachableLanAddresses } = await import("./setup-status.js");
  const interfaces = { lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }], wlan0: [{ family: "IPv4", internal: false, address: "192.168.1.50" }], wg0: [{ family: "IPv4", internal: false, address: "10.0.0.2" }] };
  assert.deepEqual(reachableLanAddresses("0.0.0.0", interfaces), ["192.168.1.50", "10.0.0.2"]);
  assert.deepEqual(reachableLanAddresses("127.0.0.1", interfaces), []);
  assert.deepEqual(reachableLanAddresses("10.0.0.2", interfaces), ["10.0.0.2"]);
});

test("an engine counts as signed in from its files, or for Claude from what it answers itself", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signed-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const agents = [{ id: "claude", bin: "claude", credentials: [".claude/.credentials.json"] }, { id: "codex", bin: "codex", credentials: [".codex/auth.json"] }];
  const env = { PATH: "", CLAUDE_BIN: process.execPath, CODEX_BIN: process.execPath };
  const check = (engine, connected = false) => engineSignedIn(engine, { home, env, agents, run: async () => ({ stdout: "1.0" }), claudeAccounts: { inspect: async () => ({ connected }) } });
  assert.equal(await check("codex"), false);
  assert.equal(await check("claude"), false);
  assert.equal(await check("claude", true), true);
  assert.equal(await check("homemade"), true);
  await fs.mkdir(path.join(home, ".codex"), { recursive: true });
  await fs.writeFile(path.join(home, ".codex/auth.json"), "{}");
  assert.equal(await check("codex"), true);
});
