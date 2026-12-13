// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayKeyService, GatewayPolicyService, GatewayProviderService, GatewayUsageService, RateLimiter, cleanBaseUrl, modelAllowed } from "./gateway-store.js";
import { anthropicToChat, sseEvents } from "./gateway-relay.js";
import { estimatePrice, resolvePrice } from "./usage-pricing.js";

const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-gw-unit-"));
const people = { atlas: { role: "admin" }, orbit: { role: "user" } };
const profiles = { get: (id) => people[id] || null, isActive: (id) => Boolean(people[id] && !people[id].disabled), isAdmin: (id) => people[id]?.role === "admin" };

test("keys: ny_ prefix, shown once, hashed at rest, expiry and account state enforced", async () => {
  const dir = await tempDir();
  let clock = Date.parse("2026-11-27T10:00:00Z");
  const keys = new GatewayKeyService({ dir, profiles, now: () => clock });
  await keys.load();
  const created = await keys.create("orbit", { name: "  OpenCode \n portable ", days: 7 });
  assert.match(created.key, /^ny_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/);
  assert.equal(created.name, "OpenCode portable");
  const stored = await fs.readFile(path.join(dir, "keys.json"), "utf8");
  assert.ok(!stored.includes(created.key.slice("ny_".length + 17)), "secret not stored"); // the base64url secret may contain "_"
  assert.deepEqual(keys.authenticate(created.key), { keyId: created.id, profileId: "orbit", name: "OpenCode portable" });
  assert.equal(keys.list("orbit")[0].key, undefined);
  clock += 8 * 86_400_000;
  assert.equal(keys.authenticate(created.key), null, "expired");
  const fresh = await keys.create("orbit", { name: "Aider", expiresAt: new Date(clock + 2 * 86_400_000).toISOString() });
  people.orbit.disabled = true;
  assert.equal(keys.authenticate(fresh.key), null, "disabled account");
  people.orbit.disabled = false;
  await assert.rejects(keys.create("orbit", { name: "x", days: 12 }), /duration/);
  await assert.rejects(keys.create("orbit", { name: "x", expiresAt: "2001-01-01" }), /expiration/);
  assert.equal(await keys.revoke("atlas", fresh.id), false, "not someone else's key");
  assert.equal(await keys.revoke("orbit", fresh.id), true);
  assert.equal(keys.authenticate(fresh.key), null);
  await keys.create("orbit", { name: "y" });
  assert.equal(await keys.revokeProfile("orbit"), 2);
});

test("providers: upstream key encrypted at rest, never in views, URLs validated, prefix applied", async () => {
  const dir = await tempDir();
  const providers = new GatewayProviderService({ dir });
  await providers.load();
  const view = await providers.create({ name: "Orbit vLLM", kind: "openai", baseUrl: "http://10.0.0.5:8000/v1/", apiKey: "sk-orbit-secret-value", prefix: "orbit", models: ["qwen", "qwen", { id: "llama", enabled: false }] });
  assert.equal(view.hasApiKey, true);
  assert.equal(JSON.stringify(view).includes("sk-orbit"), false);
  assert.equal(view.baseUrl, "http://10.0.0.5:8000/v1");
  assert.deepEqual(providers.exposed().map((model) => model.id), ["orbit/qwen"]);
  assert.equal(providers.resolve("orbit/qwen").upstreamModel, "qwen");
  const file = await fs.readFile(path.join(dir, "providers.json"), "utf8");
  assert.ok(!file.includes("sk-orbit-secret-value"));
  assert.equal((await fs.stat(path.join(dir, "secret.key"))).mode & 0o777, 0o600);
  const reloaded = new GatewayProviderService({ dir });
  await reloaded.load();
  assert.equal(reloaded.upstream(reloaded.get(view.id)).apiKey, "sk-orbit-secret-value");
  await reloaded.update(view.id, { name: "Orbit" });
  assert.equal(reloaded.upstream(reloaded.get(view.id)).apiKey, "sk-orbit-secret-value", "omitted key is kept");
  await reloaded.update(view.id, { apiKey: "" });
  assert.equal(reloaded.get(view.id).apiKeySealed, null, "empty key clears it");
  assert.equal(reloaded.scrub({ ...reloaded.get(view.id) }, "Bearer abcdefghijkl at http://10.0.0.5:8000/v1"), "Bearer [redacted] at [upstream]");
  const ollama = await reloaded.create({ name: "Atlas", kind: "ollama", baseUrl: "http://127.0.0.1:11434" });
  assert.equal(reloaded.upstream(reloaded.get(ollama.id)).base, "http://127.0.0.1:11434/v1");
  for (const bad of ["ftp://x", "http://user:pw@host", "http://h/?a=1", "nope"]) assert.throws(() => cleanBaseUrl(bad));
});

