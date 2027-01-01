// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { certificateFor, ensureLocalTls, issuedCertificates, refreshLocalTls } from "./local-tls.js";

const VPN = "10.8.0.4";
const v4 = (address) => [{ family: "IPv4", address, internal: false }];
const on = (...addresses) => ({ hostname: "box", interfaces: Object.fromEntries(addresses.map((address, index) => [`en${index}`, v4(address)])) });

async function install(t, network) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tls-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = {};
  await ensureLocalTls(dir, env, { network });
  const served = async (address, servername, now) => certificateFor(await issuedCertificates(dir, env, now), { address, servername })?.pem;
  const move = (to, now) => refreshLocalTls(dir, env, { network: to, now });
  return { dir, env, served, move, latest: () => fs.readFile(env.NOYAU_TLS_CERT, "utf8") };
}

test("a new Wi-Fi keeps the certificate served on the VPN address, byte for byte, and gets its own", async (t) => {
  const { served, move, latest } = await install(t, on("192.168.1.5", VPN));
  const first = await latest();
  assert.equal(await move(on("192.168.20.7", VPN)), true);
  const second = await latest();
  assert.notEqual(second, first);
  assert.equal(await served(VPN), first);
  assert.equal(await served(`::ffff:${VPN}`), first);
  assert.equal(await served("192.168.20.7"), second);
  assert.equal(await served(VPN, "box"), first, "by name too");
});
