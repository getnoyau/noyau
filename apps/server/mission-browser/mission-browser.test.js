// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { MissionBrowsers } from "./manager.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { isBlockedTarget, missionBrowserUrl } from "./session.js";
import { findFfmpeg, frameRepeats, validRecordingId } from "./recording.js";
import { closeServer, onTeardown, removeTempDir } from "../test-support/teardown.js";

const PAGE_HTML = `<!doctype html><html><head><title>Shop</title></head><body style="margin:0">
<button id="buy" style="position:absolute;left:20px;top:20px;width:120px;height:40px" onclick="document.title='Bought'">Buy now</button>
<input name="q" style="position:absolute;left:20px;top:100px;width:200px;height:30px">
<p style="position:absolute;top:200px">Plain words</p></body></html>`;

// The playwright package can be present without its browser download (CI unit jobs): probe a real launch.
let chromiumAvailable = true;
try {
  const { chromium } = await import("playwright");
  await (await chromium.launch({ headless: true })).close();
} catch { chromiumAvailable = false; }

async function tmpDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mission-browser-"));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  return server.address().port;
}

test("missionBrowserUrl accepts web addresses and refuses Noyau and non-http schemes", () => {
  assert.equal(missionBrowserUrl("example.com/a")?.toString(), "http://example.com/a");
  assert.equal(missionBrowserUrl("https://example.com")?.hostname, "example.com");
  assert.equal(missionBrowserUrl("http://127.0.0.1:5173")?.port, "5173");
  assert.equal(missionBrowserUrl("http://127.0.0.1:4242/api", [4242]), null);
  assert.equal(missionBrowserUrl("http://localhost:4242", [4242]), null);
  assert.equal(missionBrowserUrl("file:///etc/passwd"), null);
  assert.equal(missionBrowserUrl("javascript:alert(1)"), null);
  assert.equal(missionBrowserUrl(""), null);
  assert.equal(isBlockedTarget(new URL("http://example.com:4242"), [4242]), false);
  for (const host of ["127.0.0.2", "127.1", "127.255.255.254", "0.0.0.0", "0", "LOCALHOST", "localhost.", "noyau.localhost", "localhost.localdomain", "[::1]", "[::]", "[0:0:0:0:0:0:0:1]", "[::ffff:127.0.0.1]", "[::ffff:127.9.9.9]", "[::ffff:0.0.0.0]"]) {
    assert.equal(missionBrowserUrl(`http://${host}:4242/`, [4242]), null, host);
    assert.ok(missionBrowserUrl(`http://${host}:5173/`, [4242]), `${host} on another port`);
  }
  for (const host of ["128.0.0.1", "127.0.0.1.example.com", "notlocalhost", "localhost.example.com", "[::2]", "[::ffff:10.0.0.1]"]) {
    assert.ok(missionBrowserUrl(`http://${host}:4242/`, [4242]), host);
  }
});

test("frameRepeats keeps the recorded pace and caps long pauses", () => {
  const frames = [{ offsetMs: 0 }, { offsetMs: 1000 }, { offsetMs: 60_000 }];
  assert.deepEqual(frameRepeats(frames, 60_100), [4, 12, 1]);
  assert.equal(validRecordingId("rec-abc-0a1b2c"), true);
  assert.equal(validRecordingId("../rec"), false);
});

test("findFfmpeg prefers NOYAU_FFMPEG then PATH, and returns null when none exists", async (t) => {
  const dir = await tmpDir(t);
  const binary = path.join(dir, "ffmpeg");
  await fs.writeFile(binary, "");
  assert.equal(findFfmpeg({ env: { NOYAU_FFMPEG: binary }, home: dir }), binary);
  assert.equal(findFfmpeg({ env: { PATH: dir }, home: dir }), binary);
  assert.equal(findFfmpeg({ env: { PATH: "" }, home: path.join(dir, "none") }), null);
});

