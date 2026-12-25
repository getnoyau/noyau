// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { listenWithout } from "../e2e/helpers/listen.mjs";

test("a port that holds the text looked for is given back and another one is taken", async () => {
  const ports = [41119, 54111, 40123];
  const closed = [];
  const server = Object.assign(new EventEmitter(), {
    listen(_port, _host, done) { this.port = ports.shift(); done(); },
    address() { return { port: this.port }; },
    close(done) { closed.push(this.port); done(); },
  });
  assert.equal(await listenWithout(server, "4111"), 40123);
  assert.deepEqual(closed, [41119, 54111]);
});

test("the server answers on the port returned", async (t) => {
  const server = http.createServer((_request, response) => response.end("ok"));
  t.after(() => server.close());
  const port = await listenWithout(server, "4111");
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), "ok");
});
