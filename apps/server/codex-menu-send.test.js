// SPDX-License-Identifier: AGPL-3.0-only
// A message sent while a Codex menu covers the composer, in a real tmux pane running a stand-in that replays recorded screens.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { isolateTmux } from "./test-support/isolated-tmux.js";
import { hasTmux, startServer } from "./test-support/real-server.js";
import { AgentStop } from "./sessions/agent-stop.js";
import { TmuxController } from "./tmux.js";
import { shortTmpDir } from "./test-support/short-tmp.js";

const FAKE_CODEX = fileURLToPath(new URL("./test-support/fake-codex.mjs", import.meta.url));
const ID = "noyau-agent-menuaaaa-0001";
const MESSAGE = "ok now stop and archive";
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const readLog = async (file) => (await fs.readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean);
async function until(check, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await sleep(50); }
  throw new Error(`Timed out: ${label}`);
}
// Keys that reached anything but the composer.
const menuKeys = (log) => log.filter((line) => !/^(?:composer|sent) /.test(line)).map((line) => JSON.parse(line.slice(line.indexOf(" ") + 1)));

async function openPane(t, screens) {
  const directory = await shortTmpDir("noyau-codex-menu-");
  const logFile = path.join(directory, "keys.log");
  const controller = isolateTmux(t, new TmuxController({ store: { get: () => ({ assistant: "codex" }), set: async () => {} }, workspaceRoot: directory }), path.join(directory, "sock"), directory);
  await controller.run(["-f", "/dev/null", "new-session", "-d", "-s", ID, "-x", "110", "-y", "36", "-e", `FAKE_CODEX_LOG=${logFile}`, "-e", `FAKE_CODEX_SCREENS=${screens}`, process.execPath, FAKE_CODEX]);
  await until(async () => (await controller.run(["capture-pane", "-p", "-t", ID])).stdout.trim(), "stand-in drawn");
  return { controller, log: () => readLog(logFile) };
}

for (const [screens, keys] of [["composer,command-center", ["\x1b"]], ["composer,command-center,resume", ["\x1b", "\x1b"]], ["composer,transcript", ["\x14"]]]) {
  test(`send over ${screens}: no letter reaches the menu, the message goes out whole`, { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
    const { controller, log } = await openPane(t, screens);
    await controller.submit(ID, MESSAGE, { force: true });
    const lines = await log();
    assert.deepEqual(menuKeys(lines), keys);
    assert.deepEqual(lines.filter((line) => line.startsWith("sent ")), [`sent ${MESSAGE}`]);
  });
}

for (const screens of ["command-center-empty", "composer,approval", "composer,trust"]) {
  test(`send over ${screens}: the message is refused and no key is pressed`, { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
    const { controller, log } = await openPane(t, screens);
    await assert.rejects(controller.submit(ID, MESSAGE, { force: true }), (error) => error.statusCode === 409 && /Message not sent/.test(error.message));
    assert.deepEqual(await log(), []);
  });
}

test("automatic message over an approval: held, then delivered once the person answered", { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
  const { controller, log } = await openPane(t, "composer,approval");
  const delivery = controller.submit(ID, MESSAGE);
  await sleep(1200);
  assert.deepEqual(await log(), []);
  await controller.run(["send-keys", "-t", ID, "Escape"]);
  await delivery;
  assert.deepEqual((await log()).filter((line) => line.startsWith("sent ")), [`sent ${MESSAGE}`]);
});

for (const [screens, answer] of [["composer,approval", "Escape"], ["command-center-empty", "n"]]) {
  test(`held automatic messages over ${screens}: a person's send is refused at once, then they arrive once and in order`, { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
    const { controller, log } = await openPane(t, screens);
    const deliveries = [controller.submit(ID, "automatic one"), controller.submit(ID, "automatic two")];
    await sleep(500);
    const askedAt = Date.now();
    await assert.rejects(controller.submit(ID, "from the person", { force: true }), { statusCode: 409 });
    assert.ok(Date.now() - askedAt < 1500, `refused after ${Date.now() - askedAt} ms`);
    assert.deepEqual(await log(), []);
    // The person answers, or opens a new conversation.
    await controller.run(["send-keys", "-t", ID, answer]);
    await Promise.all(deliveries);
    assert.deepEqual((await log()).filter((line) => line.startsWith("sent ")), ["sent automatic one", "sent automatic two"]);
    assert.equal(menuKeys(await log()).length, 1, "only the person's key reached the menu");
  });
}