test("routes: only the owner and the agent itself reach the mission browser", async (t) => {
  const dir = await tmpDir(t);
  const store = new Map([["own-agent", { profileId: "owner" }], ["guest-agent", { profileId: "guest" }], ["key-agent", { profileId: "owner" }]]);
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, launch: async () => { throw new Error("not launched in this test"); } });
  onTeardown(t, () => missionBrowsers.closeAll());
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-profile") || "owner" };
    if (request.get("x-agent")) request.agentSessionId = request.get("x-agent");
    if (request.get("x-api-token")) request.apiTokenId = "token";
    next();
  });
  app.use(missionBrowserRoutes({ missionBrowsers, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: () => true, store, isCreatingKey: (id) => id === "key-agent" }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const port = await listen(t, app);
  const get = (url, headers = {}) => fetch(`http://127.0.0.1:${port}${url}`, { headers });
  assert.equal((await get("/api/sessions/own-agent/browser")).status, 200);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-agent": "own-agent" })).status, 200);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-agent": "other-agent" })).status, 403);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-profile": "guest" })).status, 403);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-api-token": "1" })).status, 403);
  assert.equal((await get("/api/sessions/guest-agent/browser", { "x-profile": "guest" })).status, 403);
  assert.equal((await get("/api/sessions/missing-agent/browser")).status, 404);
  assert.equal((await get("/api/sessions/own-agent/browser/read")).status, 404);
  assert.equal((await get("/api/sessions/own-agent/browser/recordings/..%2Fx")).status, 404);
  // While an agent creates a key, no picture of its page: 409 before anything else, whereas another agent gets "not open".
  assert.equal((await get("/api/sessions/key-agent/browser/screenshot", { "x-agent": "key-agent" })).status, 409);
  for (const route of ["frame", "stream"]) assert.equal((await get(`/api/sessions/key-agent/browser/${route}`, { "x-agent": "key-agent" })).status, 409, route);
  assert.equal((await get("/api/sessions/own-agent/browser/screenshot", { "x-agent": "own-agent" })).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/sessions/key-agent/browser/recordings`, { method: "POST" })).status, 409);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/sessions/key-agent/browser/annotations`, { method: "POST" })).status, 409);
});

