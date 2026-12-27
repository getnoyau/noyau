// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureLocalTls, localAltNames, localCaPermitted, refreshLocalTls, staleReason } from "./local-tls.js";

const v4 = (address) => [{ family: "IPv4", address, internal: false }];

test("staleReason names a VPN address the certificate lacks, and a near expiry", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tls-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = {};
  await ensureLocalTls(dir, env);
  const pem = await fs.readFile(env.NOYAU_TLS_CERT, "utf8");
  assert.equal(staleReason(pem), null);
  const withVpn = { ...os.networkInterfaces(), wg9: v4("10.250.0.9") };
  assert.equal(staleReason(pem, withVpn), "missing IP:10.250.0.9");
  assert.equal(staleReason(pem, os.networkInterfaces(), os.hostname(), Date.now() + 820 * 86_400_000), "expiring");
  assert.equal(staleReason("not a cert"), "unreadable");
  assert.match(localAltNames(withVpn), /IP:10\.250\.0\.9/);
  const withBridges = { ...os.networkInterfaces(), docker0: v4("172.17.0.1"), "br-3f2a9c1d7e44": v4("172.26.0.1"), veth12ab: v4("172.26.0.9"), virbr0: v4("192.168.122.1") };
  assert.equal(staleReason(pem, withBridges), null);
  assert.doesNotMatch(localAltNames(withBridges), /172\.17\.0\.1|172\.26\.0\.|192\.168\.122\.1/);
});

test("refreshLocalTls reissues with the same key and authority, and leaves an admin's certificate alone", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tls-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = {};
  await ensureLocalTls(dir, env);
  assert.equal(await refreshLocalTls(dir, env), false, "fresh certificate: nothing to do");
  const before = new crypto.X509Certificate(await fs.readFile(env.NOYAU_TLS_CERT));
  // Simulate a certificate issued before the current addresses existed: one naming only localhost.
  const key = path.join(dir, "tls", "server-key.pem"), csr = path.join(dir, "tls", "old.csr"), ext = path.join(dir, "tls", "old.ext");
  const { execFileSync } = await import("node:child_process");
  execFileSync("openssl", ["req", "-new", "-key", key, "-out", csr, "-subj", "/CN=Noyau"]);
  await fs.writeFile(ext, "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
  execFileSync("openssl", ["x509", "-req", "-in", csr, "-CA", path.join(dir, "tls", "ca-cert.cer"), "-CAkey", path.join(dir, "tls", "ca-key.pem"), "-CAcreateserial", "-out", env.NOYAU_TLS_CERT, "-days", "825", "-extfile", ext], { stdio: "ignore" });
  // An install from before certificates were kept has no history.
  await fs.rm(path.join(dir, "tls", "issued"), { recursive: true });
  const hasLan = Object.values(os.networkInterfaces()).flat().some((item) => item?.family === "IPv4" && !item.internal);
  if (!hasLan) return;
  assert.equal(await refreshLocalTls(dir, env), true);
  const after = new crypto.X509Certificate(await fs.readFile(env.NOYAU_TLS_CERT));
  assert.equal(staleReason(after.toString()), null);
  assert.ok(after.publicKey.equals(before.publicKey), "same key: runner pin unchanged");
  assert.ok(after.verify(new crypto.X509Certificate(await fs.readFile(path.join(dir, "tls", "ca-cert.cer"))).publicKey), "signed by the same local authority");
  assert.equal(await refreshLocalTls(dir, { NOYAU_TLS_CERT: "/elsewhere/cert.pem" }), false, "admin certificate untouched");
});

test("a new local authority only vouches for this machine's names, private networks and the configured public name", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tls-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = {};
  await ensureLocalTls(dir, env, { extraNames: ["noyau.example.org", "203.0.113.7"] });
  const { execFileSync } = await import("node:child_process");
  const ca = path.join(dir, "tls", "ca-cert.cer"), caKey = path.join(dir, "tls", "ca-key.pem");
  const text = execFileSync("openssl", ["x509", "-in", ca, "-noout", "-text"], { encoding: "utf8" });
  assert.match(text, /pathlen:0/);
  assert.match(text, /Name Constraints: critical/);
  assert.match(text, /DNS:noyau\.example\.org/);
  assert.match(text, /IP:203\.0\.113\.7\/255\.255\.255\.255/);
  const verify = (file) => { try { execFileSync("openssl", ["verify", "-CAfile", ca, file], { stdio: "pipe" }); return true; } catch { return false; } };
  assert.ok(verify(env.NOYAU_TLS_CERT), "Noyau's own certificate stays valid");
  const issue = (san, name) => {
    const key = path.join(dir, `${name}.key`), csr = path.join(dir, `${name}.csr`), ext = path.join(dir, `${name}.ext`), cert = path.join(dir, `${name}.pem`);
    execFileSync("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", csr, "-subj", `/CN=${name}`], { stdio: "ignore" });
    return { cert, csr, ext };
  };
  for (const [san, ok] of [["DNS:www.google.com", false], ["IP:8.8.8.8", false], ["DNS:noyau.example.org", true], ["DNS:nas.local", true], ["IP:192.168.1.20", true]]) {
    const { cert, csr, ext } = issue(san, `c${san.replace(/\W/g, "")}`);
    await fs.writeFile(ext, `subjectAltName=${san}\nextendedKeyUsage=serverAuth\n`);
    execFileSync("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-CAcreateserial", "-out", cert, "-days", "30", "-extfile", ext], { stdio: "ignore" });
    assert.equal(verify(cert), ok, san);
  }
  assert.ok(!localCaPermitted({}, "box", ["bad name!", "10.1.2.3"]).some((entry) => entry.includes("10.1.2.3/255.255.255.255")), "private addresses are already covered by their range");
});
