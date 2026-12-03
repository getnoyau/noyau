// SPDX-License-Identifier: AGPL-3.0-only
// A malformed frame must close its own socket, never the process: `ws` emits "error", which Node turns into a crash when nobody listens.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import tls from "node:tls";
import { request, startServer, hasTmux } from "./test-support/real-server.js";

// Opens a raw WebSocket and sends a frame with a reserved opcode (0x3) and the mandatory client mask.
function badFrame(port, path, headers = {}) {
  return new Promise((resolve) => {
    let text = "";
    const socket = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false }, () => {
      const lines = [`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, "Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)];
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    socket.on("data", (chunk) => {
      const first = !text.includes("101 Switching");
      text += chunk.toString("latin1");
      if (first && text.includes("101 Switching")) socket.write(Buffer.from([0x83, 0x80, 1, 2, 3, 4]));
    });
    socket.on("error", () => {});
    socket.on("close", () => resolve(text.split("\r\n")[0]));
    setTimeout(() => socket.destroy(), 3000).unref();
  });
}

test("a malformed frame on the public probe does not stop the server", async (t) => {
  const server = await startServer(t);
  assert.match(await badFrame(server.port, "/ws/exposure-probe"), /101/);
  const answer = await server.alex("GET", "/api/profiles");
  assert.equal(answer.status, 200);
});

test("a malformed frame on a terminal does not stop the server", { skip: !hasTmux }, async (t) => {
  const server = await startServer(t);
  const { data } = await server.alex("POST", "/api/sessions", { json: { name: "Shell", assistant: "shell", cwd: server.dir } });
  const status = await badFrame(server.port, `/ws/terminal/${data?.session?.id}`, { Authorization: `Bearer ${server.master}`, Origin: `https://127.0.0.1:${server.port}` });
  assert.match(status, /101/);
  assert.equal((await request(server.port, server.master, "GET", "/api/profiles")).status, 200);
});
