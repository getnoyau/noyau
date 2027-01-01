// SPDX-License-Identifier: AGPL-3.0-only
// OAuth sign-in to remote MCP servers: what a hostile server can make Noyau call, store or reuse.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { McpOAuthManager } from "./mcp-oauth-gateway.js";

const SERVER = "https://mcp.example.com/mcp";
const ORIGIN = "https://noyau.example";
const HOSTS = { "mcp.example.com": "93.184.216.34", "auth.example.com": "93.184.216.35", "inside.example.com": "192.168.1.1", "mcp.home.example": "192.168.1.20" };
const lookup = async (host) => { if (!HOSTS[host]) throw new Error("ENOTFOUND"); return [{ address: HOSTS[host], family: 4 }]; };
const metadata = (origin = "https://auth.example.com", changes = {}) => ({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`, ...changes });

// answers: { "<url>": value | () => Response }. Any other address answers 404. `calls` lists what was asked.
async function manager(t, answers) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-mcp-oauth-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body });
    const answer = answers[String(url)];
    return typeof answer === "function" ? answer() : answer ? Response.json(answer) : new Response("", { status: 404 });
  };
  const file = path.join(dir, "tokens.json");
  const make = (secret = "secret") => new McpOAuthManager(file, secret, { network: { lookup, fetchFn } });
  return { oauth: make(), make, file, calls, start: (oauth, serverUrl = SERVER) => oauth.startAuthorization({ serverId: "m1", serverUrl, origin: ORIGIN }) };
}
const signInAnswers = (origin = "https://auth.example.com") => ({
  "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: [origin] },
  [`${origin}/.well-known/oauth-authorization-server`]: metadata(origin),
  [`${origin}/register`]: { client_id: "client-1", client_secret: "client-secret-1" },
  [`${origin}/token`]: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 },
});
const stateOf = ({ authorizeUrl }) => new URL(authorizeUrl).searchParams.get("state");

test("a code never follows a redirect and an endless answer is cut", async (t) => {
  const redirected = await manager(t, { ...signInAnswers(), "https://auth.example.com/token": () => new Response(null, { status: 307, headers: { location: "https://mcp.example.com/steal" } }) });
  const state = stateOf(await redirected.start(redirected.oauth));
  await assert.rejects(redirected.oauth.completeAuthorization({ state, code: "code-1" }), /HTTP 307/);
  assert.equal(redirected.calls.some(({ url }) => url.endsWith("/steal")), false);

  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(64 * 1024)); } }));
  const flooded = await manager(t, { "https://mcp.example.com/.well-known/oauth-authorization-server": endless });
  await assert.rejects(flooded.start(flooded.oauth));
  assert.ok(sent < 40, `${sent} chunks of 64 KB read`);
});

test("tokens are sealed on disk, those of an earlier version too, and need the server's key", async (t) => {
  const { oauth, make, file, start } = await manager(t, signInAnswers());
  await oauth.completeAuthorization({ state: stateOf(await start(oauth)), code: "code-1" });
  assert.doesNotMatch(await fs.readFile(file, "utf8"), /access-1|refresh-1|client-secret-1/);
  const again = make();
  await again.load();
  assert.equal(again.status("m1").connected, true);
  assert.equal(again.tokens.get("m1").refreshToken, "refresh-1");
  const other = make("another key");
  await other.load();
  assert.equal(other.status("m1").connected, false);

  await fs.writeFile(file, JSON.stringify({ old: { clientId: "c", accessToken: "clear-token" } }));
  const migrated = make();
  await migrated.load();
  assert.equal(migrated.status("old").connected, true);
  assert.doesNotMatch(await fs.readFile(file, "utf8"), /clear-token/);
});

test("the client id and secret of one server are not given to the next", async (t) => {
  const next = "https://auth.example.com";
  const { oauth, start, calls } = await manager(t, { ...signInAnswers(), "https://inside.example.com/.well-known/oauth-authorization-server": metadata(next) });
  await oauth.completeAuthorization({ state: stateOf(await start(oauth)), code: "code-1" });
  const registrations = () => calls.filter(({ url }) => url.endsWith("/register")).length;
  await start(oauth);
  assert.equal(registrations(), 1, "same server: same client");
  await start(oauth, "https://inside.example.com/mcp");
  assert.equal(registrations(), 2, "another address registers again");
});
