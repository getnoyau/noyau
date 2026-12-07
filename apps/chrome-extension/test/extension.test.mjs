// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ApiError, NoyauClient, pair, withPage } from "../src/api.js";
import { PAGE_LIMIT, capBytes, cleanUrl, pageForAgent } from "../src/capture.js";
import { browserLabel, originPattern, parseConnection, serverOrigin } from "../src/connection.js";
import { agentState, defaultAgentName, installedEngines, oneClickOptions, sortAgents, visibleMessages, waitingItems } from "../src/model.js";
import { Vault, newKey, seal, unseal } from "../src/vault.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a connection link carries the server and the code; plain HTTP only for this computer", () => {
  assert.deepEqual(parseConnection("https://noyau.example:8443/#extension-pair=K7Q2M-XH9PA"), { origin: "https://noyau.example:8443", code: "K7Q2MXH9PA" });
  assert.deepEqual(parseConnection("noyau.lan", "k7q2m xh9pa"), { origin: "https://noyau.lan", code: "K7Q2MXH9PA" });
  assert.deepEqual(parseConnection("http://127.0.0.1:4242/#extension-pair=K7Q2M-XH9PA"), { origin: "http://127.0.0.1:4242", code: "K7Q2MXH9PA" });
  assert.match(parseConnection("http://192.168.1.10:4242", "K7Q2MXH9PA").error, /https/);
  assert.match(parseConnection("https://user:pw@noyau.example", "K7Q2MXH9PA").error, /password/);
  assert.match(parseConnection("https://noyau.example", "12").error, /10-character/);
  assert.match(serverOrigin("").error, /address/);
  assert.match(serverOrigin("ftp://noyau.example").error, /https/);
  assert.equal(originPattern("https://noyau.example:8443"), "https://noyau.example/*");
  assert.equal(browserLabel("Mozilla/5.0 (X11; Linux x86_64) Chrome/131", "Linux"), "Chrome on Linux");
  assert.equal(browserLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/131 Edg/131", "Windows"), "Edge on Windows");
});

function memoryStorage() {
  const data = {};
  return {
    data,
    get: async (key) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: async (entries) => Object.assign(data, structuredClone(entries)),
    remove: async (key) => { delete data[key]; },
  };
}
function memoryKeys() {
  let key = null;
  return { get: async () => key, set: async (value) => { key = value; }, clear: async () => { key = null; } };
}

test("the token is stored sealed and cannot be read back once the key is gone", async () => {
  const key = await newKey();
  assert.equal(await unseal(key, await seal(key, "nyk_secret")), "nyk_secret");
  await assert.rejects(unseal(await newKey(), await seal(key, "nyk_secret")));

  const storage = memoryStorage();
  const keys = memoryKeys();
  const vault = new Vault({ storage, keys });
  await vault.save({ origin: "https://noyau.example", token: "nyk_abc_secret", tokenId: "abc", name: "Chrome on Linux" });
  assert.equal(JSON.stringify(storage.data).includes("nyk_abc_secret"), false);
  assert.deepEqual(await vault.load(), { origin: "https://noyau.example", tokenId: "abc", name: "Chrome on Linux", token: "nyk_abc_secret" });
  await keys.clear();
  assert.equal(await vault.load(), null);
  await vault.clear();
  assert.deepEqual(storage.data, {});
});

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    const handler = routes[`${options.method} ${new URL(url).pathname}`];
    if (!handler) throw new TypeError("Failed to fetch");
    const [status, body] = handler(options);
    return { status, ok: status < 400, json: async () => body };
  };
  return { fetchImpl, calls };
}

test("the client sends the bearer token only to its own server and maps failures", async () => {
  const { fetchImpl, calls } = fakeFetch({
    "POST /api/extension/pair": () => [201, { token: "nyk_x", tokenId: "x" }],
    "GET /api/sessions": () => [200, { sessions: [] }],
    "GET /api/inbox": () => [401, { error: "Unauthorized." }],
    "POST /api/extension/attachments": () => [201, { prompt: "[Web page attached]" }],
    "POST /api/sessions/a1/message": () => [200, { ok: true }],
  });
  assert.deepEqual(await pair({ origin: "https://n.example", code: "K7Q2MXH9PA", name: "Chrome", fetchImpl }), { token: "nyk_x", tokenId: "x" });
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[0].credentials, "omit");

  const client = new NoyauClient({ origin: "https://n.example", token: "nyk_x", fetchImpl });
  await client.sessions();
  assert.equal(calls[1].headers.authorization, "Bearer nyk_x");
  await assert.rejects(client.inbox(), (error) => error instanceof ApiError && error.code === "revoked");
  await assert.rejects(client.projects(), (error) => error.code === "unreachable" && /certificate/.test(error.message));

  const text = await withPage(client, { sessionId: "a1", text: "Summarise", page: { url: "https://e.example/" } });
  assert.equal(text, "Summarise\n\n[Web page attached]");
  assert.equal(await withPage(client, { sessionId: "a1", text: "Hi", page: null }), "Hi");
  await client.send("a1", text);
  assert.deepEqual(calls.at(-1).body, { text: "Summarise\n\n[Web page attached]" });
});

