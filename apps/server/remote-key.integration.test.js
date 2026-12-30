// SPDX-License-Identifier: AGPL-3.0-only
// What someone holding the access key, or no credentials at all, gets from the Internet on a real server.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import WebSocket from "ws";
import { agentToken } from "./agent-tokens.js";
import { createSessionToken } from "./security.js";
import { NET, options, PASSWORD, setup } from "./test-support/sign-in.js";

test("the access key and what it can sign are refused from the Internet on every kind of route", options, async (t) => {
  const { master, call, port, alex, data } = await setup(t);
  const forged = createSessionToken({ profileId: "alex" }, master);
  const forgedUnknown = createSessionToken({ profileId: "alex", sessionId: crypto.randomBytes(16).toString("hex") }, master);
  const agent = agentToken(master, "alex-agent");
  const routes = [["GET", "/api/profiles"], ["GET", "/api/sessions"], ["GET", "/api/admin/users"], ["GET", "/api/files/tree"], ["GET", "/api/projects/project-atlas-aaaaaa/files/x"], ["GET", "/api/projects/project-atlas-aaaaaa/files/x?download=1"], ["POST", "/api/ws-ticket"], ["POST", "/api/hooks/notify"], ["POST", "/api/mcp"], ["GET", "/api/voice/events"], ["GET", "/api/server-config"], ["GET", "/api/auth/api-tokens"], ["GET", "/api/health"]];
  for (const [method, url] of routes) {
    const json = method === "POST" ? {} : undefined;
    for (const [label, token] of Object.entries({ key: master, forged, forgedUnknown, agent, guess: "a-wrong-key" })) assert.equal((await call(method, url, { from: NET, token, json })).status, 401, `${label} on ${method} ${url}`);
    assert.equal((await call(method, `${url}${url.includes("?") ? "&" : "?"}token=${master}&access_token=${master}`, { from: NET, json })).status, 401, `query on ${url}`);
    assert.equal((await call(method, url, { from: NET, cookie: `noyau_session=${encodeURIComponent(forged)}`, json })).status, 401, `forged cookie on ${url}`);
  }
  const refused = await call("GET", "/api/profiles", { from: NET, token: master });
  const guessed = await call("GET", "/api/profiles", { from: NET, token: "a-wrong-key" });
  assert.match(refused.data.error, /Sign in, or use an API token/);
  assert.deepEqual(refused.data, guessed.data, "a wrong key reads the same");
  assert.equal((await call("GET", "/api/auth/session", { from: NET, token: master })).status, 401);

  const socket = (url, headers) => new Promise((resolve) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}${url}`, { rejectUnauthorized: false, headers });
    ws.on("open", () => { ws.terminate(); resolve("open"); }); ws.on("unexpected-response", (_request, response) => { ws.terminate(); resolve(response.statusCode); }); ws.on("error", () => resolve("closed"));
  });
  for (const url of ["/ws/session-changes", "/ws/terminal/alex-agent?cols=80&rows=24", "/ws/voice"]) for (const bearer of [master, forged, agent]) assert.notEqual(await socket(url, { ...NET, origin: `https://127.0.0.1:${port}`, authorization: `Bearer ${bearer}` }), "open", url);
  assert.equal(await socket("/ws/session-changes", { origin: `https://127.0.0.1:${port}`, authorization: `Bearer ${master}` }), "open", "at home it still opens");

  assert.equal((await alex("PUT", "/api/server-config", { json: { remoteAccessKey: true } })).status, 200);
  assert.equal(JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8").catch(() => "{}")).remoteAccessKey, undefined, "not editable over HTTP");
  const journal = await fs.readFile(path.join(data, "admin-audit.jsonl"), "utf8");
  assert.match(journal, /access-key\.refused/);
  assert.ok(!journal.includes(master), "the key is never written");
  assert.equal(journal.split("\n").filter((line) => line.includes("access-key.refused") && line.includes('"/api/profiles"')).length, 1, "one entry per route family");
});

test("the way back is a setting on the computer", options, async (t) => {
  const { master, call } = await setup(t, { env: { NOYAU_REMOTE_ACCESS_KEY: "true" } });
  assert.equal((await call("GET", "/api/profiles", { from: NET, token: master })).status, 200);
});

test("a client that still holds the access key repairs itself at home, commands open no session", options, async (t) => {
  const { master, call, data } = await setup(t);
  const count = async () => Object.keys(JSON.parse(await fs.readFile(path.join(data, "login-sessions.json"), "utf8"))).length;
  const before = await count();
  const command = await call("GET", "/api/auth/session", { token: master });
  assert.deepEqual([command.status, command.data.token], [200, undefined], "never handed back");
  assert.equal(await count(), before, "a command opens no session");
  const app = await call("GET", "/api/auth/session", { token: master, from: { "x-noyau-profile": "alex" } });
  assert.equal(app.status, 200);
  assert.ok(app.data.token && app.data.token !== master);
  assert.equal(await count(), before + 1);
  assert.equal((await call("GET", "/api/profiles", { from: NET, token: app.data.token })).status, 200, "the new session works from the Internet");
  const again = await call("GET", "/api/auth/session", { token: app.data.token, from: { "x-noyau-profile": "alex" } });
  assert.equal(again.data.token, app.data.token);
  assert.equal(await count(), before + 1, "once");
});

test("cookies from before numbered entries: known, then all void at once", options, async (t) => {
  const { master, sam, signIn, call } = await setup(t);
  const mac = crypto.createHmac("sha256", master).update("known-device:sam").digest("base64url").slice(0, 32);
  const legacy = `noyau_device=${Buffer.from("sam").toString("base64url")}.${mac}`;
  assert.equal((await signIn(NET, { cookie: legacy })).status, 200, "a device known before the update stays known");
  const alexMac = crypto.createHmac("sha256", master).update("known-device:alex").digest("base64url").slice(0, 32);
  assert.equal((await call("POST", "/api/auth", { from: NET, cookie: `noyau_device=${Buffer.from("alex").toString("base64url")}.${alexMac}`, json: { password: master } })).status, 202, "the access key signs these cookies, so they do not help it");
  assert.equal((await sam("POST", "/api/auth/sessions/sign-out-others", { json: { password: PASSWORD } })).status, 200);
  assert.equal((await signIn(NET, { cookie: legacy })).status, 202);
});

test("strangers from the Internet get no version, certificate or address", options, async (t) => {
  const { call, sam, dir } = await setup(t, { prepare: async ({ dir: folder }) => fs.writeFile(path.join(folder, "ca.cer"), "test certificate") });
  const known = (await call("GET", "/version.json")).data;
  assert.ok(known.version && known.release);
  const seen = (await call("GET", "/version.json", { from: NET })).data;
  assert.deepEqual([seen.version, seen.release], [undefined, undefined]);
  assert.ok("build" in seen && "entry" in seen && seen.minApp && seen.sourceUrl, "what installed apps update from stays");
  assert.ok(!JSON.stringify(seen).includes(known.version));
  assert.equal((await call("GET", "/noyau-ca.cer", { from: NET })).status, 404);
  assert.deepEqual((await call("GET", "/api/exposure/probe", { from: NET })).data, { ok: true });
  assert.ok((await call("GET", "/api/exposure/probe")).data.instance);
  assert.ok(dir && sam);
});

