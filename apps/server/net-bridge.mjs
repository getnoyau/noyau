#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Runs inside a strict sandbox, which has no network of its own (bwrap --unshare-net). Two modes:
//   run <port>=<socket>... -- <command...>   listens on loopback ports, forwards each to a Unix socket of the server
//                                            (the filtering proxy, the Noyau API), runs the command, exits with its code
//   connect <host> <port> <socket>           SSH ProxyCommand: one CONNECT through the proxy, then stdin/stdout
// No dependency: it runs with the node binary the sandbox already shows.
import { spawn } from "node:child_process";
import net from "node:net";

const MAX_HEADER_BYTES = 8192;

function run(args) {
  const split = args.indexOf("--");
  const routes = (split === -1 ? [] : args.slice(0, split)).map((item) => { const [port, socket] = item.split("="); return { port: Number(port), socket }; });
  const command = split === -1 ? [] : args.slice(split + 1);
  if (!command.length || routes.some((route) => !Number.isInteger(route.port) || !route.socket)) { console.error("net-bridge: run <port>=<socket>... -- <command>"); process.exit(2); }
  const servers = [];
  for (const { port, socket } of routes) {
    for (const host of ["127.0.0.1", "::1"]) {
      const server = net.createServer((client) => {
        const upstream = net.connect(socket);
        client.pipe(upstream).pipe(client);
        const close = () => { client.destroy(); upstream.destroy(); };
        client.on("error", close); upstream.on("error", close);
      });
      server.on("error", () => {});
      server.listen(port, host);
      servers.push(server);
    }
  }
  const child = spawn(command[0], command.slice(1), { stdio: "inherit" });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  child.on("error", (error) => { console.error(`net-bridge: ${error.message}`); process.exit(127); });
  child.on("exit", (code, signal) => { for (const server of servers) server.close(); process.exit(code ?? (signal ? 128 + 15 : 1)); });
}

function connect([host, port, socket]) {
  const upstream = net.connect(socket);
  upstream.on("error", (error) => { console.error(`net-bridge: ${error.message}`); process.exit(1); });
  upstream.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
  let head = Buffer.alloc(0);
  const onData = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf("\r\n\r\n");
    if (end === -1) { if (head.length > MAX_HEADER_BYTES) process.exit(1); return; }
    upstream.off("data", onData);
    const status = head.subarray(0, end).toString("latin1");
    if (!/^HTTP\/1\.[01] 200/.test(status)) { console.error(`net-bridge: ${head.subarray(end + 4).toString("utf8").trim() || status.split("\r\n")[0]}`); process.exit(1); }
    const rest = head.subarray(end + 4);
    if (rest.length) process.stdout.write(rest);
    process.stdin.pipe(upstream);
    upstream.pipe(process.stdout);
    upstream.on("end", () => process.exit(0));
  };
  upstream.on("data", onData);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "run") run(args);
else if (mode === "connect") connect(args);
else { console.error("net-bridge: run | connect"); process.exit(2); }
