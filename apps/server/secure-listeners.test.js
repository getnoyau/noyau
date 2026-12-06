// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import net from "node:net";
import test from "node:test";
import { listenSecure, secureListenHosts } from "./secure-listeners.js";

test("secureListenHosts adds loopback next to a LAN address so the machine name works locally", () => {
  assert.deepEqual(secureListenHosts("10.20.30.40", { platform: "linux" }), [
    { host: "10.20.30.40", required: true },
    { host: "127.0.0.1", required: false },
    { host: "127.0.1.1", required: false },
  ]);
  assert.deepEqual(secureListenHosts("0.0.0.0", { platform: "linux" }), [{ host: "0.0.0.0", required: true }]);
  assert.deepEqual(secureListenHosts("127.0.0.1", { platform: "darwin" }), [{ host: "127.0.0.1", required: true }]);
});

test("listenSecure forwards loopback connections and retries an address that is not up yet", async () => {
  const target = new EventEmitter();
  const received = new Promise((resolve) => target.once("connection", (socket) => { socket.destroy(); resolve(true); }));
  const logs = [];
  const log = { warn: (line) => logs.push(line), log: () => {} };
  // 192.0.2.1 (TEST-NET) is never assigned locally: listen fails with EADDRNOTAVAIL.
  const probe = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => probe.once("listening", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const handle = listenSecure(target, port, "192.0.2.1", { retryMs: 20, log, platform: "linux" });
  try {
    await new Promise((resolve) => setTimeout(resolve, 80));
    const socket = net.connect(port, "127.0.0.1");
    socket.on("error", () => {});
    assert.equal(await received, true);
    socket.destroy();
    assert.equal(logs.length, 1, "warned once despite several retries");
    assert.match(logs[0], /192\.0\.2\.1/);
  } finally {
    handle.close();
  }
});
