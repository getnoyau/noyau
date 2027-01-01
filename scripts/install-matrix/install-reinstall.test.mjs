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

// Below the ports the system gives to outgoing connections: one of those could take a free port in the middle of a test.
async function listenAside(server, host = "127.0.0.1") {
  for (;;) {
    const port = 12_000 + Math.floor(Math.random() * 18_000);
    const isOpen = await new Promise((resolve, reject) => {
      const onError = (error) => (error.code === "EADDRINUSE" ? resolve(false) : reject(error));
      server.once("error", onError);
      server.listen(port, host, () => { server.off("error", onError); resolve(true); });
    });
    if (isOpen) return port;
  }
}

// The network part of install.sh, as it is in the file, on the settings of an installed Noyau -> how it ends.
async function runNetworkPart(t, { settings, variables = {}, environment = {}, before = "" }) {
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
${network.replace(/^if \[ "\$DRY_RUN" = 0 \]; then$/m, (line) => `${before}\n${line}`)}
echo "$PORT $HTTPS_PORT"`;
  // A session of its own: without a terminal, the installer asks nothing.
  const child = spawn("bash", ["-c", script, "bash", process.execPath, root], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { HOME: home, PATH: process.env.PATH, ...environment } });
  let output = "", errors = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  const code = await new Promise((resolve) => { child.on("close", resolve); });
  return { code, output, errors };
}

async function choosePorts(t, options) {
  const { code, output, errors } = await runNetworkPart(t, options);
  assert.equal(code, 0, errors || "the installer stopped without a reason");
  return output.trim().split(" ").map(Number);
}

// Noyau on its two ports, another program on a third one, and a port nobody uses.
async function machine(t) {
  const noyau = http.createServer((_request, response) => response.end('{"profiles":[]}'));
  const others = [net.createServer((socket) => socket.destroy()), net.createServer((socket) => socket.destroy()), net.createServer()];
  t.after(() => { noyau.closeAllConnections(); for (const server of [noyau, ...others]) server.close(); });
  const port = await listenAside(noyau);
  const [httpsPort, taken, free] = [await listenAside(others[0]), await listenAside(others[1]), await listenAside(others[2])];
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

test("a setting that Noyau refuses stops the installer with the reason", async (t) => {
  const { settings, taken } = await machine(t);
  // The port is taken after the check: here the check sees nothing.
  const { code, errors } = await runNetworkPart(t, { settings, variables: { PORT: taken }, before: "port_used() { return 1; }" });
  assert.equal(code, 1);
  assert.match(errors, new RegExp(`port ${taken} was not saved\\. .*already in use`, "i"));
});
