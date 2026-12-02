// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";

const installer = await readFile(new URL("../install.sh", import.meta.url), "utf8");
const probe = installer.match(/^port_is_noyau\(\) \{.*\}$/m)?.[0];

function run(port) {
  return new Promise((resolve) => spawn("bash", ["-c", `${probe}\nport_is_noyau ${port}`]).on("exit", resolve));
}

test("a reinstall recognises the running Noyau behind its HTTP -> HTTPS redirect", async () => {
  assert.ok(probe);
  // Stands in for Noyau: plain HTTP answers 308, the target serves the profiles.
  const server = http.createServer((req, res) => {
    if (req.url === "/api/auth/profiles") { res.writeHead(308, { location: "/secure/profiles" }); return res.end("Permanent Redirect."); }
    res.setHeader("content-type", "application/json"); res.end('{"profiles":[]}');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    assert.equal(await run(server.address().port), 0);
  } finally { server.close(); }
});