test("a mission browser is driven by the agent, taken over, annotated and recorded", { skip: !chromiumAvailable && "Chromium for playwright is not installed", timeout: 90_000 }, async (t) => {
  const dir = await tmpDir(t);
  const pagePort = await listen(t, (request, response) => {
    response.setHeader("content-type", "text/html");
    response.setHeader("set-cookie", "visited=1; Path=/");
    response.end(PAGE_HTML);
  });
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, blockedPorts: [4242] });
  onTeardown(t, () => missionBrowsers.closeAll());
  const session = await missionBrowsers.open("agent-one");
  const events = [];
  const unsubscribe = session.subscribe((event) => events.push(event));
  onTeardown(t, unsubscribe);

  await session.act("agent", { type: "navigate", url: `http://127.0.0.1:${pagePort}/` });
  await assert.rejects(session.act("agent", { type: "navigate", url: "http://127.0.0.1:4242/" }), /never Noyau/);
  const page = await session.read();
  assert.equal(page.title, "Shop");
  assert.match(page.text, /Plain words/);
  const buy = page.controls.find((control) => control.label === "Buy now");
  assert.equal(buy.selector, "#buy");

  session.startRecording({ title: "Buy flow" });
  await session.act("agent", { type: "click", selector: "#buy" });
  await session.act("agent", { type: "type", selector: "input[name=\"q\"]", text: "boots" });
  assert.equal(await session.page.title(), "Bought");

  await assert.rejects(session.act("user", { type: "press", key: "Enter" }), /Take over/);
  session.setController("user");
  await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), /taken over/);
  const click = await session.act("user", { type: "click", x: 60, y: 40 });
  assert.equal(click.selector, "#buy");
  await assert.rejects(session.act("user", { type: "press", key: "rm -rf" }), /Unknown key/);
  await session.page.fill("input[name=\"q\"]", "");
  await session.page.focus("input[name=\"q\"]");
  const pasted = await session.act("user", { type: "type", text: "from my phone", paste: true });
  assert.equal(await session.page.inputValue("input[name=\"q\"]"), "from my phone");
  assert.deepEqual([pasted.action, pasted.text], ["paste", undefined], "a paste is logged without its text");

  const saved = [];
  const annotation = await session.annotate({ kind: "point", x: 60, y: 40, note: "Make it green", saveImage: async (buffer) => { saved.push(buffer); return "/uploads/crop.png"; } });
  assert.equal(annotation.element.selector, "#buy");
  assert.equal(annotation.note, "Make it green");
  assert.deepEqual(annotation.box, { x: 20, y: 20, width: 120, height: 40 });
  assert.equal(saved[0].subarray(1, 4).toString(), "PNG");
  const box = await session.annotate({ kind: "box", rect: { x: 10, y: 90, width: 240, height: 60 }, note: "" });
  assert.equal(box.element.tag, "input");
  await assert.rejects(session.annotate({ kind: "box", rect: { x: 5000, y: 0, width: 10, height: 10 } }), /outside/);

  const summary = await missionBrowsers.stopRecording("agent-one");
  assert.equal(summary.title, "Buy flow");
  assert.deepEqual((await missionBrowsers.readRecording("agent-one", summary.id)).steps.map((step) => step.action), ["click", "type", "click", "paste", "annotate", "annotate"]);
  assert.ok(summary.frameCount >= 1);
  assert.equal((await missionBrowsers.listRecordings("agent-one"))[0].id, summary.id);
  assert.ok(await missionBrowsers.recordingFile("agent-one", summary.id, "frame", 0));
  if (summary.hasVideo) assert.ok(await missionBrowsers.recordingFile("agent-one", summary.id, "video"));
  assert.ok(events.includes("frame") && events.includes("step") && events.includes("annotation"));

  // The profile persists between openings: cookies come back, other missions never see them.
  await missionBrowsers.close("agent-one");
  const reopened = await missionBrowsers.open("agent-one");
  assert.equal((await reopened.context.cookies()).find((cookie) => cookie.name === "visited")?.value, "1");
  const other = await missionBrowsers.open("agent-two");
  assert.equal((await other.context.cookies()).length, 0);

  await missionBrowsers.purge("agent-one");
  assert.equal(missionBrowsers.get("agent-one"), null);
  assert.deepEqual(await missionBrowsers.listRecordings("agent-one"), []);
  await assert.rejects(fs.stat(missionBrowsers.dirOf("agent-one")));
});

test("a bot-check page shows in the state, the read and the ask, and clears on an ordinary page", { skip: !chromiumAvailable && "Chromium for playwright is not installed", timeout: 60_000 }, async (t) => {
  const dir = await tmpDir(t);
  const challenge = await fs.readFile(new URL("./fixtures/cloudflare-challenge.html", import.meta.url), "utf8");
  const pagePort = await listen(t, (request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(request.url === "/login" ? challenge : PAGE_HTML);
  });
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, blockedPorts: [4242] });
  onTeardown(t, () => missionBrowsers.closeAll());
  const session = await missionBrowsers.open("agent-one");
  const login = `http://127.0.0.1:${pagePort}/login`;
  await session.act("agent", { type: "navigate", url: login });
  assert.equal((await session.read()).botCheck, "cloudflare");
  assert.equal(session.state().botCheck, "cloudflare");
  const ask = session.requestUser("Tick the box, then hand back");
  assert.deepEqual({ botCheck: ask.botCheck, url: ask.url }, { botCheck: "cloudflare", url: login });
  assert.equal(session.askView().url, login);
  session.setController("agent");
  assert.equal(session.asks.outcomes.get(ask.id).botCheck, "cloudflare");

  await session.act("agent", { type: "navigate", url: `http://127.0.0.1:${pagePort}/` });
  assert.equal((await session.read()).botCheck, null);
  assert.equal(session.state().botCheck, null);
  assert.equal("botCheck" in session.requestUser("Sign in"), false);
});
