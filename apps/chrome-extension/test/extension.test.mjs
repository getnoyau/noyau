// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ApiError, NoyauClient, pair, plainLoopback, withPage } from "../src/api.js";
import { PAGE_LIMIT, capBytes, cleanUrl, pageForAgent } from "../src/capture.js";
import { browserLabel, originPattern, parseConnection, serverOrigin } from "../src/connection.js";
import { Handover } from "../src/handover.js";
import { Lending, siteOf, sitePattern } from "../src/lend.js";
import { RemoteDriver, inOrder, keyEvents } from "../src/remote.js";
import { autoAllowable, syncRememberedSites } from "../src/sites.js";
import { isNewer, reloadIfOutdated } from "../src/update.js";
import { agentState, defaultAgentName, installedEngines, oneClickOptions, questionText, sortAgents, visibleMessages, waitingItems } from "../src/model.js";
import { Vault, applyPreset, newKey, seal, unseal } from "../src/vault.js";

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

test("a call the server never answers (a dropped connection) fails instead of hanging the inbox loop", async (t) => {
  const fetchImpl = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const client = new NoyauClient({ origin: "https://noyau.example", token: "t", fetchImpl, timeoutMs: 50 });
  // Node's AbortSignal.timeout does not keep the process alive by itself.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  await assert.rejects(client.handoverInbox(), (error) => error instanceof ApiError && error.code === "unreachable");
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
  // A permission: the command, the agent's words apart, and no click for one known only in part.
  const asked = { text: "npm run wipe", purpose: "List the orders", isShortened: false };
  assert.equal(questionText({ ...prompt, asked }), "npm run wipe\n\nIn the agent's words: List the orders");
  assert.deepEqual(oneClickOptions({ ...prompt, asked: { ...asked, isShortened: true } }), []);
  assert.deepEqual(visibleMessages([{ role: "user", text: " hi " }, { role: "tool", text: "x" }, { role: "assistant", text: "" }, { role: "assistant", text: "ok", at: "t" }]), [{ role: "user", text: "hi", at: null }, { role: "assistant", text: "ok", at: "t" }]);
  assert.deepEqual(installedEngines({ claude: true, codex: false, shell: true, gemini: true }).map((engine) => engine.id), ["claude", "gemini"]);
  assert.equal(defaultAgentName({ url: "https://docs.example.com/a", title: "" }), "docs.example.com");
  assert.equal(defaultAgentName(null), "Browser task");
});

test("manifest: narrow permissions, no remote code, every referenced file exists", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "alarms", "contextMenus", "debugger", "scripting", "sidePanel", "storage"]);
  // Every site through the manifest, so the user can allow one from Noyau when away; the agent acts only on allowed ones.
  // <all_urls> adds no site and no install warning: Chrome's captureVisibleTab accepts nothing narrower.
  assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*", "http://localhost/*", "https://*/*", "http://*/*", "<all_urls>"]);
  assert.equal(manifest.optional_host_permissions, undefined);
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

