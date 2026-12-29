// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { McpOAuthManager } from "./mcp-oauth-gateway.js";

const SECRET = "test-signing-secret";

async function tokensFile(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-mcp-tokens-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, "mcp-oauth-tokens.json");
}

async function load(file) {
  const damaged = [];
  const manager = new McpOAuthManager(file, SECRET);
  await manager.load({ onAside: (damage) => damaged.push(damage) });
  return { manager, damaged };
}

test("a damaged token file is set aside and reported", async (t) => {
  const file = await tokensFile(t);
  await fs.writeFile(file, "{ cut in the middle");
  const { manager, damaged } = await load(file);
  assert.equal(manager.tokens.size, 0);
  assert.equal(damaged.length, 1);
  assert.equal(damaged[0].file, file);
  assert.equal(await fs.readFile(damaged[0].aside, "utf8"), "{ cut in the middle");
});

test("a good token file written in clear is sealed at load", async (t) => {
  const file = await tokensFile(t);
  await fs.writeFile(file, JSON.stringify({ "server-1": { accessToken: "clear-access", refreshToken: "clear-refresh" } }));
  const { manager, damaged } = await load(file);
  assert.equal(damaged.length, 0);
  assert.equal(manager.tokens.get("server-1").accessToken, "clear-access");
  const written = await fs.readFile(file, "utf8");
  assert.doesNotMatch(written, /clear-access|clear-refresh/);
  assert.ok(JSON.parse(written)["server-1"].sealed);
  assert.equal((await load(file)).manager.tokens.get("server-1").refreshToken, "clear-refresh");
});

test("one sealed entry that cannot be opened neither drops the others nor sets the file aside", async (t) => {
  const file = await tokensFile(t);
  const writer = new McpOAuthManager(file, SECRET);
  writer.tokens.set("server-1", { accessToken: "one" });
  writer.tokens.set("server-2", { accessToken: "two" });
  await writer.save();
  const stored = JSON.parse(await fs.readFile(file, "utf8"));
  const text = JSON.stringify({ broken: { sealed: "not-something-this-key-sealed" }, ...stored });
  await fs.writeFile(file, text);
  const { manager, damaged } = await load(file);
  assert.deepEqual([...manager.tokens.keys()].sort(), ["server-1", "server-2"]);
  assert.equal(damaged.length, 0);
  assert.equal(await fs.readFile(file, "utf8"), text);
  assert.deepEqual((await fs.readdir(path.dirname(file))), ["mcp-oauth-tokens.json"]);
});
