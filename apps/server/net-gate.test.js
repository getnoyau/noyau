// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cleanHosts, connectTarget, hostAllowed, NetworkGate, privateAddress, strictNetwork, strictSandboxOf } from "./net-gate.js";

test("hosts: cleaned, wildcards only for subdomains, no IP", () => {
  assert.deepEqual(cleanHosts("https://API.example.com/v1, *.example.org 10.0.0.1 bad_host example.com:8080"), ["api.example.com", "*.example.org"]);
  assert.deepEqual(strictSandboxOf({ strictSandbox: { on: "yes", hosts: ["a.dev"] } }), { on: false, hosts: ["a.dev"] });
  assert.ok(hostAllowed("a.example.org", ["*.example.org"]));
  assert.ok(!hostAllowed("example.org", ["*.example.org"]));
  assert.ok(!hostAllowed("evilexample.org", ["*.example.org"]));
  assert.ok(hostAllowed("GitHub.com.", ["github.com"]));
});

test("addresses: the machine and local networks are private, IPv4-mapped ones too", () => {
  for (const address of ["127.0.0.1", "10.2.3.4", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"]) assert.ok(privateAddress(address), address);
  for (const address of ["140.82.112.3", "2606:4700::1", "::ffff:140.82.112.3"]) assert.ok(!privateAddress(address), address);
  assert.deepEqual(connectTarget("CONNECT github.com:22 HTTP/1.1\r\nHost: github.com"), { host: "github.com", port: 22 });
  assert.equal(connectTarget("GET http://example.com/ HTTP/1.1"), null);
});

test("strict network: bridge before the command, proxy and API inside the sandbox, git over the proxy", () => {
  const { prefix, env } = strictNetwork({ node: "/usr/bin/node", apiPort: 3000, apiProtocol: "http", sshCommand: "ssh -F /dev/null" });
  assert.deepEqual(prefix.slice(2), ["run", "3128=/tmp/noyau-net/proxy.sock", "3000=/tmp/noyau-net/api.sock", "--"]);
  assert.equal(env.HTTPS_PROXY, "http://127.0.0.1:3128");
  assert.equal(env.NOYAU_API_URL, "http://127.0.0.1:3000");
  assert.match(env.GIT_SSH_COMMAND, /^ssh -F \/dev\/null -o ProxyCommand=".* connect %h %p \/tmp\/noyau-net\/proxy.sock"$/);
});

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