test("policy: role rule, per-profile override, wildcards; limiter and daily totals", async () => {
  const dir = await tempDir();
  const policy = new GatewayPolicyService({ dir, profiles });
  await policy.load();
  assert.equal(policy.get().enabled, false, "off by default");
  await policy.set({ enabled: true, roles: { user: { models: ["atlas-*"], rpm: 2, tokensPerDay: 100 } }, profiles: { orbit: { rpm: 5 }, "Bad Id": { rpm: 1 } } });
  assert.deepEqual(policy.effective("orbit"), { role: "user", models: ["atlas-*"], rpm: 5, tokensPerDay: 100 });
  assert.deepEqual(policy.effective("atlas"), { role: "admin", models: null, rpm: null, tokensPerDay: null });
  assert.equal(Object.keys(policy.get().profiles).length, 1);
  assert.ok(modelAllowed({ models: ["atlas-*"] }, "atlas-7b"));
  assert.ok(!modelAllowed({ models: ["atlas-*"] }, "orbit"));
  assert.ok(modelAllowed({ models: null }, "anything"));
  let clock = 0;
  const limiter = new RateLimiter({ now: () => clock });
  assert.ok(limiter.take("orbit", 2).ok && limiter.take("orbit", 2).ok);
  const third = limiter.take("orbit", 2);
  assert.equal(third.ok, false);
  assert.equal(third.retryAfter, 60);
  clock = 60_001;
  assert.ok(limiter.take("orbit", 2).ok);
  const usage = new GatewayUsageService({ dir, now: () => Date.now() });
  await usage.load();
  usage.record({ profileId: "orbit", keyId: "k", keyName: "Aider", model: "atlas-7b", endpoint: "chat", status: 200, promptTokens: 10, completionTokens: 5 });
  usage.record({ profileId: "orbit", keyId: "k", model: "atlas-7b", endpoint: "chat", status: 502, error: "upstream_error" });
  await usage.flush();
  assert.equal(usage.tokensToday("orbit"), 15);
  const again = new GatewayUsageService({ dir });
  await again.load();
  const summary = again.summary({ profileId: "orbit", days: 1 });
  assert.deepEqual([summary.totals.requests, summary.totals.errors, summary.totals.totalTokens], [2, 1, 15]);
  assert.equal(summary.byKey[0].label, "Aider");
  assert.equal(summary.totals.cost, null);
  // With a price: API-equivalent cost, flagged estimate for a model with no known price.
  const priced = again.summary({ profileId: "orbit", days: 1, price: (model) => resolvePrice(model) });
  const rate = estimatePrice("atlas-7b").rate;
  assert.ok(priced.totals.cost > 0);
  assert.equal(Math.abs(priced.totals.cost - (10 * rate.input + 5 * rate.output) / 1e6) < 1e-12, true);
  assert.equal(priced.totals.estimated, true);
  assert.deepEqual(priced.byModel[0].estimatedFrom, ["atlas-7b"]);
  assert.deepEqual(priced.recent[1].priceEstimate, { basis: "*", method: "global-median" });
  const known = again.summary({ profileId: "orbit", days: 1, price: () => resolvePrice("claude-opus-5-5") });
  assert.equal(known.totals.estimated, false);
});

test("SSE parsing survives split chunks and CRLF; Anthropic requests map to chat", async () => {
  const encoder = new TextEncoder();
  async function* source() { yield encoder.encode("data: {\"a\""); yield encoder.encode(":1}\r\n\r\ndata: [DO"); yield encoder.encode("NE]\n\n"); }
  const events = [];
  for await (const event of sseEvents(source())) events.push(event.data);
  assert.deepEqual(events, ['{"a":1}', "[DONE]"]);
  const chat = anthropicToChat({ model: "atlas", system: [{ type: "text", text: "Bref" }], max_tokens: 9, stop_sequences: ["FIN"], messages: [{ role: "user", content: [{ type: "text", text: "a" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } }] }] });
  assert.equal(chat.messages[0].content, "Bref");
  assert.equal(chat.messages[1].content[1].image_url.url, "data:image/png;base64,AAA");
  assert.deepEqual([chat.max_tokens, chat.stop], [9, ["FIN"]]);
  assert.throws(() => anthropicToChat({ messages: [{ role: "user", content: [{ type: "tool_use" }] }] }), /not supported/);
});

test("providers: the saved key stays with its host, in a saved change as in a draft test", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const seen = [];
  const fetchFn = async (url, { headers = {} } = {}) => { seen.push([new URL(url).host, JSON.stringify(headers)]); return new Response(JSON.stringify({ data: [{ id: "qwen" }] }), { status: 200 }); };
  const providers = new GatewayProviderService({ dir, fetchFn });
  await providers.load();
  const { id } = await providers.create({ name: "Orbit", kind: "openai", baseUrl: "https://orbit.example.com/v1", apiKey: "sk-orbit-secret-value", models: ["qwen"] });
  assert.equal((await providers.test({ id, baseUrl: "https://orbit.example.com/v2" })).ok, true);
  assert.ok(seen.at(-1)[1].includes("sk-orbit-secret-value"));
  assert.equal((await providers.test({ id, baseUrl: "https://elsewhere.example.com/v1" })).ok, true);
  assert.equal(seen.at(-1)[0], "elsewhere.example.com");
  assert.ok(!seen.at(-1)[1].includes("sk-orbit-secret-value"));
  assert.equal(providers.view(providers.get(id)).hasApiKey, true, "a test changes nothing");
  assert.equal((await providers.update(id, { baseUrl: "https://orbit.example.com/v2" })).hasApiKey, true);
  assert.equal((await providers.update(id, { baseUrl: "https://elsewhere.example.com/v1" })).hasApiKey, false);
  assert.equal((await providers.update(id, { baseUrl: "https://orbit.example.com/v1", apiKey: "sk-new" })).hasApiKey, true);
});
