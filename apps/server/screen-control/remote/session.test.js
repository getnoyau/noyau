// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import { createRemoteScreen, inputRequests } from "./session.js";
import { remoteScreenSocket } from "./socket.js";
import { createUnlockTickets } from "./unlock.js";
import { remoteScreenRoutes } from "../../routes/remote-screen.js";
import { createIdentityCheck } from "../../http/confirm-identity.js";
import { HelperClient } from "../drivers/macos/helper-client.js";

const GEOMETRY = { width: 1920, height: 1080, originX: 0, originY: 0, screenWidth: 2560, screenHeight: 1440 };
const tick = (ms = 20) => new Promise((resolve) => { setTimeout(resolve, ms); });

function fakeHelper() {
  const clients = [];
  const connect = async (onEvent) => {
    const client = {
      calls: [], isClosed: false, onEvent,
      async request(cmd, fields = {}) {
        client.calls.push([cmd, fields]);
        await tick(1);
        return { result: cmd === "screenStart" ? GEOMETRY : cmd === "clipboardText" ? "copied words" : true };
      },
      close() { client.isClosed = true; },
    };
    client.exited = new Promise((resolve) => { client.leave = resolve; });
    clients.push(client);
    return { client };
  };
  return { clients, connect };
}
function viewer() {
  const seen = { messages: [], pictures: [], closed: [] };
  return { seen, message: (m) => seen.messages.push(m), picture: (...p) => seen.pictures.push(p), closed: (r) => seen.closed.push(r) };
}
async function opened(options = {}) {
  const helper = fakeHelper();
  const log = [];
  const screenLog = [];
  const remote = createRemoteScreen({ connect: helper.connect, takeScreen: async () => screenLog.push("take"), giveScreenBack: () => screenLog.push("give"), record: (action, actorId, details) => log.push({ action, actorId, ...details }), copyWaitMs: 1, ...options });
  const page = viewer();
  const session = await remote.open(page, { actorId: "admin", device: "Phone", address: "192.168.1.5" });
  const [video, input] = helper.clients.slice(-2);
  return { helper, remote, page, session, video, input, log, screenLog };
}

test("a place is a fraction of the picture and becomes pixels of the screen; nothing unknown reaches the helper", () => {
  const at = { originX: 100, originY: 0, screenWidth: 2560, screenHeight: 1440 };
  assert.deepEqual(inputRequests({ t: "move", x: 0, y: 1 }, at), [["move", { x: 100, y: 1439 }]]);
  assert.deepEqual(inputRequests({ t: "move", x: 7, y: -1 }, at), [["move", { x: 2659, y: 0 }]]);
  assert.deepEqual(inputRequests({ t: "down", button: "left", x: 0, y: 0, modifiers: ["Meta", "rm"] }, at)[1], ["button", { name: "left", down: true, modifiers: ["Meta"] }]);
  assert.deepEqual(inputRequests({ t: "scroll", dx: 9999, dy: "x" }, at), [["scroll", { dx: 2000, dy: 0 }]]);
  for (const bad of [{ t: "down", button: "x" }, { t: "key", combo: "a".repeat(61) }, { t: "text", text: "" }, { t: "capture" }, { t: "quit" }, {}]) assert.deepEqual(inputRequests(bad, at), [], JSON.stringify(bad));
});

test("opening takes the screen from agents, shows the banner, records it and passes pictures on", async () => {
  const { page, video, input, log, screenLog, remote } = await opened();
  assert.deepEqual(screenLog, ["take"]);
  assert.deepEqual(input.calls[0], ["banner", { name: "Phone" }]);
  assert.deepEqual(video.calls[0], ["screenStart", { maxWidth: 1920, bitrate: 8_000_000 }]);
  assert.deepEqual(page.seen.messages.at(-1), { t: "started", width: 1920, height: 1080 });
  video.onEvent({ event: "picture", number: 1, key: true, codec: "avc1.64002a", data: Buffer.from([1]) });
  video.onEvent({ event: "picture", number: 2, key: false, data: Buffer.from([2]) });
  assert.deepEqual(page.seen.messages.at(-1), { t: "codec", codec: "avc1.64002a" });
  assert.deepEqual(page.seen.pictures.map(([isKey, number]) => [isKey, number]), [[true, 1], [false, 2]]);
  assert.equal(log[0].action, "remote-screen-start");
  assert.equal(remote.state().device, "Phone");
});

test("input goes in the order it was sent, waiting moves collapse into the newest, and copy gives the text back", async () => {
  const { session, input, page, video } = await opened();
  input.calls.length = 0;
  for (const x of [0.1, 0.2, 0.3, 0.4]) session.message({ t: "move", x, y: 0 });
  session.message({ t: "down", button: "left", x: 0.4, y: 0 });
  session.message({ t: "up", button: "left", x: 0.4, y: 0 });
  session.message({ t: "copy" });
  session.message({ t: "ack", number: 3 });
  await tick(100);
  assert.deepEqual(input.calls.map(([cmd]) => cmd), ["move", "move", "button", "move", "button", "press", "clipboardText"]);
  assert.equal(input.calls[0][1].x, 0.4 * 2559, "only the newest waiting place is sent");
  assert.deepEqual(page.seen.messages.at(-1), { t: "clipboard", text: "copied words" });
  assert.deepEqual(video.calls.at(-1), ["screenAck", { number: 3 }]);
});