test("an attached page has no credentials nor fragment and is cut at 50 KB", () => {
  assert.equal(cleanUrl("https://u:p@example.com/a?q=1#secret"), "https://example.com/a?q=1");
  assert.equal(cleanUrl("chrome://extensions"), "");
  assert.equal(cleanUrl("file:///home/me/notes.txt"), "");
  const long = capBytes("ü".repeat(PAGE_LIMIT));
  assert.equal(long.truncated, true);
  assert.ok(new TextEncoder().encode(long.text).length <= PAGE_LIMIT);
  assert.ok(!long.text.includes("�"));
  const page = pageForAgent({ url: "https://a:b@example.com/x#y", title: " Doc ", kind: "selection", text: "Hello" });
  assert.deepEqual(page, { url: "https://example.com/x", title: "Doc", kind: "selection", text: "Hello", truncated: false, bytes: 5 });
  assert.equal(pageForAgent({ url: "about:blank" }), null);
});

test("side panel model: waiting agents first, one-click options, readable messages", () => {
  const sessions = [
    { id: "b", name: "Writer", assistant: "codex", agentStatus: { state: "available" } },
    { id: "a", name: "Coder", assistant: "claude", agentStatus: { state: "waiting" } },
    { id: "t", name: "Shell", assistant: "shell" },
    { id: "c", name: "Builder", assistant: "claude", agentStatus: { state: "working" } },
  ];
  assert.deepEqual(sortAgents(sessions).map((session) => session.id), ["a", "c", "b"]);
  assert.deepEqual(agentState({ agentStatus: { state: "available", hibernated: true } }), { state: "available", label: "Asleep" });
  assert.deepEqual(agentState({}), { state: "available", label: "Available" });
  assert.deepEqual(waitingItems([{ kind: "prompt" }, { kind: "reply" }, { kind: "question", canEdit: false }, { kind: "plan" }]).map((item) => item.kind), ["prompt", "plan"]);
  const prompt = { options: [{ index: 1, label: "Yes" }, { index: 2, label: "No" }, { index: 3, label: "Tell it", freeText: true }] };
  assert.deepEqual(oneClickOptions(prompt).map((option) => option.label), ["Yes", "No"]);
  assert.deepEqual(oneClickOptions({ ...prompt, multi: true }), []);
  assert.deepEqual(visibleMessages([{ role: "user", text: " hi " }, { role: "tool", text: "x" }, { role: "assistant", text: "" }, { role: "assistant", text: "ok", at: "t" }]), [{ role: "user", text: "hi", at: null }, { role: "assistant", text: "ok", at: "t" }]);
  assert.deepEqual(installedEngines({ claude: true, codex: false, shell: true, gemini: true }).map((engine) => engine.id), ["claude", "gemini"]);
  assert.equal(defaultAgentName({ url: "https://docs.example.com/a", title: "" }), "docs.example.com");
  assert.equal(defaultAgentName(null), "Browser task");
});

test("manifest: narrow permissions, no remote code, every referenced file exists", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "contextMenus", "scripting", "sidePanel", "storage"]);
  assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*", "http://localhost/*"]);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.externally_connectable, undefined);
  assert.match(manifest.content_security_policy.extension_pages, /script-src 'self';/);
  for (const file of [manifest.side_panel.default_path, manifest.background.service_worker, ...Object.values(manifest.icons)]) assert.ok(fs.existsSync(path.join(root, file)), file);
  for (const file of fs.readdirSync(path.join(root, "src"))) {
    const source = fs.readFileSync(path.join(root, "src", file), "utf8");
    assert.doesNotMatch(source, /<script[^>]+src=["']https?:|import\s*\(\s*["']https?:|\beval\(|new Function\(|\.innerHTML\s*=|insertAdjacentHTML/, file);
    assert.doesNotMatch(source, /google-analytics|googletagmanager|sentry|mixpanel|segment\.io/i, file);
  }
});
