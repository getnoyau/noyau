// SPDX-License-Identifier: AGPL-3.0-only
// A device signed out loses what it still has open: sockets, native sockets and event streams, and nothing of the other devices.
import assert from "node:assert/strict";
import https from "node:https";
import test from "node:test";
import WebSocket from "ws";
import { ATLAS, hasTmux, request, startServer } from "./test-support/real-server.js";

const PASSWORD = "motdepasse-test-1";
const settled = (promise, ms = 1_500) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, "still open"))]);

test("a revoked device loses its open terminal, sockets and event streams at once", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { port, alex } = await startServer(t);
  const created = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Terminal", projectId: ATLAS, shared: true } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const agentId = created.data.session.id;
  const login = async () => (await request(port, "", "POST", "/api/auth", { json: { profileId: "sam", password: PASSWORD } })).data.token;

  const socket = (path, options) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}${path}`, { rejectUnauthorized: false, ...options });
    t.after(() => ws.terminate());
    const closed = new Promise((done) => ws.once("close", (code) => done(code)));
    ws.once("open", () => resolve({ ws, closed }));
    ws.once("error", reject);
  });
  const stream = (token) => new Promise((resolve, reject) => {
    const req = https.request({ host: "127.0.0.1", port, path: "/api/voice/events?client=c1", headers: { authorization: `Bearer ${token}` }, rejectUnauthorized: false }, (response) => {
      response.resume();
      resolve({ closed: new Promise((done) => { response.once("close", () => done("closed")); response.once("error", () => {}); }) });
    });
    t.after(() => req.destroy());
    req.on("error", reject);
    req.end();
  });
  // Everything a device keeps open. The native app opens its socket with a ticket, without its token.
  const device = async () => {
    const token = await login();
    const auth = { headers: { authorization: `Bearer ${token}`, origin: `https://127.0.0.1:${port}` } };
    const { ticket } = (await request(port, token, "POST", "/api/mobile/ws-ticket", { json: { path: "/ws/session-changes" } })).data;
    const open = {
      terminal: await socket(`/ws/terminal/${agentId}`, auth),
      changes: await socket("/ws/session-changes", auth),
      native: await socket(`/ws/session-changes?ticket=${ticket}`, { headers: { origin: "capacitor://localhost" } }),
      stream: await stream(token),
    };
    const id = (await request(port, token, "GET", "/api/auth/sessions")).data.sessions.find((session) => session.current).id;
    return { token, id, ends: async (ms) => Object.fromEntries(await Promise.all(Object.entries(open).map(async ([name, item]) => [name, await settled(item.closed, ms)]))) };
  };
  const cut = { terminal: 4401, changes: 4401, native: 4401, stream: "closed" };
  const kept = { terminal: "still open", changes: "still open", native: "still open", stream: "still open" };

  const lost = await device(), mine = await device();
  assert.equal((await request(port, mine.token, "DELETE", `/api/auth/sessions/${lost.id}`, { json: { password: PASSWORD } })).status, 200);
  assert.deepEqual(await lost.ends(), cut, "one device revoked");
  assert.deepEqual(await mine.ends(2_500), kept, "the device that revokes keeps its own, past the periodic check");

  const other = await device();
  const changed = await request(port, mine.token, "POST", "/api/profiles/sam/password", { json: { password: "nouveau-secret-9", currentPassword: PASSWORD } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.deepEqual(await other.ends(), cut, "password changed elsewhere");

  const out = await request(port, mine.token, "POST", "/api/logout");
  assert.ok(out.status < 300, `the sign-out itself is answered: ${out.status}`);
  assert.deepEqual(await mine.ends(), cut, "signed out");
});

// The iOS app falls back to the WebView's own socket for a server its pinned socket refuses.
test("the WebView's origin opens a terminal with a ticket, and not without one", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { port, alex } = await startServer(t);
  const created = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Terminal", projectId: ATLAS, shared: true } });
  const path = `/ws/terminal/${created.data.session.id}`;
  const token = (await request(port, "", "POST", "/api/auth", { json: { profileId: "sam", password: PASSWORD } })).data.token;
  const open = (query) => new Promise((resolve) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}${path}${query}`, { rejectUnauthorized: false, headers: { origin: "capacitor://localhost" } });
    t.after(() => ws.terminate());
    ws.once("open", () => resolve("open"));
    ws.once("error", () => resolve("refused"));
  });
  const { ticket } = (await request(port, token, "POST", "/api/mobile/ws-ticket", { json: { path } })).data;
  assert.equal(await open(`?ticket=${ticket}`), "open");
  assert.equal(await open(""), "refused");
});