// A chrome stand-in for the lending: one tab, permissions as a set, scripts answered by a callback.
function fakeChrome({ url = "https://shop.example/cart", granted = ["https://shop.example/*", "http://127.0.0.1/*"], inTab = () => ({ ok: true }) } = {}) {
  const permissions = new Set(granted);
  const calls = [];
  const listeners = new Set();
  const tab = { id: 7, url, title: "Cart" };
  return {
    calls, tab, granted: permissions,
    tabs: {
      get: async (id) => { if (id !== tab.id || tab.closed) throw new Error("No tab"); return { ...tab }; },
      update: async (id, { url: next }) => { calls.push(["update", next]); tab.url = next; tab.title = "Next"; for (const listener of listeners) listener(id, { status: "complete" }); },
      reload: async (id) => { calls.push(["reload"]); for (const listener of listeners) listener(id, { status: "complete" }); },
      onUpdated: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
    },
    permissions: {
      contains: async ({ origins }) => origins.every((origin) => permissions.has(origin)),
      request: async ({ origins }) => { calls.push(["request", ...origins]); origins.forEach((origin) => permissions.add(origin)); return true; },
      remove: async ({ origins }) => { calls.push(["remove", ...origins]); origins.forEach((origin) => permissions.delete(origin)); return true; },
    },
    scripting: { executeScript: async ({ func, args }) => { calls.push([func.name, args[0]]); return [{ result: func.name === "operateInTab" ? inTab(args[0]) : undefined }]; } },
    action: { setBadgeText: async ({ text }) => calls.push(["badge", text]), setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
    runtime: {},
    debugger: fakeDebugger(calls),
  };
}

// chrome.debugger: records commands; the test fires screencast frames and a detach by hand.
function fakeDebugger(calls) {
  const events = new Set();
  const detaches = new Set();
  return {
    commands: [],
    attach: async (target, version) => { calls.push(["attach", target.tabId, version]); },
    detach: async (target) => { calls.push(["detach", target.tabId]); },
    async sendCommand(target, method, params) {
      this.commands.push([method, params]);
      if (method === "Page.getLayoutMetrics") return { cssVisualViewport: { clientWidth: 1200, clientHeight: 800, pageX: 0, pageY: 0 } };
      if (method === "Page.captureScreenshot") return { data: "c3RpbGw=" };
      return {};
    },
    onEvent: { addListener: (fn) => events.add(fn), removeListener: (fn) => events.delete(fn) },
    onDetach: { addListener: (fn) => detaches.add(fn), removeListener: (fn) => detaches.delete(fn) },
    fire: (method, params) => { for (const fn of events) fn({ tabId: 7 }, method, params); },
    detachByUser: () => { for (const fn of detaches) fn({ tabId: 7 }, "canceled_by_user"); },
  };
}

function fakeLendClient(actions) {
  const results = [];
  const client = {
    results, controls: [], stopped: 0,
    lendStart: async () => ({ lent: true }),
    lendNext: async () => { if (actions.length) return actions.shift(); await new Promise((resolve) => setTimeout(resolve, 5)); return null; },
    lendResult: async (id, result) => { results.push(result); },
    lendControl: async (id, controller) => { client.controls.push(controller); },
    lendStop: async () => { client.stopped += 1; },
    frames: [], remotes: [],
    lendFrame: async (id, frame) => { client.frames.push(frame); },
    lendRemote: async (id, status) => { client.remotes.push(status); },
  };
  return client;
}

const until = async (check) => { for (let index = 0; index < 200 && !check(); index += 1) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(check()); };

test("lending: actions run in the one tab, other sites wait for the user's Allow, stop gives the access back", async () => {
  const chromeApi = fakeChrome({ inTab: (action) => (action.type === "type" && action.selector === "#card" ? { ok: false, code: "sensitive-field" } : { ok: true, result: action.type === "read" ? { title: "Cart", text: "2 items" } : undefined }) });
  const actions = [
    { id: "a1", type: "read" },
    { id: "a2", type: "type", selector: "#card", text: "4242" },
    { id: "a3", type: "navigate", url: "https://pay.example/checkout" },
    { id: "a4", type: "navigate", url: "http://127.0.0.1:4242/" },
  ];
  const client = fakeLendClient(actions);
  const lending = await new Lending({ client, chromeApi, sessionId: "s1", agentName: "Buyer", tabId: 7, serverOrigin: "http://127.0.0.1:4242", sleep: async () => {} }).start({ url: "https://shop.example/cart", title: "Cart" });
  await until(() => client.results.length === 4);
  assert.deepEqual(client.results[0].result, { title: "Cart", text: "2 items" });
  assert.equal(client.results[1].code, "sensitive-field");
  assert.equal(client.results[2].code, "needs-approval");
  assert.deepEqual(lending.approval, { site: "https://pay.example" });
  assert.equal(client.results[3].code, "blocked", "never Noyau itself");
  assert.ok(chromeApi.calls.some(([name, on]) => name === "lendIndicator" && on === true));
  assert.ok(chromeApi.calls.some(([name, text]) => name === "badge" && text === "ON"));

  // The user allows the site from the panel; the agent's retry goes through.
  assert.equal(await lending.allow(), true);
  assert.equal(lending.approval, null);
  actions.push({ id: "a5", type: "navigate", url: "https://pay.example/checkout" });
  await until(() => client.results.length === 5);
  assert.equal(client.results[4].ok, true);
  assert.equal(client.results[4].page.url, "https://pay.example/checkout");

  // Taken over: nothing runs until the user hands the tab back.
  await lending.setController("user");
  actions.push({ id: "a6", type: "reload" });
  await until(() => client.results.length === 6);
  assert.equal(client.results[5].code, "taken-over");
  assert.ok(!chromeApi.calls.some(([name]) => name === "reload"));
  assert.deepEqual(client.controls, ["user"]);

  await lending.end("stopped");
  assert.equal(client.stopped, 1);
  assert.ok(chromeApi.calls.some(([name, on]) => name === "lendIndicator" && on === false));
  assert.ok(!chromeApi.granted.has("https://shop.example/*") && !chromeApi.granted.has("https://pay.example/*"), "site access given back");
  assert.ok(chromeApi.granted.has("http://127.0.0.1/*"));
});

test("lending: by default the agent opens any public site on its own; loopback, Noyau and ask-first still wait", async () => {
  const chromeApi = fakeChrome({ granted: ["https://shop.example/*", "https://pay.example/*", "https://news.example/*", "http://localhost/*", "http://127.0.0.1/*"] });
  const stored = {};
  chromeApi.storage = { local: { get: async (key) => ({ [key]: stored[key] }), set: async (values) => Object.assign(stored, values) } };
  const actions = [
    { id: "c1", type: "navigate", url: "https://pay.example/checkout" },
    { id: "c2", type: "navigate", url: "http://localhost:3000/" },
    { id: "c3", type: "navigate", url: "http://127.0.0.1:4242/settings" },
  ];
  const client = fakeLendClient(actions);
  const lending = await new Lending({ client, chromeApi, sessionId: "s1", tabId: 7, serverOrigin: "http://127.0.0.1:4242", sleep: async () => {} }).start({ url: "https://shop.example/cart", title: "Cart" });
  await until(() => client.results.length === 3);
  assert.equal(client.results[0].ok, true, "no Allow for a public site");
  assert.equal(client.results[1].code, "needs-approval", "a loopback address still asks");
  assert.equal(client.results[2].code, "blocked", "never Noyau itself");
  assert.deepEqual(["http://127.0.0.2:8080/", "http://app.localhost/", "http://[::1]:3000/", "chrome://settings", "https://news.example/"].map((url) => autoAllowable(url, "http://127.0.0.1:4242")), [false, false, false, false, true]);

  // The user turns on "Ask before an agent opens a new site": Noyau's answer reaches the extension.
  client.allowedSites = async () => ({ sites: [], askFirst: true });
  await syncRememberedSites({ chromeApi, client });
  assert.equal(stored.askBeforeNewSite, true);
  actions.push({ id: "c4", type: "navigate", url: "https://news.example/" });
  await until(() => client.results.length === 4);
  assert.equal(client.results[3].code, "needs-approval");
  await lending.end("stopped");
});

test("lending: a tab that leaves the allowed sites, or is closed, stops the agent", async () => {
  const chromeApi = fakeChrome();
  const actions = [{ id: "b1", type: "read" }];
  const client = fakeLendClient(actions);
  const changes = [];
  const lending = await new Lending({ client, chromeApi, sessionId: "s1", tabId: 7, serverOrigin: "https://noyau.example", sleep: async () => {}, onChange: () => changes.push(1) }).start({ url: "https://shop.example/cart", title: "Cart" });
  await until(() => client.results.length === 1);
  // Chrome hides the address of a page the extension may not access.
  chromeApi.tab.url = undefined;
  actions.push({ id: "b2", type: "click", selector: "a" });
  await until(() => client.results.length === 2);
  assert.equal(client.results[1].code, "needs-approval");
  assert.deepEqual(lending.approval, { site: "" });
  chromeApi.tab.closed = true;
  actions.push({ id: "b3", type: "read" });
  await until(() => lending.stopped);
  assert.equal(lending.endReason, "closed");
  assert.equal(siteOf("chrome://settings"), "");
  assert.equal(sitePattern("https://a.example:8443/x?y#z"), "https://a.example:8443/*");
});

test("phone control: frames only while Noyau watches, the user's taps and keys as real input, detach on stop", async () => {
  const chromeApi = fakeChrome();
  const actions = [];
  const client = fakeLendClient(actions);
  const lending = await new Lending({ client, chromeApi, sessionId: "s1", agentName: "Buyer", tabId: 7, serverOrigin: "http://127.0.0.1:4242", sleep: async () => {} }).start({ url: "https://shop.example/cart", title: "Cart" });
  const debug = chromeApi.debugger;
  assert.ok(!chromeApi.calls.some(([name]) => name === "attach"), "nobody watches yet: no debugger");

  actions.push({ id: "w1", type: "watch", on: true, maxWidthPx: 780 });
  await until(() => client.remotes.includes("on") && client.frames.length === 1);
  assert.deepEqual(chromeApi.calls.find(([name]) => name === "attach"), ["attach", 7, "1.3"]);
  assert.deepEqual(debug.commands.find(([method]) => method === "Page.startScreencast")[1].maxWidth, 780);
  assert.deepEqual(client.frames[0], { data: "c3RpbGw=", widthPx: 1200, heightPx: 800 }, "a still page gets one frame");
  assert.ok(!debug.commands.some(([method]) => /^(Runtime|Network|Storage|DOM)\./.test(method)), "only Page and Input");
  debug.fire("Page.screencastFrame", { data: "ZnJhbWU=", sessionId: 3, metadata: { deviceWidth: 1200, deviceHeight: 800 } });
  await until(() => client.frames.length === 2);
  assert.ok(debug.commands.some(([method, params]) => method === "Page.screencastFrameAck" && params.sessionId === 3));

  actions.push({ id: "i1", type: "input", input: { type: "click", x: 40, y: 50 } });
  await until(() => client.results.some((result) => result.id === "i1"));
  assert.equal(client.results.find((result) => result.id === "i1").code, "not-driving", "the agent holds the tab: no input from Noyau, and no take-over either");

  actions.push({ id: "c1", type: "control", controller: "user" });
  await until(() => lending.controller === "user");
  assert.deepEqual(client.controls, [], "Noyau already knows");
  actions.push({ id: "i2", type: "input", input: { type: "click", x: 40, y: 50 } }, { id: "i3", type: "input", input: { type: "type", text: "hi" } }, { id: "i4", type: "input", input: { type: "press", key: "Enter" } });
  await until(() => client.results.some((result) => result.id === "i4"));
  const input = debug.commands.filter(([method]) => method.startsWith("Input."));
  assert.deepEqual(input.slice(0, 3).map(([, params]) => params.type), ["mouseMoved", "mousePressed", "mouseReleased"]);
  assert.deepEqual(input[1][1], { type: "mousePressed", x: 40, y: 50, button: "left", buttons: 1, clickCount: 1 });
  assert.deepEqual(input[3], ["Input.insertText", { text: "hi" }]);
  assert.equal(input[4][1].text, "\r");
  actions.push({ id: "i5", type: "input", input: { type: "release" } });
  await until(() => client.results.some((result) => result.id === "i5"));
  const released = debug.commands.filter(([method]) => method === "Input.dispatchKeyEvent").slice(-4).map(([, params]) => [params.type, params.key, params.modifiers]);
  assert.deepEqual(released, [["keyUp", "Control", 0], ["keyUp", "Meta", 0], ["keyUp", "Alt", 0], ["keyUp", "Shift", 0]], "a key the remote view left held is let go");

  debug.detachByUser();
  await until(() => client.remotes.at(-1) === "canceled");
  await lending.end("stopped");
  assert.ok(!chromeApi.calls.some(([name]) => name === "detach"), "already detached by the user");
});

test("phone control without the debugger (another tool debugs the tab): stills of the visible tab, input replayed in the page", async () => {
  const chromeApi = fakeChrome();
  chromeApi.debugger.attach = async () => { throw new Error("Another debugger is already attached to the tab with id: 7."); };
  let captures = 0;
  chromeApi.tabs.captureVisibleTab = async (windowId, options) => { captures += 1; assert.equal(options.format, "jpeg"); return "data:image/jpeg;base64,c2hvdA=="; };
  const realGet = chromeApi.tabs.get;
  chromeApi.tabs.get = async (id) => ({ ...(await realGet(id)), active: true, windowId: 1, width: 1280, height: 720 });
  const actions = [{ id: "w1", type: "watch", on: true, maxWidthPx: 780 }];
  const client = fakeLendClient(actions);
  const lending = await new Lending({ client, chromeApi, sessionId: "s1", tabId: 7, serverOrigin: "http://127.0.0.1:4242", sleep: async () => {} }).start({ url: "https://x.com/i/flow/signup", title: "X" });
  await until(() => client.remotes.includes("on") && client.frames.length >= 1);
  assert.deepEqual(client.frames[0], { data: "c2hvdA==", widthPx: 1280, heightPx: 720 });
  assert.ok(!client.remotes.includes("unavailable"));
  actions.push({ id: "c1", type: "control", controller: "user" }, { id: "i1", type: "input", input: { type: "click", x: 40, y: 50 } }, { id: "i2", type: "input", input: { type: "type", text: "123456" } });
  await until(() => client.results.some((result) => result.id === "i2"));
  const replays = chromeApi.calls.filter(([name]) => name === "replayInPage").map(([, input]) => input);
  assert.deepEqual(replays.map((input) => [input.type, input.at]), [["click", { x: 40, y: 50 }], ["type", { x: 40, y: 50 }]]);
  assert.equal(replays[1].text, "123456");
  assert.ok(client.results.find((result) => result.id === "i2").ok);
  await lending.end("stopped");
  const before = captures;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(captures, before, "no more stills once stopped");
});

test("phone control: stopping the lending lets go of the tab", async () => {
  const chromeApi = fakeChrome();
  const client = fakeLendClient([{ id: "w1", type: "watch", on: true, maxWidthPx: 400 }]);
  const lending = await new Lending({ client, chromeApi, sessionId: "s1", tabId: 7, serverOrigin: "http://127.0.0.1:4242", sleep: async () => {} }).start({ url: "https://shop.example/cart", title: "Cart" });
  await until(() => lending.remoteStatus === "on");
  await lending.end("stopped");
  assert.ok(chromeApi.calls.some(([name]) => name === "detach"));
});

// Two windows' worth of chrome.tabs/windows: tab 7 sits behind another tab of window 1, at index 2.
function fakeWindows({ capture = async () => "data:image/jpeg;base64,c2hvdA==", refuseBounds = false } = {}) {
  const chromeApi = fakeChrome();
  const tab = { id: 7, windowId: 1, index: 2, active: false, width: 1280, height: 720 };
  const session = {};
  const moves = [];
  const focused = [];
  Object.assign(chromeApi.tabs, {
    get: async () => ({ ...tab }),
    update: async (id, change) => { Object.assign(tab, change); return { ...tab }; },
    move: async (id, { windowId, index }) => { moves.push([windowId, index]); Object.assign(tab, { windowId, index, active: false }); },
    captureVisibleTab: capture,
  });
  chromeApi.windows = {
    get: async (id) => ({ id, focused: id === 1, state: "normal", left: 900, top: 10, width: 1200, height: 800 }),
    create: async (options) => {
      chromeApi.calls.push(["window", options]);
      if (refuseBounds && options.width) throw new Error("Invalid value for bounds. Bounds must be at least 50% within visible screen space.");
      Object.assign(tab, { windowId: 2, index: 0, active: true });
      return { id: 2 };
    },
    update: async (id, change) => { if (change.focused) focused.push(id); },
  };
  chromeApi.storage = { session: { get: async (key) => ({ [key]: session[key] }), set: async (values) => Object.assign(session, values) } };
  return { chromeApi, tab, moves, focused };
}

function watchedDriver(chromeApi, options = {}) {
  const statuses = [];
  const frames = [];
  const driver = new RemoteDriver({ chromeApi, tabId: 7, onStatus: (status) => statuses.push(status), onFrame: (frame) => { frames.push(frame); }, ...options });
  return { driver, statuses, frames };
}

const refuseDebugger = (chromeApi) => { chromeApi.debugger.attach = async () => { throw new Error("Cannot access a chrome-extension:// URL of different extension"); }; };

test("no debugger, tab behind another one: its own window without focus gives a live picture, then it returns to its place", async () => {
  const { chromeApi, tab, moves, focused } = fakeWindows({ refuseBounds: true });
  refuseDebugger(chromeApi);
  const { driver, statuses, frames } = watchedDriver(chromeApi);
  await driver.watch(1280);
  const opened = chromeApi.calls.filter(([name]) => name === "window").map(([, options]) => options);
  assert.equal(opened.length, 2, "a place Chrome refuses (window partly off screen) is left to Chrome");
  assert.ok(opened.every((options) => options.focused === false && options.tabId === 7));
  assert.deepEqual(statuses, ["starting", "on"]);
  assert.equal(frames.length, 1);
  assert.deepEqual(focused, [1], "the user's own window keeps the focus");
  await driver.stop();
  await driver.restorePlace();
  assert.deepEqual(moves, [[1, 2]]);
  assert.equal(tab.windowId, 1);
});

test("no debugger and nothing drawn: Noyau is told there is no picture, and Show in Chrome brings the tab forward", async () => {
  let drawn = "";
  const { chromeApi, moves, focused } = fakeWindows({ capture: async () => { if (!drawn) throw new Error("image readback failed"); return drawn; } });
  refuseDebugger(chromeApi);
  const { driver, statuses, frames } = watchedDriver(chromeApi);
  await driver.watch(1280);
  assert.deepEqual([statuses.at(-1), frames.length], ["hidden", 0], "never \"on\" without a picture");
  drawn = "data:image/jpeg;base64,c2hvdA==";
  await driver.show();
  await until(() => statuses.at(-1) === "on" && frames.length === 1);
  assert.equal(focused.at(-1), 2);
  await driver.stop();
  await driver.restorePlace();
  assert.deepEqual(moves, [], "the user asked to see it there: it stays");
});

test("a debugger left attached but refusing every command is dropped for captures, not left on a frozen picture", async () => {
  const { chromeApi, tab } = fakeWindows();
  tab.active = true;
  const { driver, statuses, frames } = watchedDriver(chromeApi, { pulseMs: 5 });
  await driver.watch(1280);
  const answer = chromeApi.debugger.sendCommand;
  chromeApi.debugger.sendCommand = async () => { throw new Error("Cannot access a chrome-extension:// URL of different extension"); };
  const before = frames.length;
  await until(() => driver.fallback && frames.length > before);
  assert.equal(driver.attached, false);
  assert.equal(statuses.at(-1), "on");
  // The next page has no such frame: back to the full stream.
  chromeApi.debugger.sendCommand = answer;
  await driver.pageLoaded();
  assert.deepEqual([driver.fallback, driver.attached], [false, true]);
  await driver.stop();
});

test("a take-over from Noyau leaves the user's current tab in front; only Show in Chrome brings the lent one forward", async () => {
  const { chromeApi, tab } = fakeWindows();
  const lending = new Lending({ client: fakeLendClient([]), chromeApi, sessionId: "s1", tabId: 7, serverOrigin: "http://127.0.0.1:4242" });
  await lending.run({ type: "control", controller: "user" });
  assert.deepEqual([lending.controller, tab.active], ["user", false]);
  await lending.run({ type: "focus" });
  assert.equal(tab.active, true);
});

test("inOrder: a slow status is never overtaken by the next one, and a failed one does not block the rest", async () => {
  const sent = [];
  const send = inOrder(async (status) => {
    if (status === "lost") throw new Error("offline");
    await new Promise((resolve) => setTimeout(resolve, status === "on" ? 20 : 0));
    sent.push(status);
  });
  await Promise.all([send("on"), send("lost"), send("off")]);
  assert.deepEqual(sent, ["on", "off"]);
});

test("keyEvents: named keys, characters and shortcuts", () => {
  assert.deepEqual(keyEvents("Enter").map((event) => [event.type, event.windowsVirtualKeyCode, event.text]), [["keyDown", 13, "\r"], ["keyUp", 13, undefined]]);
  const [down] = keyEvents("Control+a");
  assert.deepEqual([down.type, down.code, down.modifiers, down.text], ["rawKeyDown", "KeyA", 2, undefined]);
  assert.equal(keyEvents("Shift+Tab")[0].modifiers, 8);
  assert.equal(keyEvents("F5")[0].windowsVirtualKeyCode, 116);
});

test("hand-over: opens the page in a new tab, only the user's frames and input, no host permission, stops when closed", async () => {
  const chromeApi = fakeChrome({ granted: [] });
  const removed = new Set();
  const stored = {};
  Object.assign(chromeApi.tabs, {
    create: async ({ url, active }) => { chromeApi.calls.push(["create", url, active]); return { id: 7, windowId: 1 }; },
    onRemoved: { addListener: (fn) => removed.add(fn), removeListener: (fn) => removed.delete(fn) },
  });
  chromeApi.windows = { update: async (id, info) => chromeApi.calls.push(["focus", id, info.focused]) };
  chromeApi.storage = { local: { get: async (key) => ({ [key]: stored[key] }), set: async (values) => Object.assign(stored, values) } };
  const actions = [];
  const client = {
    results: [], frames: [], remotes: [], stopped: 0,
    handoverNext: async () => { if (actions.length) return actions.shift(); await new Promise((resolve) => setTimeout(resolve, 5)); return null; },
    handoverResult: async (id, result) => { client.results.push(result); },
    handoverFrame: async (id, frame) => { client.frames.push(frame); },
    handoverRemote: async (id, status) => { client.remotes.push(status); },
    handoverStop: async () => { client.stopped += 1; },
  };
  let ended = null;
  const handover = await new Handover({ client, chromeApi, sessionId: "s1", agentName: "Publisher", sleep: async () => {}, onEnd: (done) => { ended = done.endReason; } }).open("https://www.npmjs.com/login");
  assert.deepEqual(chromeApi.calls.slice(0, 2), [["create", "https://www.npmjs.com/login", true], ["focus", 1, true]]);
  assert.deepEqual(stored.handovers, { s1: { tabId: 7, agentName: "Publisher" } }, "a restarted worker finds it again");
  assert.ok(chromeApi.calls.some(([name, text]) => name === "badge" && text === "YOU"));

  actions.push({ id: "r1", type: "read" }, { id: "w1", type: "watch", on: true, maxWidthPx: 390 }, { id: "i1", type: "input", input: { type: "click", x: 10, y: 20 } });
  await until(() => client.results.some((result) => result.id === "i1"));
  assert.deepEqual(client.results[0], { id: "r1", ok: false, code: "blocked" }, "nothing an agent would send runs here");
  assert.equal(client.frames.length, 1);
  assert.ok(chromeApi.debugger.commands.some(([method, params]) => method === "Input.dispatchMouseEvent" && params.type === "mousePressed" && params.x === 10));
  assert.ok(!chromeApi.debugger.commands.some(([method]) => /^(Runtime|Network|Storage|DOM)\./.test(method)), "only Page and Input");
  assert.ok(!chromeApi.calls.some(([name]) => ["request", "operateInTab", "readTab"].includes(name)), "no host permission, no script in the page");
  assert.ok(chromeApi.debugger.commands.some(([method, params]) => method === "Emulation.setFocusEmulationEnabled" && params.enabled), "text reaches the tab while Chrome is in the background");

  // Noyau stops watching (agent switch, phone asleep): the frames pause, the debugger and the hand-over stay.
  actions.push({ id: "w2", type: "watch", on: false }, { id: "w3", type: "watch", on: true, maxWidthPx: 390 });
  await until(() => client.results.length >= 4);
  assert.ok(!chromeApi.calls.some(([name]) => name === "detach"), "not detached while nobody watches");
  assert.equal(chromeApi.calls.filter(([name]) => name === "attach").length, 1, "watching again needs no new attach");
  assert.ok(chromeApi.debugger.commands.some(([method]) => method === "Page.stopScreencast"));
  assert.equal(client.remotes.at(-1), "on");
  assert.equal(ended, null);

  for (const fn of removed) fn(7);
  await until(() => ended === "closed");
  assert.equal(client.stopped, 1);
  assert.ok(chromeApi.calls.some(([name]) => name === "detach"));
  assert.deepEqual(stored.handovers, {});
});

test("agent tab: the background opens the page an agent asked for, waits for the user's Allow, fills and uploads, remembers it", async () => {
  const chromeApi = fakeChrome({ url: "https://x.com/i/flow/signup", granted: ["http://127.0.0.1/*"], inTab: (action) => ({ ok: true, result: action.type === "read" ? { title: "Sign up", text: "Create" } : undefined }) });
  // The user asked to Allow each new site (Settings > Chrome for agents).
  const stored = { askBeforeNewSite: true };
  chromeApi.tabs.create = async ({ url, active }) => { chromeApi.calls.push(["create", url, active]); return { id: 7, windowId: 1 }; };
  chromeApi.storage = { local: { get: async (key) => ({ [key]: stored[key] }), set: async (values) => Object.assign(stored, values) } };
  const actions = [{ id: "a1", type: "read" }];
  const client = fakeLendClient(actions);
  const serverSites = [];
  client.siteAllowed = async (site) => { serverSites.push(site); return { added: true }; };
  client.allowedSites = async () => ({ sites: [...serverSites], askFirst: true });
  client.lendStart = async () => { throw new Error("a requested tab is already known to the server"); };
  const lending = new Lending({ client, chromeApi, sessionId: "s1", agentName: "X setup", serverOrigin: "http://127.0.0.1:4242", requested: true, sleep: async () => {} });
  lending.onChange = () => { if (!lending.stopped) void lending.remember(true); };
  await lending.open("https://x.com/i/flow/signup");
  assert.deepEqual(chromeApi.calls[0], ["create", "https://x.com/i/flow/signup", true]);
  await until(() => client.results.length === 1);
  assert.equal(client.results[0].code, "needs-approval", "a site the user has not allowed yet");
  await until(() => stored.agentTabs?.s1?.approval === "https://x.com");
  assert.deepEqual([stored.agentTabs.s1.tabId, stored.agentTabs.s1.site], [7, "https://x.com"], "a restarted worker, or a reloaded extension, finds the same tab again");

  assert.equal(client.results[0].site, "https://x.com");
  // Chrome grants every site through the manifest; the agent still waits for the user's Allow of this one.
  chromeApi.granted.add("https://x.com/*");
  // The user, away from this Chrome, allows x.com from Noyau: another site is not allowed by that.
  actions.push({ id: "al0", type: "allow", site: "https://evil.example" }, { id: "al1", type: "allow", site: "https://x.com" });
  await until(() => client.results.length === 3);
  assert.deepEqual(client.results.slice(1).map((result) => result.ok), [false, true]);
  actions.push({ id: "a2", type: "read" }, { id: "a3", type: "fill", selector: "input[name=password]", text: "s3cret" }, { id: "a4", type: "upload", selector: "input[type=file]", name: "avatar.png", mime: "image/png", data: "iVBORw==" });
  await until(() => client.results.length === 6);
  assert.deepEqual(client.results.slice(3).map((result) => result.ok), [true, true, true]);
  assert.equal(lending.approval, null);
  assert.ok(chromeApi.calls.some(([name, action]) => name === "operateInTab" && action.type === "fill"));

  assert.deepEqual([serverSites, stored.allowedSites], [["https://x.com"], ["https://x.com/*"]], "the Allow is remembered for every later lending");

  // Noyau closes the tab it opened, never one the user lent, nor one the user drives.
  chromeApi.tabs.remove = async (id) => { chromeApi.calls.push(["remove-tab", id]); };
  const closed = () => chromeApi.calls.filter(([name]) => name === "remove-tab").length;
  lending.requested = false;
  assert.equal((await lending.run({ type: "close" })).ok, false);
  lending.requested = true;
  lending.controller = "user";
  assert.equal((await lending.run({ type: "close" })).code, "taken-over");
  lending.controller = "agent";
  assert.deepEqual([(await lending.run({ type: "close" })).ok, closed()], [true, 1]);
  await lending.end("ended");
  assert.equal(client.stopped, 0, "ended by Noyau: nothing to tell it");
  assert.deepEqual(stored.agentTabs, {});
  assert.ok(chromeApi.granted.has("https://x.com/*"), "a remembered site keeps Chrome's access");

  // The next agent tab on x.com (a new lending, or the same tab after a reload) never asks again.
  actions.push({ id: "b1", type: "read" });
  const next = new Lending({ client, chromeApi, sessionId: "s2", agentName: "X setup", tabId: 7, serverOrigin: "http://127.0.0.1:4242", requested: true, sleep: async () => {} });
  await next.start({ url: "https://x.com/home", title: "Home" });
  await until(() => client.results.some((result) => result.id === "b1"));
  assert.equal(client.results.find((result) => result.id === "b1").ok, true);
  await next.end("ended");

  // Removed in Settings: the extension forgets it and gives the access back.
  serverSites.length = 0;
  assert.deepEqual(await syncRememberedSites({ chromeApi, client }), []);
  assert.ok(!chromeApi.granted.has("https://x.com/*"), "site access given back");
  assert.deepEqual(stored.allowedSites, []);
});

test("self-update: an unpacked extension behind this Noyau's version reloads once, never while a tab is driven", async () => {
  assert.deepEqual([isNewer("0.3.0", "0.2.1"), isNewer("0.10.0", "0.9.9"), isNewer("0.2.1", "0.2.1"), isNewer("", "0.2.1")], [true, true, false, false]);
  const make = (installType, version = "0.3.0") => {
    const stored = {};
    const chromeApi = {
      reloads: 0,
      management: { getSelf: async () => ({ installType }) },
      runtime: { getManifest: () => ({ version: "0.2.1" }), reload() { chromeApi.reloads += 1; } },
      storage: { local: { get: async (key) => ({ [key]: stored[key] }), set: async (values) => Object.assign(stored, values) } },
    };
    return { chromeApi, client: { extensionVersion: async () => ({ version }) } };
  };
  const store = make("normal");
  assert.equal(await reloadIfOutdated(store), false, "the Web Store updates its own copies");
  const unpacked = make("development");
  assert.equal(await reloadIfOutdated({ ...unpacked, busy: true }), false);
  assert.equal(await reloadIfOutdated(unpacked), true);
  assert.equal(await reloadIfOutdated(unpacked), false, "files still behind after a reload: no loop");
  assert.equal(unpacked.chromeApi.reloads, 1);
  assert.equal(await reloadIfOutdated(make("development", "0.2.1")), false);
});

test("Noyau on this computer: its own certificate refused, the client falls back to plain HTTP on loopback only", async () => {
  assert.deepEqual([plainLoopback("https://127.0.0.1:4242"), plainLoopback("https://localhost:4242"), plainLoopback("https://n.example"), plainLoopback("http://127.0.0.1:4242")],
    ["http://127.0.0.1:4242", "http://localhost:4242", null, null]);
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.startsWith("https://")) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ version: "0.3.1" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const client = new NoyauClient({ origin: "https://127.0.0.1:4242", token: "nyk_x", fetchImpl });
  assert.deepEqual(await client.extensionVersion(), { version: "0.3.1" });
  await client.extensionVersion();
  assert.deepEqual(urls, ["https://127.0.0.1:4242/api/extension/version", "http://127.0.0.1:4242/api/extension/version", "http://127.0.0.1:4242/api/extension/version"]);
  const remote = new NoyauClient({ origin: "https://n.example", token: "nyk_x", fetchImpl });
  await assert.rejects(remote.extensionVersion(), (error) => error.code === "unreachable");
  assert.equal(urls.filter((url) => url.startsWith("http://n.example")).length, 0, "never plain HTTP to another computer");
});