test("it ends by Stop, by the keys at the computer, when the helper leaves and after a while without input, and lets go of everything", async () => {
  for (const [end, reason] of [
    [async ({ remote }) => remote.stop(), "stopped"],
    [async ({ input }) => input.onEvent({ event: "input", kind: "stop" }), "stopped-at-computer"],
    [async ({ video }) => video.onEvent({ event: "screenLost" }), "screen-lost"],
    [async ({ video }) => video.leave(), "helper-gone"],
    [async () => tick(120), "idle"],
  ]) {
    const session = await opened({ idleMs: 60 });
    // The person moving the mouse at the computer does not end it.
    session.input.onEvent({ event: "input", kind: "motion" });
    assert.deepEqual(session.page.seen.closed, []);
    await end(session);
    await tick();
    assert.deepEqual(session.page.seen.closed, [reason]);
    assert.equal(session.video.isClosed && session.input.isClosed, true, reason);
    assert.deepEqual(session.screenLog, ["take", "give"], reason);
    assert.equal(session.log.at(-1).reason, reason);
    assert.equal(session.remote.state(), null);
  }
});

test("one driver at a time: a second page takes over and agents stay off meanwhile", async () => {
  const first = await opened();
  const second = viewer();
  await first.remote.open(second, { actorId: "admin", device: "Laptop" });
  assert.deepEqual(first.page.seen.closed, ["taken-over"]);
  assert.equal(first.remote.state().device, "Laptop");
  assert.equal(first.screenLog.at(-1), "take");
});

test("a picture's bytes follow its event on the helper's connection", async () => {
  const events = [];
  const script = "const out = (o, b) => { process.stdout.write(JSON.stringify(b ? { ...o, bytes: b.length } : o) + '\\n'); if (b) process.stdout.write(b); }; out({ event: 'ready' }); out({ event: 'picture', number: 1, key: true }, Buffer.from('a\\nb')); out({ event: 'input', kind: 'key' }); setTimeout(() => {}, 5000);";
  const client = new HelperClient({ command: process.execPath, args: ["-e", script], onEvent: (event) => events.push(event) });
  await client.ready;
  for (let i = 0; events.length < 2 && i < 100; i += 1) await tick();
  client.close();
  assert.deepEqual(events.map((e) => [e.event, e.data?.toString()]), [["picture", "a\nb"], ["input", undefined]]);
});

test("the screen opens only with the ticket of a password or passkey confirmation; the server's token is not one", async (t) => {
  const tickets = createUnlockTickets();
  const profiles = { getPublic: () => ({ hasPassword: true }), authenticate: (password, id, master) => (password === "profile password" || (master && password === master) ? { id } : null) };
  const identityCheck = createIdentityCheck({ name: "remote-screen", profiles, secret: "", throttle: { retryAfter: () => 0, fail() {}, clear() {} }, rp: () => ({}) });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { Object.assign(request, JSON.parse(request.get("x-who") || "{}")); next(); });
  app.use(remoteScreenRoutes({ remoteScreen: { state: () => null, stop: async () => {} }, tickets, identityCheck, isAvailable: () => true, primaryProfileId: "admin", isEnabled: () => true, setEnabled: async () => {} }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const post = (who, body) => fetch(`http://127.0.0.1:${server.address().port}/api/remote-screen/unlock`, { method: "POST", headers: { "x-who": JSON.stringify(who), "content-type": "application/json" }, body: JSON.stringify(body) });
  const owner = { profile: { id: "admin" }, loginSessionId: "s1" };
  for (const who of [{ profile: { id: "other" } }, { ...owner, apiTokenId: "t" }, { ...owner, agentSessionId: "a" }]) assert.equal((await post(who, { password: "profile password" })).status, 403);
  const refused = await post(owner, { password: "the server access token" });
  assert.equal(refused.status, 401);
  assert.equal((await refused.json()).confirmRequired, true);
  const { ticket } = await (await post(owner, { password: "profile password" })).json();
  assert.equal(tickets.use(ticket, { profileId: "admin", loginId: "s1" }), true);
  assert.equal(tickets.use(ticket, { profileId: "admin", loginId: "another sign-in" }), false);
});

test("a ticket lasts while it is used and goes after 15 minutes without", () => {
  let time = 0;
  const tickets = createUnlockTickets({ now: () => time, ttlMs: 100 });
  const who = { profileId: "admin", loginId: "s" };
  const ticket = tickets.issue(who);
  for (time of [90, 180]) assert.equal(tickets.use(ticket, who), true);
  time = 281;
  assert.equal(tickets.use(ticket, who), false);
});

test("the socket opens with a good ticket only, frames the pictures and ends the screen when the page leaves", async (t) => {
  const helper = fakeHelper();
  const remote = createRemoteScreen({ connect: helper.connect });
  const tickets = createUnlockTickets();
  const ticket = tickets.issue({ profileId: "admin", loginId: "s1" });
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  const handle = remoteScreenSocket({ remoteScreen: remote, tickets, isEnabled: () => true });
  server.on("connection", (websocket) => handle(websocket, { profileId: "admin", loginSessionId: "s1", socket: {} }));
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const dial = async (open) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
    const got = { text: [], binary: [], code: null };
    socket.on("message", (data, isBinary) => (isBinary ? got.binary.push(data) : got.text.push(JSON.parse(data))));
    socket.on("close", (code) => { got.code = code; });
    await new Promise((resolve) => socket.once("open", resolve));
    socket.send(JSON.stringify(open));
    await tick(80);
    return { socket, got };
  };
  const bad = await dial({ t: "open", ticket: "nope" });
  assert.equal(bad.got.code, 4401);
  assert.equal(helper.clients.length, 0);
  const good = await dial({ t: "open", ticket, device: "Phone" });
  assert.equal(good.got.text.at(-1).t, "started");
  helper.clients[0].onEvent({ event: "picture", number: 258, key: true, data: Buffer.from([9, 9]) });
  await tick(50);
  assert.deepEqual([...good.got.binary[0]], [1, 0, 0, 1, 2, 9, 9]);
  good.socket.close();
  await tick(80);
  assert.equal(remote.state(), null);
});
