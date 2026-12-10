// SPDX-License-Identifier: AGPL-3.0-only
// Noyau for Chrome on the same computer reaches Noyau over plain HTTP: Chrome refuses Noyau's own certificate to extensions.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { hasTmux, startServer } from "./test-support/real-server.js";

const plain = (port, url, headers = {}, method = "GET") => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
  req.on("error", reject);
  req.end(method === "POST" ? "{}" : undefined);
});

test("loopback: bearer API calls and extension pairing over plain HTTP, pages still redirected", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { port } = await startServer(t);
  assert.equal(await plain(port, "/api/extension/version", { authorization: "Bearer nyk_wrong" }), 401, "answered, not redirected");
  assert.equal(await plain(port, "/api/extension/pair-request", { "content-type": "application/json" }, "POST") === 308, false);
  assert.equal(await plain(port, "/api/sessions"), 308, "no bearer: a browser page, sent to HTTPS");
  assert.equal(await plain(port, "/"), 308);
});