test("installed by Noyau: the preset key is sealed once, a new install replaces it, no preset changes nothing", async () => {
  const data = {};
  const storage = { get: async (key) => ({ [key]: data[key] }), set: async (values) => Object.assign(data, values), remove: async (key) => { delete data[key]; } };
  let key = null;
  const vault = new Vault({ storage, keys: { get: async () => key, set: async (next) => { key = next; }, clear: async () => { key = null; } } });
  let preset = { origin: "https://127.0.0.1:4242", token: "nyk_a", tokenId: "a", name: "Google Chrome on pc" };
  const fetchImpl = async () => (preset ? new Response(JSON.stringify(preset), { status: 200 }) : new Response("", { status: 404 }));
  const url = "chrome-extension://id/noyau-preset.json";
  assert.equal(await applyPreset({ vault, storage, fetchImpl, url }), true);
  assert.deepEqual(await vault.load(), { origin: "https://127.0.0.1:4242", tokenId: "a", name: "Google Chrome on pc", token: "nyk_a" });
  assert.equal(JSON.stringify(data).includes("nyk_a"), false, "only ciphertext in storage");
  assert.equal(await applyPreset({ vault, storage, fetchImpl, url }), false, "once");
  preset = { ...preset, token: "nyk_b", tokenId: "b" };
  assert.equal(await applyPreset({ vault, storage, fetchImpl, url }), true);
  assert.equal((await vault.load()).token, "nyk_b");
  preset = null;
  assert.equal(await applyPreset({ vault, storage, fetchImpl, url }), false);
  assert.equal((await vault.load()).token, "nyk_b");
});
