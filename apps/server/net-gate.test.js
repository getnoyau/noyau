// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NetworkGate } from "./net-gate.js";

test("proxy: lets allowed hosts through on 443 and 22, refuses the rest", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nyg-"));
  const upstream = net.createServer((socket) => socket.end("hello"));
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const reached = [];
  const lookups = { "ok.example.com": "140.82.112.3", "inside.example.com": "10.0.0.5" };
  const gate = new NetworkGate({
    dir, api: { host: "127.0.0.1", port: upstream.address().port }, hostsFor: () => ["ok.example.com", "inside.example.com"],
    lookup: async (host) => [{ address: lookups[host], family: 4 }],
    connect: (options) => { reached.push(options.host); return net.connect({ host: "127.0.0.1", port: upstream.address().port }); },
  });
  t.after(() => { gate.close(); upstream.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { dir: folder } = await gate.open("project-1");
  const ask = (head) => new Promise((resolve) => {
    let text = "";
    const socket = net.connect(path.join(folder, "proxy.sock"), () => socket.write(head));
    socket.on("data", (chunk) => { text += chunk; }).on("close", () => resolve(text)).on("error", () => resolve(text));
  });
  assert.match(await ask("CONNECT ok.example.com:443 HTTP/1.1\r\n\r\n"), /^HTTP\/1.1 200 Connection Established\r\n\r\nhello$/);
  assert.match(await ask("CONNECT example.net:443 HTTP/1.1\r\n\r\n"), /403 Forbidden[\s\S]*Noyau strict sandbox: example.net is not an allowed host/);
  assert.match(await ask("CONNECT ok.example.com:8080 HTTP/1.1\r\n\r\n"), /403 Forbidden[\s\S]*port 8080 is closed/);
  assert.match(await ask("CONNECT 140.82.112.3:443 HTTP/1.1\r\n\r\n"), /403 Forbidden/);
  assert.match(await ask("GET http://ok.example.com/ HTTP/1.1\r\n\r\n"), /405 Method Not Allowed/);
  assert.match(await ask("CONNECT inside.example.com:443 HTTP/1.1\r\n\r\n"), /502 Bad Gateway[\s\S]*public address/);
  assert.deepEqual(reached, ["140.82.112.3"]);
  assert.equal(fs.statSync(path.join(folder, "proxy.sock")).mode & 0o777, 0o600);
  const api = await new Promise((resolve) => { let text = ""; net.connect(path.join(folder, "api.sock")).on("data", (c) => { text += c; }).on("close", () => resolve(text)); });
  assert.equal(api, "hello");
});
