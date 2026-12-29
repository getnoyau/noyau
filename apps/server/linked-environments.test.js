// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { LinkedEnvironmentsStore } from "./linked-environments.js";
import { linkedEnvironmentsRoutes } from "./linked-environments-routes.js";

test("the token of a linked environment stays with its host", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LinkedEnvironmentsStore(path.join(dir, "environments.json"), crypto.randomBytes(32).toString("base64url"));
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  assert.equal((await store.update(id, { name: "Lab 2", url: "https://lab.example.com/" })).hasToken, true);
  assert.equal(store.tokenFor(store.getRaw(id)), "ny-lab-token");
  assert.equal((await store.update(id, { url: "https://other.example.com" })).hasToken, false);
  assert.equal(store.tokenFor(store.getRaw(id)), "");
  assert.equal((await store.update(id, { url: "https://third.example.com", token: "ny-third" })).hasToken, true);
  assert.equal(store.tokenFor(store.getRaw(id)), "ny-third");
});

// `openssl rand -hex 16` gives a 32-character access token: that very text is the cipher key, here and in the files already saved.
test("a 32-character access token: a linked environment's token is written, read back, and still opens once saved by an earlier version", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const secret = "0123456789abcdef".repeat(2);
  const file = path.join(dir, "environments.json");
  const store = new LinkedEnvironmentsStore(file, secret);
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  const reopened = new LinkedEnvironmentsStore(file, secret);
  await reopened.load();
  assert.equal(reopened.tokenFor(reopened.getRaw(id)), "ny-lab-token");

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify({ token: "ny-earlier" })), cipher.final()]);
  assert.equal(reopened.tokenFor({ sealedToken: { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") } }), "ny-earlier");
});

test("a linked environment is reached in clear only on the local network", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LinkedEnvironmentsStore(path.join(dir, "environments.json"), crypto.randomBytes(32).toString("base64url"));
  for (const url of ["http://lab.example.com", "http://8.8.8.8:4242", "http://[2606:4700::1]", "http://192.168.1.5.evil.example", "ftp://localhost", "nonsense"]) await assert.rejects(store.add({ name: "Lab", url }), { statusCode: 400 }, url);
  for (const url of ["https://lab.example.com", "http://localhost:4242", "http://10.0.0.5:4242", "http://100.100.1.2:4242", "http://[fd00::1]:4242", "http://studio.local:4242", "http://studio:4242"]) assert.equal((await store.add({ name: "Lab", url })).url, url);
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  await assert.rejects(store.update(id, { url: "http://lab.example.com" }), /https/);
  assert.equal(store.tokenFor(store.getRaw(id)), "ny-lab-token");
});

test("an address saved in clear by an earlier version receives neither the token nor the conversation", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LinkedEnvironmentsStore(path.join(dir, "environments.json"), crypto.randomBytes(32).toString("base64url"));
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  store.getRaw(id).url = "http://lab.example.com";
  const sent = [];
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => (String(url).startsWith("http://lab.") ? (sent.push(url), Promise.resolve(Response.json({}))) : realFetch(url, init)));
  const app = express();
  app.use(express.json());
  app.use(linkedEnvironmentsRoutes({ store, isPrimary: () => true, tmux: { list: async () => [{ id: "a1", name: "Agent", assistant: "claude", cwd: "/w" }] }, sessionStore: { get: () => ({ name: "Agent" }) }, sessionHandover: { prompt: async () => ({ prompt: "history" }) } }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const answer = await realFetch(`http://127.0.0.1:${server.address().port}/${id}/handoff`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "a1" }) });
  assert.equal(answer.status, 400);
  assert.deepEqual(sent, []);
});

test("a name that resolves to private addresses (VPN, own domain) still works in clear", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const names = { "studio.tail1234.ts.net": ["100.101.102.103", "fd7a:115c:a1e0::1"], "noyau.example.org": ["10.8.0.2"], "mixed.example.org": ["10.8.0.2", "8.8.8.8"] };
  const lookup = async (host) => (names[host] || []).map((address) => ({ address }));
  const store = new LinkedEnvironmentsStore(path.join(dir, "environments.json"), crypto.randomBytes(32).toString("base64url"), { network: { lookup } });
  for (const url of ["http://studio.tail1234.ts.net:4242", "http://noyau.example.org:4242"]) assert.equal((await store.add({ name: "Lab", url })).url, url);
  for (const url of ["http://mixed.example.org:4242", "http://unknown.example.org:4242"]) await assert.rejects(store.add({ name: "Lab", url }), { statusCode: 400 }, url);
});
