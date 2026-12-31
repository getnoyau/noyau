// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { hasTmux, startServer } from "./test-support/real-server.js";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-support", "fake-claude.mjs");
// A send from the app marks its agent "working": a message lost there is tried again once that mark is 90 seconds old.
const WAIT_MS = 130_000;
const skip = hasTmux ? false : "tmux is missing";
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A server with sleeping agents; `traps` says how each one misbehaves: "offer" at its start, "drop" after Enter. */
async function setup(t, traps) {
  const files = {};
  const server = await startServer(t, {
    env: { CLAUDE_BIN: FAKE },
    prepare: async ({ dir, data }) => {
      const folder = path.join(dir, "home", ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"));
      await fs.mkdir(folder, { recursive: true });
      // Where the app's terminal starts.
      await fs.mkdir(path.join(dir, "home", "projects"), { recursive: true });
      const sessions = {};
      const old = new Date(Date.now() - 86_400_000).toISOString();
      for (const [name, trap] of Object.entries(traps)) {
        const agentSessionId = `0000-${name}`;
        files[name] = path.join(folder, `${agentSessionId}.jsonl`);
        await fs.writeFile(files[name], `${JSON.stringify({ type: "user", timestamp: old, message: { role: "user", content: "An older request" } })}\n`);
        if (trap) await fs.writeFile(`${files[name]}.${trap}`, "");
        sessions[`noyau-agent-${name}`] = { name, profileId: "alex", assistant: "claude", cwd: dir, autoRestore: true, createdAt: old, hibernatedAt: old, agentState: "available", agentStateUpdatedAt: old, agentSessionId, transcriptPath: files[name] };
      }
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const received = async (name) => (await fs.readFile(files[name], "utf8")).trim().split("\n").slice(1).map((line) => JSON.parse(line).message.content);
  const arrives = async (name, count = 1) => {
    const deadline = Date.now() + WAIT_MS;
    while ((await received(name)).length < count && Date.now() < deadline) await sleep(200);
    return received(name);
  };
  const outbox = async () => JSON.parse(await fs.readFile(path.join(server.data, "message-outbox.json"), "utf8").catch(() => "[]"));
  return { server, received, arrives, outbox };
}

const sendFrom = {
  "another agent or a script": (server, id, text) => server.alex("POST", `/api/agent-tools/agents/${id}/send`, { json: { message: text } }),
  "a share or a notification": (server, id, text) => server.alex("POST", `/api/sessions/${id}/message`, { json: { text } }),
  "the app": async (server, id, text) => {
    const socket = new WebSocket(`wss://127.0.0.1:${server.port}/ws/terminal/${id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${server.master}`, origin: `https://127.0.0.1:${server.port}` } });
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    const isWritten = new Promise((resolve, reject) => { socket.once("close", () => reject(new Error("The terminal closed before it acknowledged the message."))); socket.on("message", (raw) => { try { if (JSON.parse(raw.toString()).type === "ack") resolve(true); } catch { /* terminal output */ } }); });
    socket.send(JSON.stringify({ type: "submit", data: text, client: "phone-1", seq: 1 }));
    // The app is closed as soon as the server says it has the message: nobody is left to send it again.
    await isWritten;
    socket.close();
    return { status: 200 };
  },
};

test("a message to a sleeping agent that wakes on a menu arrives once, whoever sends it", { skip, timeout: 300_000 }, async (t) => {
  const { server, arrives, received, outbox } = await setup(t, { one: "offer", two: "offer", three: "offer" });
  const names = ["one", "two", "three"];
  await Promise.all(Object.entries(sendFrom).map(async ([who, send], index) => {
    const text = `Please close the tabs, says ${who}`;
    const answer = await send(server, `noyau-agent-${names[index]}`, text);
    assert.equal(answer.status, 200, `${who}: ${JSON.stringify(answer.data)}`);
    const got = await arrives(names[index]);
    assert.equal(got.length, 1, `${who}: ${JSON.stringify(got)}`);
    assert.ok(got[0].includes(text), got[0]);
  }));
  // Past the first retry: nothing is sent a second time, and nothing is left waiting.
  await sleep(26_000);
  for (const name of names) assert.equal((await received(name)).length, 1, name);
  assert.deepEqual(await outbox(), []);
});

test("a message the engine drops after Enter is kept on disk and sent again, also across a restart", { skip, timeout: 300_000 }, async (t) => {
  const { server, arrives, received, outbox } = await setup(t, { kept: "drop", app: "drop" });
  const sent = await sendFrom["another agent or a script"](server, "noyau-agent-kept", "Please close the tabs you opened");
  assert.equal(sent.status, 200);
  assert.equal(sent.data.held, true, "not said to be delivered");
  await sendFrom["the app"](server, "noyau-agent-app", "Please close the windows you opened");
  assert.deepEqual([await received("kept"), await received("app")], [[], []]);
  assert.equal((await outbox()).length, 2);
  await server.stop();
  await server.start();
  assert.deepEqual([(await arrives("kept")).length, (await arrives("app")).length], [1, 1]);
  await sleep(8_000);
  assert.deepEqual([(await received("kept")).length, (await received("app")).length], [1, 1]);
  assert.deepEqual(await outbox(), []);
});
