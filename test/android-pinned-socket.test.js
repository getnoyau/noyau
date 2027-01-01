// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { WebSocketServer } from "ws";

// The Android app's pinned socket on a plain JVM, with the real NoyauPins and NoyauPinnedTrust. Not an emulator or a
// phone. NOYAU_ANDROID_JARS: a folder holding okhttp, okio-jvm and kotlin-stdlib; skipped without it.
const jars = process.env.NOYAU_ANDROID_JARS || "";
const root = path.resolve(import.meta.dirname, "..");
const java = path.join(root, "apps/mobile/android/app/src/main/java/com/getnoyau/app");
const run = promisify(execFile);

test("Android pinned socket: right key, wrong key, no pin", { skip: !jars || !existsSync(jars) }, async (t) => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-android-socket-"));
  t.after(() => fs.rm(work, { recursive: true, force: true }));
  const classpath = (await fs.readdir(jars)).filter((name) => name.endsWith(".jar")).map((name) => path.join(jars, name)).join(path.delimiter);
  const stubs = path.join(root, "test/android-socket");
  execFileSync("javac", ["-d", path.join(work, "classes"), "-cp", classpath,
    ...["content/Context", "content/SharedPreferences", "util/Base64", "annotation/SuppressLint"].map((name) => path.join(stubs, "android", `${name}.java`)),
    ...["NoyauPins", "NoyauPinnedTrust", "NoyauWebSocket"].map((name) => path.join(java, `${name}.java`)), path.join(stubs, "Harness.java")]);
  // A name that does not match the address, as after a change of network: the key alone identifies the computer.
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=elsewhere", "-keyout", path.join(work, "key.pem"), "-out", path.join(work, "cert.pem")], { stdio: "ignore" });
  const cert = await fs.readFile(path.join(work, "cert.pem"));
  const pin = crypto.createHash("sha256").update(new crypto.X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");

  const upgrades = [];
  const server = https.createServer({ cert, key: await fs.readFile(path.join(work, "key.pem")) });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket, request) => {
    upgrades.push(request.headers.origin);
    socket.on("message", (data, isBinary) => socket.send(isBinary ? `bytes ${data.toString("hex")}` : `text ${data}`));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { sockets.close(); server.close(); });
  const origin = `https://127.0.0.1:${server.address().port}`;
  const connect = async (...args) => (await run("java", ["-cp", [path.join(work, "classes"), classpath].join(path.delimiter), "com.getnoyau.app.Harness", ...args])).stdout.trim().split("\n");
  const url = `${origin.replace("https", "wss")}/ws/terminal/agent`;

  assert.deepEqual(await connect(url, origin, pin), ["open", "message text hello", "message bytes 00ff10"]);
  assert.deepEqual(upgrades, ["https://localhost"]);
  assert.deepEqual(await connect(url, origin, `${"A".repeat(43)}=`), ["close"]);
  assert.deepEqual(await connect(url), ["refused"]);
  assert.deepEqual(await connect(url.replace("/ws/terminal/agent", "/api/anything"), origin, pin), ["refused"]);
  assert.equal(upgrades.length, 1, "a wrong key or no pin never reaches the server's socket");

  // Requests: the key stands in for the name, and nothing else does.
  const request = async (target, { pinned, key, trusted }) => (await run("java", ["-Dmode=https", ...(trusted ? [`-Djavax.net.ssl.trustStore=${trusted}`, "-Djavax.net.ssl.trustStorePassword=changeit"] : []),
    "-cp", [path.join(work, "classes"), classpath].join(path.delimiter), "com.getnoyau.app.Harness", `${target}/api/auth/session`, ...(pinned ? [pinned, key] : [])])).stdout.trim();
  server.on("request", (_request, response) => response.end("ok"));
  assert.equal(await request(origin, { pinned: origin, key: pin }), "status 200", "right key, a name that does not match");
  assert.equal(await request(origin, { pinned: origin, key: `${"A".repeat(43)}=` }), "refused", "wrong key");
  assert.equal(await request(origin, {}), "refused", "no pin, unknown certificate");

  // The attack: a certificate with the right name that the system trusts, but not the pinned key.
  const other = (file) => path.join(work, file);
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", other("named-key.pem"), "-out", other("named.pem")], { stdio: "ignore" });
  execFileSync("keytool", ["-importcert", "-noprompt", "-alias", "named", "-file", other("named.pem"), "-keystore", other("trusted.p12"), "-storepass", "changeit", "-storetype", "PKCS12"], { stdio: "ignore" });
  execFileSync("keytool", ["-importcert", "-noprompt", "-alias", "elsewhere", "-file", other("cert.pem"), "-keystore", other("trusted.p12"), "-storepass", "changeit", "-storetype", "PKCS12"], { stdio: "ignore" });
  const named = https.createServer({ cert: await fs.readFile(other("named.pem")), key: await fs.readFile(other("named-key.pem")) }, (_request, response) => response.end("ok"));
  const attacked = [];
  new WebSocketServer({ server: named }).on("connection", () => attacked.push("socket"));
  await new Promise((resolve) => named.listen(0, "127.0.0.1", resolve));
  t.after(() => named.close());
  const impostor = `https://127.0.0.1:${named.address().port}`;
  const trusted = other("trusted.p12");
  assert.equal(await request(impostor, { trusted }), "status 200", "without a pin, the system's trust and name decide");
  assert.equal(await request(impostor, { pinned: impostor, key: pin, trusted }), "refused", "right name, wrong key");
  assert.deepEqual(await connect(`${impostor.replace("https", "wss")}/ws/terminal/agent`, impostor, pin), ["close"]);
  assert.deepEqual(attacked, []);
  // Without a pin, a trusted certificate for another name stays refused.
  assert.equal(await request(origin, { trusted }), "refused", "no pin, trusted certificate, wrong name");

  // A failure faster than the call: reported, and the id is free again.
  const fast = (await run("java", ["-Dmode=fast-failure", "-cp", [path.join(work, "classes"), classpath].join(path.delimiter), "com.getnoyau.app.Harness", url, origin, pin])).stdout.trim().split("\n");
  assert.deepEqual(fast, ["close", "accepted", "close", "accepted"]);
});
