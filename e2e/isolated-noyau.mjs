// SPDX-License-Identifier: AGPL-3.0-only
// Real isolated Noyau server (temporary folder, tmux, token and fake CLIs) for the terminal e2e.
// Requires a built dist/ in the repo: the server runs with NODE_ENV=production.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import https from "node:https";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const TOKEN = "isolated-test-only";

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const number = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return number;
}

function ready(port) {
  return new Promise((resolve) => {
    const request = https.get({ hostname: "127.0.0.1", port, path: "/version.json", rejectUnauthorized: false, timeout: 500 }, (response) => { response.resume(); resolve(response.statusCode === 200); });
    request.on("error", () => resolve(false));
    request.on("timeout", () => request.destroy());
  });
}

// ports : fixed [http, https] (range reserved for the agent); otherwise random free ports.
// isolateNode : the server runs on a hard link of node in the temporary folder, because engine detection also looks next to node (the machine's npm -g tools).
export async function startIsolatedNoyau({ claudeScript, files = {}, env: extraEnv = {}, ports = null, isolateNode = false }) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-term-"));
  const binary = path.join(directory, "fake-claude");
  await fs.writeFile(binary, claudeScript, { mode: 0o700 });
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(directory, name), content, { mode: 0o700 });
  await fs.writeFile(path.join(directory, "access-token"), TOKEN);
  await fs.writeFile(path.join(directory, "profiles.json"), JSON.stringify({ admin: { name: "Test", primary: true, theme: "noyau", setupPending: false } }));
  const bin = path.join(directory, "bin");
  await fs.mkdir(bin);
  const nodeBin = path.join(bin, "node");
  if (isolateNode) await fs.link(process.execPath, nodeBin).catch(() => fs.copyFile(process.execPath, nodeBin, fs.constants.COPYFILE_FICLONE));
  else await fs.symlink(process.execPath, nodeBin);
  const port = ports?.[0] || await freePort();
  let securePort = ports?.[1] || await freePort();
  while (securePort === port) securePort = await freePort();
  // No inherited NOYAU_* variable: NOYAU_TODO_FILE would make the tests write to the real task list.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("NOYAU_")));
  const env = { ...inherited, PATH: `${bin}:/usr/bin:/bin`, HOME: directory, TMUX_TMPDIR: directory, NOYAU_WORKSPACE_ROOT: directory, NOYAU_POWER: "off", NOYAU_DATA_DIR: directory, NOYAU_TOKEN: TOKEN, NOYAU_URL: `https://127.0.0.1:${port}`, PORT: String(port), HOST: "127.0.0.1", NOYAU_HTTPS_PORT: String(securePort), CLAUDE_BIN: binary, CODEX_BIN: binary, NODE_ENV: "production", NOYAU_MEMORY_GUARD: "off", NOYAU_STORAGE_MAINTENANCE: "off" };
  // null removes the variable (e.g. CLAUDE_BIN for a machine without an engine).
  for (const [key, value] of Object.entries(extraEnv)) { if (value === null) delete env[key]; else env[key] = value; }
  for (const key of ["TMUX", "TMUX_PANE", "NOYAU_TLS_CERT", "NOYAU_TLS_KEY", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]) delete env[key];
  const server = spawn(isolateNode ? nodeBin : process.execPath, ["apps/server/index.js"], { cwd: process.cwd(), env, stdio: ["ignore", "ignore", "pipe"] });
  let errors = "";
  server.stderr.on("data", (chunk) => { errors = (errors + chunk).slice(-4000); });
  for (let attempt = 0; attempt < 120 && !(await ready(port)); attempt++) {
    if (server.exitCode !== null) throw new Error(`Isolated server stopped: ${errors}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!(await ready(port))) { server.kill("SIGTERM"); throw new Error(`Isolated server unreachable: ${errors}`); }
  const url = `https://127.0.0.1:${port}`;
  const tmux = async (...args) => (await exec("tmux", args, { env })).stdout;
  return {
    url, directory, env, tmux,
    async login(context) {
      const page = await context.newPage();
      await page.goto(`${url}/version.json`);
      // The browser keeps the HttpOnly session cookie: the web app never sees the token itself.
      const ok = await page.evaluate(async (secret) => {
        const response = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: secret }) });
        return response.ok;
      }, TOKEN);
      await page.close();
      if (!ok) throw new Error(`Isolated login refused\n--- isolated server ---\n${errors}`);
      await context.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); });
    },
    // Authenticated API call from the browser (same origin, same session cookie as the UI).
    async api(context, method, route, body) {
      const page = await context.newPage();
      await page.goto(`${url}/version.json`);
      const result = await page.evaluate(async ({ method, route, body }) => {
        const response = await fetch(route, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
        if (!response.ok) throw new Error(`${method} ${route} ${response.status}`);
        return response.json();
      }, { method, route, body }).catch((error) => { throw new Error(`${error.message}\n--- isolated server ---\n${errors}`); });
      await page.close();
      return result;
    },
    async createSession(context, name = "Terminal de test", projectId = null, cwd = directory) {
      const { session } = await this.api(context, "POST", "/api/sessions", { name, assistant: "claude", cwd });
      if (projectId) await this.api(context, "PATCH", `/api/sessions/${session.id}`, { projectId });
      return session.id;
    },
    async stop() {
      const exited = server.exitCode !== null || server.signalCode !== null ? Promise.resolve() : new Promise((resolve) => server.once("exit", resolve));
      server.kill("SIGTERM");
      const force = setTimeout(() => server.kill("SIGKILL"), 5000);
      await exited; clearTimeout(force);
      await exec("tmux", ["kill-server"], { env }).catch(() => {});
      await fs.rm(directory, { recursive: true, force: true });
    },
  };
}
