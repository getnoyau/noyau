// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import tls from "node:tls";
import { certificateFor, createLocalTlsServer, ensureLocalTls, issuedCertificates, refreshLocalTls } from "./local-tls.js";

const DAY = 86_400_000;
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

test("back to an earlier Wi-Fi: its certificate again, nothing new issued", async (t) => {
  const { served, move, latest } = await install(t, on("192.168.1.5", VPN));
  const first = await latest();
  await move(on("192.168.20.7", VPN));
  assert.equal(await move(on("192.168.1.5", VPN)), false);
  assert.equal(await served("192.168.1.5"), first);
});

test("near its expiry a certificate is replaced, under the same key and authority", async (t) => {
  const { served, move, latest, env, dir } = await install(t, on(VPN));
  const first = await latest();
  const later = Date.now() + 800 * DAY;
  assert.equal(await served(VPN, undefined, later), undefined);
  assert.equal(await move(on(VPN), later), true);
  const next = new crypto.X509Certificate(await latest());
  assert.ok(next.publicKey.equals(new crypto.X509Certificate(first).publicKey));
  assert.ok(next.verify(new crypto.X509Certificate(await fs.readFile(env.NOYAU_CA_CERT)).publicKey));
  await fs.rm(path.join(dir, "tls", "issued"), { recursive: true });
  assert.equal(await served(VPN), next.toString(), "without history, the current certificate");
});

test("after a restart the same certificates are served", async (t) => {
  const { served, move, latest, dir, env } = await install(t, on("192.168.1.5", VPN));
  const first = await latest();
  await move(on("192.168.20.7", VPN));
  await ensureLocalTls(dir, env, { network: on("192.168.20.7", VPN) });
  assert.equal(await served(VPN), first);
});

test("an administrator's certificate is left alone", async (t) => {
  const { dir } = await install(t, on(VPN));
  const env = { NOYAU_TLS_CERT: "/elsewhere/cert.pem", NOYAU_TLS_KEY: "/elsewhere/key.pem" };
  assert.equal(await refreshLocalTls(dir, env, { network: on("192.168.20.7") }), false);
  assert.deepEqual(await issuedCertificates(dir, env), []);
});

const bindable = (host) => new Promise((resolve) => { const probe = net.createServer().once("error", () => resolve(false)).listen(0, host, () => probe.close(() => resolve(true))); });
// A second address of this machine: another loopback one on Linux; macOS only has 127.0.0.1, so its network address.
const secondAddress = async () => (await bindable("127.0.0.2")) ? "127.0.0.2" : Object.values(os.networkInterfaces()).flat().find((item) => item?.family === "IPv4" && !item.internal)?.address;

test("a client that accepted the first certificate still meets it after a network change", async (t) => {
  const other = await secondAddress();
  if (!other) return t.skip("no second address here");
  const { dir, env, move, latest } = await install(t, on());
  const fingerprint = async () => new crypto.X509Certificate(await latest()).fingerprint256;
  const first = await fingerprint();
  const secure = await createLocalTlsServer((_request, response) => response.end("ok"), dir, env);
  // The front door of the real server hands sockets over this way.
  const door = net.createServer((socket) => secure.server.emit("connection", socket));
  await new Promise((resolve) => door.listen(0, "0.0.0.0", resolve));
  t.after(() => door.close());
  const ca = await fs.readFile(env.NOYAU_CA_CERT);
  // The client checks what a browser with an exception checks: the very certificate, under its own address.
  const meet = (host) => new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port: door.address().port, ca, checkServerIdentity: () => undefined }, () => { resolve(socket.getPeerCertificate().fingerprint256); socket.destroy(); });
    socket.once("error", reject);
  });
  assert.equal(await meet("127.0.0.1"), first);
  assert.equal(await move(on(other)), true);
  await secure.reload();
  const second = await fingerprint();
  assert.notEqual(second, first);
  assert.equal(await meet("127.0.0.1"), first);
  assert.equal(await meet(other), second);
  assert.equal(await meet("127.0.0.1"), first, "after another address was served");
  assert.equal(await move(on()), false);
  await secure.reload();
  assert.equal(await meet("127.0.0.1"), first);
});
