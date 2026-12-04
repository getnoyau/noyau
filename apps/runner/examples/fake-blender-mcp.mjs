#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Minimal stdio MCP server that drives Blender (or the fake Blender) like blender-mcp does.
// On the PC: node noyau-runner.mjs share mcp blender --app blender -- node fake-blender-mcp.mjs
import net from "node:net";
import readline from "node:readline";

const host = process.env.BLENDER_HOST || "127.0.0.1";
const flag = process.argv.indexOf("--port");
const port = Number(flag > 0 ? process.argv[flag + 1] : process.env.BLENDER_PORT || 9876);
const TOOLS = [
  { name: "get_scene_info", description: "Describe the open Blender scene.", inputSchema: { type: "object", properties: {} } },
  { name: "create_object", description: "Add an object to the scene.", inputSchema: { type: "object", properties: { type: { type: "string" }, name: { type: "string" }, location: { type: "array", items: { type: "number" } } } } },
];

function blender(type, params = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port }, () => socket.write(JSON.stringify({ type, params })));
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      try { const reply = JSON.parse(buffer); socket.end(); reply.status === "success" ? resolve(reply.result) : reject(new Error(reply.message)); } catch { /* incomplete reply */ }
    });
    socket.on("error", (error) => reject(new Error(`Blender is unreachable at ${host}:${port} (${error.code}).`)));
  });
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return;
  const reply = (result) => send({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize") return reply({ protocolVersion: message.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-blender-mcp", version: "1.0.0" } });
  if (message.method === "ping") return reply({});
  if (message.method === "tools/list") return reply({ tools: TOOLS });
  if (message.method === "tools/call") {
    try {
      const result = await blender(message.params.name, message.params.arguments || {});
      return reply({ content: [{ type: "text", text: JSON.stringify(result) }] });
    } catch (error) {
      return reply({ content: [{ type: "text", text: error.message }], isError: true });
    }
  }
  send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
});
