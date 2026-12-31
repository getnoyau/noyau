// SPDX-License-Identifier: AGPL-3.0-only
// Real server on an isolated port and data directory, with test profiles only. Shared by access tests.
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanUpIfKilled } from "./killed.js";
import { stopChild } from "./teardown.js";
import { shortTmpDir } from "./short-tmp.js";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const ATLAS = "project-atlas-aaaaaa";
export const ORBIT = "project-orbit-bbbbbb";
export const hasTmux = spawnSync("tmux", ["-V"]).status === 0;

export const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

// A deadline on every call: a port taken by another test's plain TCP server would otherwise never answer.
export function request(port, token, method, url, { json, form, headers: extra = {}, timeoutMs = 60_000 } = {}) {
  let body = null;
  const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra };
  if (json !== undefined) { body = Buffer.from(JSON.stringify(json)); headers["content-type"] = "application/json"; }
  if (form) {
    const boundary = "noyau-test-boundary";
    const parts = [];
    for (const [name, value] of Object.entries(form)) {
      const file = typeof value === "object";
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${file ? `; filename="${value.name}"` : ""}\r\n\r\n`), Buffer.from(file ? value.content : value), Buffer.from("\r\n"));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    body = Buffer.concat(parts);
    headers["content-type"] = `multipart/form-data; boundary=${boundary}`;
  }
  if (body) headers["content-length"] = body.length;
  return new Promise((resolve, reject) => {
    const req = https.request({ host: "127.0.0.1", port, method, path: url, headers, rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => { const text = Buffer.concat(chunks).toString(); let data = null; try { data = JSON.parse(text); } catch {} resolve({ status: res.statusCode, data, headers: res.headers }); });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`${method} ${url}: no answer after ${timeoutMs} ms`)));
    req.on("error", reject);
    req.end(body);
  });
}

export async function startServer(t, { prepare, env: extraEnv = {} } = {}) {
  const dir = await shortTmpDir("noyau-access-routes-");
  const data = path.join(dir, "data");
  await fs.mkdir(path.join(dir, "home"), { recursive: true });
  await fs.mkdir(path.join(dir, "tmux"), { recursive: true });
  await fs.mkdir(data, { recursive: true });
  const profiles = Object.fromEntries(["alex", "sam", "kim"].map((id, index) => [id, { name: id[0].toUpperCase() + id.slice(1), primary: index === 0, theme: "light", todoFile: path.join(data, `${id}.md`) }]));
  await fs.writeFile(path.join(data, "profiles.json"), JSON.stringify(profiles));
  await fs.writeFile(path.join(data, "projects.json"), JSON.stringify({
    [ATLAS]: { name: "Atlas", profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "read" }] }, shared: true },
    [ORBIT]: { name: "Orbit", profileId: "alex", sharing: { mode: "private", users: [] }, shared: false },
  }));
  await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify({
    "atlas-agent": { profileId: "alex", projectId: ATLAS, name: "Atlas agent", assistant: "claude", cwd: dir },
    "alex-agent": { profileId: "alex", name: "Agent perso", assistant: "claude", cwd: dir },
  }));
  let port, env, child, stderr, master;
  const release = cleanUpIfKilled(() => {
    child?.kill("SIGKILL");
    if (env) spawnSync("tmux", ["kill-server"], { env });
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  // A server that never starts registers no cleanup below, so its folder is removed here.
  try {
    if (prepare) await prepare({ dir, data });
    // Free ports are only reserved until closed: a parallel test can take one first, so a server that cannot listen is restarted on new ports.
    for (let attempt = 0; ; attempt += 1) {
      port = await freePort();
      env = { PATH: process.env.PATH, HOME: path.join(dir, "home"), TMUX_TMPDIR: path.join(dir, "tmux"), NOYAU_POWER: "off", NOYAU_DATA_DIR: data, PORT: String(port), NOYAU_HTTPS_PORT: String(await freePort()), HOST: "127.0.0.1", NODE_ENV: "test", NOYAU_PERSONAL_CORE_AGENTS: "0", ...extraEnv };
      child = spawn(process.execPath, ["apps/server/index.js"], { cwd: root, env, stdio: ["ignore", "ignore", "pipe"] });
      stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      master = await ready(child, port, data, () => stderr);
      if (master) break;
      if (attempt >= 2 || !/EADDRINUSE/.test(stderr)) throw new Error(`server exited: ${stderr.slice(-800)}`);
    }
  } catch (error) {
    if (child) await stopChild(child);
    if (env) spawnSync("tmux", ["kill-server"], { env });
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    release();
    throw error;
  }
  const { pid } = child;
  const serverEnv = env;
  // The server of the moment, which a restart replaces: one still running would start its agents, and their tmux, again.
  t.after(async () => { await stopChild(child); spawnSync("tmux", ["kill-server"], { env: serverEnv }); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); release(); });
  const tokens = { alex: master };
  for (const id of ["sam", "kim"]) {
    const set = await request(port, master, "POST", `/api/profiles/${id}/password`, { json: { password: "motdepasse-test-1" } });
    if (set.status !== 200) throw new Error(`password for ${id}: ${set.status} ${JSON.stringify(set.data)}`);
    const auth = await request(port, "", "POST", "/api/auth", { json: { profileId: id, password: "motdepasse-test-1" } });
    if (!auth.data?.token) throw new Error(`login for ${id}: ${auth.status} ${JSON.stringify(auth.data)}`);
    tokens[id] = auth.data.token;
  }
  const as = (who) => (method, url, options) => request(port, tokens[who], method, url, options);
  const stop = () => stopChild(child);
  /** The same data and ports, as after a restart of the service. The master key is the one the data holds by then. */
  const start = async () => {
    let log = "";
    child = spawn(process.execPath, ["apps/server/index.js"], { cwd: root, env: serverEnv, stdio: ["ignore", "ignore", "pipe"] });
    child.stderr.on("data", (chunk) => { log += chunk; });
    if (!(await ready(child, port, data, () => log))) throw new Error(`server exited: ${log.slice(-800)}`);
  };
  return { stop, start, port, pid, dir, data, env: serverEnv, master, alex: as("alex"), sam: as("sam"), kim: as("kim"), anyone: (token) => (method, url, options) => request(port, token, method, url, options) };
}

// Ready means this very server accepts its own master token: an answer on the port alone could come from another test's server.
// Returns the token, or null once the process has exited (the caller decides whether to retry).
async function ready(child, port, data, stderr) {
  const deadline = Date.now() + 75_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode) return null;
    // A port taken in the meantime leaves the server running: probing on would hit another test's server and trip its master-key throttle.
    if (/EADDRINUSE/.test(stderr())) { await stopChild(child); return null; }
    const master = (await fs.readFile(path.join(data, "access-token"), "utf8").catch(() => "")).trim();
    if (master && (await request(port, master, "GET", "/api/profiles", { timeoutMs: 5000 }).then((res) => res.status === 200, () => false))) return master;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error(`server not ready after 75 s: ${stderr().slice(-800)}`);
}