for (const force of [false, true]) {
  test(`two ${force ? "person's" : "automatic"} sends started together keep their order when tmux answers the first one last`, async () => {
    const controller = new TmuxController({ store: { get: () => ({ assistant: "codex" }), set: async () => {} }, workspaceRoot: os.tmpdir() });
    const delays = [60, 5];
    const typed = [];
    controller.exists = async () => { await sleep(delays.shift() ?? 0); return true; };
    controller.returnToComposer = async () => ({ ok: true, kind: null, closed: false });
    controller.typeMessage = async (id, data) => { typed.push(data); };
    await Promise.all([controller.submit(ID, "one", { force }), controller.submit(ID, "two", { force })]);
    assert.deepEqual(typed, ["one", "two"]);
    controller.exists = async () => false;
    await assert.rejects(controller.submit(ID, "three", { force }), /Session not found\./);
    assert.deepEqual(typed, ["one", "two"]);
  });
}

test("held automatic message: a person's send on a free composer goes first", { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
  const { controller, log } = await openPane(t, "composer,approval");
  const delivery = controller.submit(ID, "automatic");
  await sleep(500);
  await controller.run(["send-keys", "-t", ID, "Escape"]);
  await controller.submit(ID, "from the person", { force: true });
  await delivery;
  assert.deepEqual((await log()).filter((line) => line.startsWith("sent ")), ["sent from the person", "sent automatic"]);
});

