// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const installer = await readFile(new URL("../install.sh", import.meta.url), "utf8");
const probe = installer.match(/^port_is_noyau\(\) \{.*\}$/m)?.[0];

function run(port) {
  return new Promise((resolve) => spawn("bash", ["-c", `${probe}\nport_is_noyau ${port}`]).on("exit", resolve));
}

test("a reinstall recognises the running Noyau behind its HTTP -> HTTPS redirect", async () => {
  assert.ok(probe);
  // Stands in for Noyau: plain HTTP answers 308, the target serves the profiles.
  const server = http.createServer((req, res) => {
    if (req.url === "/api/auth/profiles") { res.writeHead(308, { location: "/secure/profiles" }); return res.end("Permanent Redirect."); }
    res.setHeader("content-type", "application/json"); res.end('{"profiles":[]}');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    assert.equal(await run(server.address().port), 0);
  } finally { server.close(); }
});

const listen = (server, port = 0) => new Promise((resolve) => { server.listen(port, "127.0.0.1", () => resolve(server.address().port)); });

// The network part of install.sh, as it is in the file, on the settings of an installed Noyau -> the ports it ends with.
async function choosePorts(t, { settings, variables = {}, environment = {} }) {
  const home = await mkdtemp(path.join(os.tmpdir(), "noyau-ports-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(path.join(home, "data"));
  await writeFile(path.join(home, "data", "server.json"), JSON.stringify(settings));
  const network = installer.slice(installer.indexOf("noyau_cli() {"), installer.indexOf('PORT="${PORT:-4242}"'));
  const given = { PREFIX_GIVEN: "", PORT: "", HTTPS_PORT: "", HOST_ADDR: "", BEHIND_PROXY: "", PUBLIC_URL: "", ADVANCED: "0", DRY_RUN: "0", ...variables };
  const script = `set -euo pipefail
say() { :; }; warn() { :; }; die() { echo "$*" >&2; exit 1; }
NODE_BIN="$1"; APP="$2"; DATA="$HOME/data"
${Object.entries(given).map(([name, value]) => `${name}="${value}"`).join("\n")}
${network}
echo "$PORT $HTTPS_PORT"`;
  // A session of its own: without a terminal, the installer asks nothing.
  const child = spawn("bash", ["-c", script, "bash", process.execPath, root], { detached: true, stdio: ["ignore", "pipe", "inherit"], env: { HOME: home, PATH: process.env.PATH, ...environment } });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  const code = await new Promise((resolve) => { child.on("close", resolve); });
  assert.equal(code, 0);
  return output.trim().split(" ").map(Number);
}

// Noyau on its two ports, another program on a third one, and a port nobody uses.
async function machine(t) {
  const noyau = http.createServer((_request, response) => response.end('{"profiles":[]}'));
  const others = [net.createServer((socket) => socket.destroy()), net.createServer((socket) => socket.destroy()), net.createServer()];
  t.after(() => { noyau.closeAllConnections(); for (const server of [noyau, ...others]) server.close(); });
  const port = await listen(noyau);
  const [httpsPort, taken, free] = [await listen(others[0]), await listen(others[1]), await listen(others[2])];
  await new Promise((resolve) => { others[2].close(resolve); });
  return { port, httpsPort, taken, free, settings: { port, httpsPort } };
}

test("a new port leaves the HTTPS port of the running Noyau alone, whichever way it is given", async (t) => {
  const { settings, httpsPort, free } = await machine(t);
  assert.deepEqual(await choosePorts(t, { settings, variables: { PORT: free } }), [free, httpsPort]);
  // install.sh takes NOYAU_PORT as its own PORT: the variable must not hide the port in use.
  assert.deepEqual(await choosePorts(t, { settings, variables: { PORT: free }, environment: { NOYAU_PORT: String(free) } }), [free, httpsPort]);
  assert.deepEqual(await choosePorts(t, { settings }), [settings.port, httpsPort]);
});

test("a port that another program holds is still avoided, while Noyau runs", async (t) => {
  const { settings, port, httpsPort, taken } = await machine(t);
  const [chosen, sameHttps] = await choosePorts(t, { settings, variables: { PORT: taken } });
  assert.ok(![taken, httpsPort, port].includes(chosen), String(chosen));
  assert.equal(sameHttps, httpsPort);
  const [samePort, chosenHttps] = await choosePorts(t, { settings, variables: { HTTPS_PORT: taken } });
  assert.equal(samePort, port);
  assert.ok(![taken, httpsPort, port].includes(chosenHttps), String(chosenHttps));
});

test("Noyau stopped, its former ports taken by another program are avoided", async (t) => {
  const { taken, free } = await machine(t);
  const [chosen, chosenHttps] = await choosePorts(t, { settings: { port: free, httpsPort: taken } });
  assert.equal(chosen, free);
  assert.notEqual(chosenHttps, taken);
});
