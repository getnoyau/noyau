// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureLocalTls, refreshLocalTls, staleReason } from "./local-tls.js";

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