test("thread and phone keys on a live agent: Left, resend, send, send now, close button", { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
  const directory = await shortTmpDir("noyau-codex-menu-");
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const logFile = path.join(directory, "keys.log");
  const codex = path.join(directory, "codex");
  // Agents get an allowlisted environment, so the log path comes from this wrapper. Only a conversation opens the screens.
  await fs.writeFile(codex, `#!/bin/sh
case " $* " in
  *" --no-alt-screen "*) FAKE_CODEX_LOG='${logFile}' exec '${process.execPath}' '${FAKE_CODEX}';;
  *" --version "*) echo "codex-cli 0.180.0";;
  *) exit 1;;
esac
`, { mode: 0o755 });
  const { port, master, alex, data } = await startServer(t, { env: { CODEX_BIN: codex } });
  const created = await alex("POST", "/api/sessions", { json: { assistant: "codex", name: "Menu" } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id } = created.data.session;
  const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${master}`, origin: `https://127.0.0.1:${port}` } });
  t.after(() => socket.close());
  const received = [];
  let output = "";
  socket.on("message", (raw) => {
    const text = raw.toString();
    try { const message = JSON.parse(text); received.push(message); if (typeof message.data === "string") output += message.data; } catch { output += text; }
  });
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  await until(() => output.includes("Ask Codex"), "stand-in drawn");
  const send = (message) => socket.send(JSON.stringify(message));
  const lines = () => readLog(logFile);
  const sent = async (text) => until(async () => (await lines()).includes(`sent ${text}`), `sent ${text}`);
  // The desktop keyboard sends the raw arrow, which still opens the command center.
  const openCommandCenter = async () => {
    const count = (await lines()).filter((line) => line === 'composer "\\u001b[D"').length;
    send({ type: "input", data: "\x1b[D" });
    await until(async () => (await lines()).filter((line) => line === 'composer "\\u001b[D"').length > count, "Left received");
  };

  // Phone key bar: Left does nothing on an empty composer and moves the cursor in a draft.
  send({ type: "key", key: "ArrowLeft" });
  await until(() => received.some((message) => message.type === "key-ack" && message.key === "ArrowLeft"), "Left acknowledged");
  assert.deepEqual(await lines(), []);
  send({ type: "input", data: "a" });
  await until(async () => (await lines()).length === 1, "draft typed");
  await sleep(300);
  send({ type: "key", key: "ArrowLeft" });
  await until(async () => (await lines()).includes('composer "\\u001b[D"'), "Left moves the cursor");
  send({ type: "key", key: "Backspace" });

  await openCommandCenter();
  send({ type: "unstick-auto", data: "ok resend this", submitId: "one" });
  const result = await until(() => received.find((message) => message.type === "unstick-result"), "unstick result");
  assert.equal(result.outcome, "resend");
  await sent("ok resend this");

  await openCommandCenter();
  send({ type: "submit", data: "now stop it" });
  await sent("now stop it");

  await openCommandCenter();
  send({ type: "force-submit", data: "archive nothing" });
  await sent("archive nothing");

  // Two messages in one batch, the second refused: the first, already sent, is still followed and is not handed back.
  // An outbox pass may let go of the first one in between, so a few pairs are tried.
  let isFollowed = false;
  for (let pair = 1; pair <= 4 && !isFollowed; pair += 1) {
    const [good, bad] = [`keep following ${pair}`, `broken ${pair}\n\x1b[200~`];
    const count = received.length;
    send({ type: "submit", data: good });
    send({ type: "submit", data: bad });
    const failure = await until(() => received.slice(count).find((message) => message.type === "input-error"), "second message refused");
    assert.equal(failure.text, bad);
    const waiting = await until(async () => {
      const texts = JSON.parse(await fs.readFile(path.join(data, "message-outbox.json"), "utf8")).map((item) => item.text);
      return texts.includes(bad) ? null : texts;
    }, "second message forgotten");
    isFollowed = waiting.includes(good);
    await sent(good);
  }
  assert.ok(isFollowed, "the first message is no longer followed");

  await openCommandCenter();
  const closed = await alex("POST", `/api/sessions/${id}/composer`);
  assert.equal(closed.status, 200, JSON.stringify(closed.data));

  assert.deepEqual([...new Set(menuKeys(await lines()))], ["\x1b"], "the command center only ever received Escape");
});

function stopOver(controller) {
  const states = [];
  const stop = new AgentStop({ store: { get: () => ({ assistant: "codex" }), set: async () => {} }, tmux: controller, subagentReader: { list: async () => [] }, setAgentState: async (_id, state) => { states.push(state); } });
  return { stop, states };
}

for (const [screens, keys] of [["composer,working,command-center", ["command-center \"\\u001b\"", "working \"\\u001b\""]], ["composer,working,transcript", ["transcript \"\\u0014\"", "working \"\\u001b\""]]]) {
  test(`stop over ${screens}: the menu is closed, then the turn behind it is stopped`, { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
    const { controller, log } = await openPane(t, screens);
    const { stop, states } = stopOver(controller);
    assert.deepEqual(await stop.stop(ID, { byPerson: true }), { stopped: true });
    assert.deepEqual(await log(), keys);
    assert.deepEqual(states, ["available"]);
  });
}

test("stop over an approval: Escape refuses it and ends the turn", { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
  const { controller, log } = await openPane(t, "composer,approval");
  assert.deepEqual(await stopOver(controller).stop.stop(ID, { byPerson: true }), { stopped: true });
  assert.deepEqual(await log(), ["approval \"\\u001b\""]);
});

for (const [screens, keys, message] of [["composer,working,command-center-empty", [], /menu is open.*Close it there, then stop/], ["composer,working,trust", ["trust \"\\u001b\""], /asking a question.*Answer it there, then stop/]]) {
  test(`stop over ${screens}: a menu that cannot be closed is never reported as stopped`, { skip: !hasTmux && "tmux absent", timeout: 60_000 }, async (t) => {
    const { controller, log } = await openPane(t, screens);
    const { stop, states } = stopOver(controller);
    await assert.rejects(stop.stop(ID, { byPerson: true }), (error) => error.statusCode === 409 && message.test(error.message));
    assert.deepEqual([await log(), states], [keys, []]);
  });
}
