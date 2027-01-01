// SPDX-License-Identifier: AGPL-3.0-only
// The command and the installer over an existing service: as Linux, with a systemctl of our own, in a temporary home.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { portFree } from "../apps/server/server-config.js";
import * as systemd from "../apps/server/platform/service-systemd.js";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "apps/server/bin/noyau.mjs");

// The installer checks that a port is free: two runs of this file at once must not share any. Below the ports given to outgoing connections.
async function freePorts(count) {
  const ports = new Set();
  while (ports.size < count) {
    const port = 12_000 + Math.floor(Math.random() * 18_000);
    if (await portFree(port)) ports.add(String(port));
  }
  return [...ports];
}
const [port, httpsPort, newPort, movedPort, movedHttpsPort] = await freePorts(5);
const PORTS = { port, httpsPort };

async function setup(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reinstall-cli-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const bin = path.join(home, "bin");
  await fs.mkdir(bin);
  for (const name of ["systemctl", "loginctl", "launchctl"]) await fs.writeFile(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const dataDir = path.join(home, "my data");
  await fs.mkdir(dataDir);
  const file = systemd.unitPath({ home });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, systemd.render({ nodePath: process.execPath, appDir: "/old/app", dataDir, home })
    .replace("Restart=on-failure\n", `Environment=PORT=${PORTS.port}\nEnvironment=NOYAU_HTTPS_PORT=${PORTS.httpsPort}\nEnvironment=SECRET_NOTE=do-not-show\nRestart=on-failure\n`));
  // Nothing of this process's own settings, and our commands before the machine's.
  const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, NOYAU_PLATFORM: "linux" };
  const noyau = (...args) => run(process.execPath, [cli, ...args], { env }).then(({ stdout }) => stdout);
  return { home, dataDir, env, noyau, variables: async () => systemd.environmentOf(await fs.readFile(file, "utf8")) };
}

test("noyau service install: stays on the service's data folder, names what it kept, never a value", async (t) => {
  const { dataDir, noyau, variables } = await setup(t);
  const output = await noyau("service", "install");
  assert.match(output, /Kept from your service file: .*PORT.*SECRET_NOTE/);
  assert.match(output, /The file as it was: .*backups\/service/);
  assert.ok(!output.includes("do-not-show"));
  assert.deepEqual([(await variables()).NOYAU_DATA_DIR, (await variables()).PORT], [dataDir, PORTS.port]);
  assert.equal((await noyau("config", "get", "port", "--data", dataDir)).trim(), PORTS.port, "the port the service really has");

  await noyau("service", "install", "--port", newPort);
  assert.deepEqual([(await variables()).PORT, (await variables()).NOYAU_HTTPS_PORT], [undefined, PORTS.httpsPort]);
  assert.equal((await noyau("config", "get", "port", "--data", dataDir)).trim(), newPort);
});

// The network and service part of install.sh, as it is in the file.
async function installer({ env, home }, settings = "") {
  const script = await fs.readFile(path.join(root, "scripts/install.sh"), "utf8");
  const network = script.slice(script.indexOf("noyau_cli() {"), script.indexOf('PORT="${PORT:-4242}"'));
  const [service] = /^ *run "\$NODE_BIN".* service install .*$/m.exec(script);
  assert.ok(network && service);
  const part = `set -euo pipefail
say() { echo "$*"; }; warn() { echo "$*" >&2; }; die() { warn "$*"; exit 1; }; run() { "$@"; }
NODE_BIN="$1"; APP="$2"; DATA="$HOME/.noyau/data"; PREFIX_GIVEN=""; PORT=""; HTTPS_PORT=""; HOST_ADDR=""; BEHIND_PROXY=""; PUBLIC_URL=""; ADVANCED=0; DRY_RUN=0
mkdir -p "$DATA"
${settings}
${network}
${service}
echo "PORT=$PORT DATA=$DATA"`;
  const file = path.join(home, "part.sh");
  await fs.writeFile(file, part);
  return (await run("bash", [file, process.execPath, root], { env })).stdout;
}

test("install.sh again: same data folder and ports; a port chosen now wins over the variable", async (t) => {
  const service = await setup(t);
  assert.match(await installer(service), new RegExp(`PORT=${PORTS.port} DATA=${service.dataDir}\n`));
  assert.equal((await service.variables()).PORT, PORTS.port);
  assert.equal((await service.variables()).SECRET_NOTE, "do-not-show");

  assert.match(await installer(service, `PORT=${newPort}`), new RegExp(`PORT=${newPort} `));
  assert.deepEqual([(await service.variables()).PORT, (await service.variables()).NOYAU_HTTPS_PORT], [undefined, PORTS.httpsPort]);
  assert.equal((await service.noyau("config", "get", "port", "--data", service.dataDir)).trim(), newPort);
});

test("install.sh with --prefix: the service moves to that folder, on its ports", async (t) => {
  const service = await setup(t);
  const output = await installer(service, `DATA="$HOME/other/data"; PREFIX_GIVEN="$HOME/other"; PORT=${movedPort}; HTTPS_PORT=${movedHttpsPort}`);
  assert.match(output, /The data folder was .*my data; it is now .*other\/data\./);
  const variables = await service.variables();
  assert.deepEqual([variables.NOYAU_DATA_DIR, variables.PORT, variables.NOYAU_HTTPS_PORT, variables.SECRET_NOTE], [path.join(service.home, "other/data"), undefined, undefined, "do-not-show"]);
});
