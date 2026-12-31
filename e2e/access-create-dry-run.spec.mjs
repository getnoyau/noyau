// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, test, expect } from "@playwright/test";
import { providePluginSdk } from "../apps/server/plugins/installer.js";
import { ACCESS_SERVICES } from "../packages/shared/access-services.js";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The whole "Create it for me" flow on a real isolated server, against a fake key page: a plugin asks, the founder agrees and signs
// in, the agent creates the key with its real command lines, Noyau checks it and connects the plugin. No real service is contacted.
// The point: the key reaches the vault and the plugin, and is nowhere else.
test.use({ actionTimeout: 15_000 });
const hex = (size) => crypto.randomBytes(size).toString("hex");
const SERVICES = {
  // answers: what the service replies to the right key, by the end of the path.
  zernio: { title: "Zernio", host: "api.zernio.com", header: "authorization", answers: { profiles: { data: [{}] } }, newKey: () => `sk_${hex(24)}` },
  youtube: { title: "YouTube", host: "www.googleapis.com", header: "x-goog-api-key", answers: { i18nLanguages: { items: [] } }, newKey: () => `AIza${hex(18).slice(0, 35)}` },
  instagram: { title: "Instagram", host: "graph.instagram.com", header: "authorization", answers: { me: { data: [{ user_id: "1", username: "atlas" }] } }, newKey: () => `IGAA${hex(40)}` },
  // Its first token is short-lived and travels in an address, as in Meta's own tools: the second one is the key.
  facebook: { title: "Facebook", host: "graph.facebook.com", header: "authorization", answers: { debug_token: { data: { is_valid: true, expires_at: 4e9, scopes: ["pages_show_list", "pages_read_engagement", "read_insights"] } }, accounts: { data: [{ id: "1", name: "Atlas" }] } }, newKey: () => `EAA${hex(50)}`, isExtended: true },
  threads: { title: "Threads", host: "graph.threads.com", header: "authorization", answers: { me: { id: "1", username: "atlas" }, threads_insights: { data: [] }, debug_token: { data: { is_valid: true, expires_at: 4e9, scopes: ["threads_basic", "threads_manage_insights", "threads_content_publish"] } } }, newKey: () => `THAA${hex(60)}` },
  linkedin: { title: "LinkedIn", host: "api.linkedin.com", header: "authorization", answers: { userinfo: { sub: "1", name: "Atlas" } }, newKey: () => `AQX${hex(170)}` },
  // Its page shows other secrets next to the key, and the account has no credits.
  x: { title: "X", host: "api.x.com", header: "authorization", answers: { credits: { data: { total_balance: 0, prepaid_balance: 0, free_balance: 0, free_grants: [] } } }, newKey: () => `AAAA${hex(24)}%2F${hex(24)}%3D`, others: () => ({ "Consumer Key": `a1${hex(11)}Z`, "Consumer Secret</h3><p>Shown once. Copy it now and keep it in a safe place, because it is never shown again.</p><h3>": `b2${hex(24)}` }) },
};
const PASSWORD = "correct horse battery";
const manifestOf = (service) => ({
  manifestVersion: 1, id: "planner", name: "Planner", version: "1.0.0", author: { name: "Noyau" }, license: "MIT", noyau: ">=0.300.0", permissions: ["secrets:account"], server: "server.js",
  contributes: {
    connections: [{ id: service, title: SERVICES[service].title, route: `PUT /connections/${service}`, field: "key", create: service }],
    views: [{ id: "main", title: "Planner", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }],
  },
});
// It says a fingerprint of what it got, never the key: a page can only learn that.
const serverOf = (service) => `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({ routes: {
  "PUT /connections/${service}": async ({ body }, ctx) => { console.error("got " + body.key); await ctx.accountSecrets.set("own", body.key); await ctx.storage.set("for", { project: body.project, fields: Object.keys(body).sort(), size: body.key.length }); return { connected: true }; },
  "GET /voice/accounts": async ({ query }, ctx) => { const kept = await ctx.storage.get("for"); return { accounts: kept?.project === query.project ? [{ network: "YouTube", handle: "@atlas", followers: 42, on: "2026-12-25", read: true }] : [] }; },
  "GET /state": async (_request, ctx) => ({ got: await ctx.storage.get("for") }),
} });
`;
const PAGE = `<!doctype html><html><body><button id="connect">Connect</button><output id="out"></output><output id="state"></output><script>
let next = 0; const waiting = {};
const call = (message) => new Promise((resolve, reject) => { const id = ++next; waiting[id] = { resolve, reject }; parent.postMessage({ ...message, id }, "*"); });
addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type !== "noyau:result" || !waiting[event.data.id]) return;
  const { resolve, reject } = waiting[event.data.id]; delete waiting[event.data.id];
  event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.result);
});
const ask = (op) => call({ type: "noyau:connect", op, service: "SERVICE", project: "PROJECT" });
const show = (id, work) => work.then((value) => { document.getElementById(id).textContent = JSON.stringify(value); }, (error) => { document.getElementById(id).textContent = "error: " + error.message; });
document.getElementById("connect").addEventListener("click", () => show("out", ask("start")));
show("out", ask("start")).then(() => show("state", ask("status")));
</script></body></html>`;

// The service's key page: sign-in first, then a key shown a single time.
async function fakeSite(key, short, others) {
  const shown = Object.entries(others).map(([name, value]) => `<h3>${name}</h3><p>${value}</p>`).join("");
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://site.test");
    if (pathname === "/signed") { response.writeHead(303, { location: "/dashboard/api-keys", "set-cookie": "in=1; Path=/" }); return response.end(); }
    if (pathname === "/create" && request.method === "POST") { server.created += 1; response.writeHead(200, { "content-type": "application/json" }); return response.end(JSON.stringify({ key: short || key })); }
    if (pathname === "/extend") return response.end(key);
    response.writeHead(200, { "content-type": "text/html" });
    if (!/\bin=1\b/.test(request.headers.cookie || "")) return response.end(`<title>Sign in</title><h1>Sign in to continue</h1><a href="/signed" id="sign-in">Sign in</a>`);
    if (pathname === "/debug") {
      return response.end(`<title>Access token tool</title><h1>Access token</h1><input id="first" value="${short}"><button id="extend">Extend access token</button><p id="long"></p>
<script>document.getElementById("extend").onclick = async () => { document.getElementById("long").textContent = await (await fetch("/extend")).text(); document.querySelector("h1").textContent = "Your new token"; };</script>`);
    }
    response.end(`<title>API keys</title><h1>API keys</h1><label>Name <input id="name"></label><button id="create">Create API key</button><section id="made"></section>
<script>document.getElementById("create").onclick = async () => { const { key } = await (await fetch("/create", { method: "POST" })).json(); document.getElementById("made").innerHTML = "<h2>Copy your API key</h2><p>You will not see it again.</p>${shown}<h3>Bearer Token</h3><code></code>"; document.querySelector("#made code").textContent = key; ${short ? "document.getElementById('made').insertAdjacentHTML('beforeend', '<a id=inspect>Open in the token tool</a>'); document.getElementById('inspect').href = '/debug?access_token=' + key;" : ""} };</script>`);
  });
  server.created = 0;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

// Loaded into the server only: its calls to the service's API stay here. NODE_OPTIONS goes at once, so that no child inherits it.
const FAKE_API = ({ host, header, answers }, hash) => `import { createHash } from "node:crypto";
delete process.env.NODE_OPTIONS;
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (new URL(String(url?.url || url)).host !== ${JSON.stringify(host)}) return real(url, init);
  const token = String(new Headers(init.headers).get(${JSON.stringify(header)})).replace("Bearer ", "");
  const isRight = createHash("sha256").update(token).digest("hex") === ${JSON.stringify(hash)};
  return new Response(JSON.stringify(isRight ? ${JSON.stringify(answers)}[new URL(String(url)).pathname.split("/").pop()] : { error: "Invalid key " + token }), { status: isRight ? 200 : 401, headers: { "content-type": "application/json" } });
};
`;

// The agent: it reads its brief, then runs the brief's own commands in its terminal and keeps everything they print.
// login: a vault login it tries to type on this page, which is not the network's own site.
const AGENT = (site, { entry, field, isExtended, login = null }) => `import { spawnSync } from "node:child_process";
import fs from "node:fs";
const log = (text) => { process.stdout.write(text + "\\n"); fs.appendFileSync(process.env.HOME + "/agent-output.log", text + "\\n"); };
let brief = process.argv.slice(2).join(" ");
let isStarted = false;
let isReporting = false;
const report = () => {
  const playbook = /node "?([^\\s"]+noyau-playbook\\.mjs) status (pbr-\\w+)/.exec(brief);
  if (isReporting || !playbook) return;
  isReporting = true;
  const { stdout, stderr } = spawnSync(process.execPath, [playbook[1], "connections", playbook[2]], { encoding: "utf8" });
  log("REPORT " + stdout + stderr + "REPORT DONE");
};
const go = () => {
  report();
  const setup = /noyau-access\\.mjs check (acs-\\w+)/.exec(brief);
  const browser = /node "?([^\\s"]+noyau-browser\\.mjs)/.exec(brief);
  if (isStarted || !setup || !browser) return;
  isStarted = true;
  const run = (script, ...args) => { const { stdout, stderr, status } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" }); log("$ " + args.join(" ") + "\\n" + stdout + stderr + "exit " + status); return stdout; };
  const web = (...args) => run(browser[1], ...args);
  const access = (...args) => run(browser[1].replace("noyau-browser", "noyau-access"), ...args);
  access("status");
  web("open", "${site}/dashboard/api-keys", "--isolated");
  web("read");
  if (${Boolean(login)}) { web("fill-secret", "--name", "${login}", "--selector", "#sign-in"); web("fill-secret", "--name", "Bank", "--selector", "#sign-in"); }
  web("ask", "Sign in, then hand back");
  web("read");
  web("type", "#name", "Noyau - Atlas");
  web("click", "#create");
  web("wait-text", "Copy your API key");
  web("read");
  web("screenshot", process.env.HOME + "/key.png");
  web("record", "start", "key");
  if (${Boolean(isExtended)}) { web("click", "#inspect"); web("wait-text", "Access token"); web("read"); web("click", "#extend"); web("wait-text", "Your new token"); web("read"); }
  web("save-secret", "--name", "${entry}", "--secret", "${field}"${isExtended ? ', "--selector", "#long"' : ""});
  web("read");
  web("annotations");
  web("screenshot", process.env.HOME + "/key.png");
  web("click", "text=${"no such control"}");
  access("check", setup[1]);
  log("FLOW DONE");
};
if (process.argv.includes("--version")) { console.log("2.1.0"); process.exit(0); }
go();
process.stdin.on("data", (chunk) => { brief += chunk; go(); });
setInterval(() => {}, 1000);
`;

async function seedPlugin(directory, projectId, service, manifest = manifestOf(service)) {
  const code = path.join(directory, "plugins", "installed", manifest.id, "1.0.0");
  await fs.mkdir(path.join(code, "ui"), { recursive: true });
  await fs.writeFile(path.join(code, "noyau-plugin.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(code, "server.js"), serverOf(service));
  await fs.writeFile(path.join(code, "ui", "index.html"), PAGE.replace("PROJECT", projectId).replace("SERVICE", service));
  await fs.writeFile(path.join(code, "package.json"), JSON.stringify({ type: "module" }));
  await providePluginSdk(path.resolve("packages/plugin-sdk"), code);
  const now = new Date().toISOString();
  await fs.writeFile(path.join(directory, "plugins", "state.json"), JSON.stringify({ [manifest.id]: { installed: true, enabled: true, availability: "admins", granted: manifest.permissions, version: "1.0.0", source: { kind: "registry", id: manifest.id, version: "1.0.0" }, settings: {}, installedAt: now, updatedAt: now } }));
}

// Every file under the server's folder that holds one of these texts in clear.
async function filesWith(directory, needles) {
  const found = [];
  for (const entry of await fs.readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const bytes = await fs.readFile(file).catch(() => Buffer.alloc(0));
    if (needles.some((needle) => bytes.includes(needle))) found.push(path.relative(directory, file));
  }
  return found;
}

for (const [service, fake] of Object.entries(SERVICES)) test(`dry run: the agent creates the ${fake.title} key, which reaches the vault and the plugin and nothing else`, async ({ browser }) => {
  test.setTimeout(180_000);
  const key = fake.newKey();
  const { entry, field } = ACCESS_SERVICES[service];
  const short = fake.isExtended ? fake.newKey() : null;
  const others = fake.others?.() || {};
  const parts = [key, short, ...Object.values(others)].filter(Boolean).flatMap((value) => [value, value.slice(0, 20), value.slice(-20)]);
  const site = await fakeSite(key, short, others);
  const address = `http://127.0.0.1:${site.address().port}`;
  // The server has its own home: its browser is the one installed for the tests.
  const browsers = path.resolve(chromium.executablePath(), "../../..");
  const noyau = await startIsolatedNoyau({ env: { PLAYWRIGHT_BROWSERS_PATH: browsers }, claudeScript: "#!/bin/sh\nexec node \"$HOME/agent.mjs\" \"$@\"\n", files: { "agent.mjs": AGENT(address, { entry, field, isExtended: fake.isExtended }), "fake-api.mjs": FAKE_API(fake, crypto.createHash("sha256").update(key).digest("hex")) } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const created = await noyau.api(context, "POST", "/api/projects", { name: "Atlas", rootPath: noyau.directory });
    const projectId = (created.project || created).id;
    await noyau.halt();
    await seedPlugin(noyau.directory, projectId, service);
    noyau.env.NODE_OPTIONS = `--import ${path.join(noyau.directory, "fake-api.mjs")}`;
    await noyau.start();

    const page = await context.newPage();
    const heard = [];
    page.on("response", async (response) => { if (response.url().includes("/api/")) heard.push(await response.text().catch(() => "")); });
    // Until the first real click, the page reports no gesture (Playwright's own queries count as one).
    await page.addInitScript(() => {
      const real = Object.getOwnPropertyDescriptor(Navigator.prototype, "userActivation").get;
      Object.defineProperty(Navigator.prototype, "userActivation", { configurable: true, get() { return window.__gestures ? real.call(this) : { isActive: false, hasBeenActive: false }; } });
    });
    await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:planner/main")}`);
    const frame = page.frameLocator("iframe.nyplug-frame");
    await expect(frame.locator("#out"), "a page cannot open the window by itself").toHaveText(/^error: /, { timeout: 30_000 });
    await expect(frame.locator("#state")).toHaveText(JSON.stringify({ available: true, setup: null, stored: false }));

    // The founder: Connect, a master password for the vault, the isolated browser, then the start.
    await page.evaluate(() => { window.__gestures = true; });
    await frame.locator("#connect").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("For Planner, project Atlas");
    const passwords = dialog.locator(".vault-lock input[type=password]");
    await expect(passwords, "a new vault: its password and the confirmation").toHaveCount(2);
    for (const index of [0, 1]) await passwords.nth(index).fill(PASSWORD);
    await dialog.locator(".vault-lock button[type=submit]").click();
    await dialog.getByRole("button", { name: /isolated/i }).click();
    await page.screenshot({ path: shotPath("dry-run-window.png") });
    expect(await auditUi(page, { scope: "[role=dialog]" })).toEqual([]);
    const card = dialog.getByTestId("access-create");
    await card.getByRole("button", { name: "Create it for me" }).click();
    if (ACCESS_SERVICES[service].choice) await card.getByTestId("access-choice").getByRole("radio", { name: /^Figures only/ }).check();
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toHaveAttribute("data-status", "working", { timeout: 30_000 });

    // Their only other part: signing in, then handing the browser back.
    const setups = `/api/projects/${projectId}/access-setups`;
    const { agentId } = (await noyau.api(context, "GET", setups)).setups[0];
    const remote = `/api/sessions/${agentId}/browser`;
    const output = () => fs.readFile(path.join(noyau.directory, "agent-output.log"), "utf8").catch(() => "");
    const panes = async () => {
      const ids = (await noyau.tmux("list-panes", "-a", "-F", "#{pane_id}")).trim().split("\n");
      return (await Promise.all(ids.map((id) => noyau.tmux("capture-pane", "-p", "-J", "-S", "-", "-t", id)))).join("\n");
    };
    await expect.poll(async () => (await noyau.api(context, "GET", remote)).state?.ask?.reason || "", { timeout: 40_000 }).toContain("Sign in, then hand back").catch(async (error) => { throw new Error(`${error.message}\n--- agent ---\n${await output()}\n--- panes ---\n${await panes()}`); });
    await noyau.api(context, "POST", `${remote}/control`, { controller: "user" });
    await noyau.api(context, "POST", `${remote}/action`, { type: "click", selector: "#sign-in" });
    await noyau.api(context, "POST", `${remote}/control`, { controller: "agent" });

    await expect(card).toHaveAttribute("data-status", "connected", { timeout: 60_000 });
    await expect.poll(output).toContain("FLOW DONE");
    const said = await output();
    await page.screenshot({ path: shotPath("dry-run-connected.png") });
    await dialog.getByRole("button", { name: "Close" }).last().click();
    await expect(frame.locator("#out")).toHaveText(JSON.stringify({ available: true, setup: { status: "connected", error: null }, stored: true }));

    // The agent did see the page of the key, masked, and could not take a picture of it.
    expect(site.created).toBe(1);
    expect(said).toContain("Copy your API key");
    if (fake.isExtended) expect(said, "the address of a page is masked too").toMatch(/access_token=\S*\[?secret|access_token=\[secret/);
    expect(said).toContain("[secret hidden: use save-secret]");
    expect(said.match(/Pictures of the page are off/g)).toHaveLength(3);
    expect(said).toContain("The key works and is connected. You are done.");
    await expect(fs.access(path.join(noyau.directory, "key.png"))).rejects.toThrow();

    // The key is where it belongs: in the vault, for its owner, and with the plugin, for this project alone.
    const inVault = await page.evaluate(async ({ vault, PASSWORD, field }) => {
      const send = async (method, route, body, token) => (await fetch(vault + route, { method, headers: { "content-type": "application/json", ...(token ? { "x-noyau-vault": token } : {}) }, body: body && JSON.stringify(body) })).json();
      const { token } = await send("POST", "/unlock", { password: PASSWORD });
      const { entries } = await send("GET", "/entries", null, token);
      return { entries, shown: await send("POST", `/entries/${entries[0].id}/reveal`, { name: field }, token) };
    }, { vault: `/api/projects/${projectId}/vault`, PASSWORD, field });
    expect(inVault.entries.map((entry) => entry.service)).toEqual([entry]);
    expect(JSON.stringify(inVault.shown)).toContain(key);
    expect((await noyau.api(context, "GET", "/api/plugins/planner/routes/state")).got).toEqual({ project: projectId, fields: ["key", "project"], size: key.length });

    // And nowhere else: the agent's output and terminal, the steps, the answers the app got, the server's log, any file.
    const pane = await panes();
    expect(pane).toContain("FLOW DONE");
    const { steps } = (await noyau.api(context, "GET", remote)).state;
    expect(steps.length).toBeGreaterThan(4);
    const revealed = JSON.stringify(inVault.shown);
    const places = { said, pane, steps: JSON.stringify(steps), setups: JSON.stringify(await noyau.api(context, "GET", setups)), plugin: JSON.stringify(await noyau.api(context, "GET", "/api/plugins/planner/logs").catch(() => "")), log: noyau.log(), heard: heard.filter((text) => text !== revealed).join("\n") };
    for (const [name, text] of Object.entries(places)) for (const part of parts) expect(text.includes(part), `the key is in: ${name}`).toBe(false);
    expect(await filesWith(noyau.directory, parts)).toEqual([]);
  } finally {
    await context.close();
    await noyau.stop();
    await new Promise((resolve) => { site.closeAllConnections(); site.close(resolve); });
  }
});

// The same key asked by the "Connect your social accounts" playbook: suggested because the vault holds the channel's login, it goes to
// Social with nothing more to click, and the login never leaves the vault for a page that is not the network's own.
test("dry run: the playbook connects an existing YouTube channel to Social and reports what it reads", async ({ browser }) => {
  test.setTimeout(180_000);
  const fake = SERVICES.youtube;
  const key = fake.newKey();
  const login = `pw-${hex(12)}`;
  const { entry, field } = ACCESS_SERVICES.youtube;
  const site = await fakeSite(key, null, {});
  const address = `http://127.0.0.1:${site.address().port}`;
  const noyau = await startIsolatedNoyau({ env: { PLAYWRIGHT_BROWSERS_PATH: path.resolve(chromium.executablePath(), "../../..") }, claudeScript: "#!/bin/sh\nexec node \"$HOME/agent.mjs\" \"$@\"\n", files: { "agent.mjs": AGENT(address, { entry, field, login: "YOUTUBE_ATLAS" }), "fake-api.mjs": FAKE_API(fake, crypto.createHash("sha256").update(key).digest("hex")) } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const created = await noyau.api(context, "POST", "/api/projects", { name: "Atlas", rootPath: noyau.directory });
    const projectId = (created.project || created).id;
    await noyau.halt();
    const planner = manifestOf("youtube");
    const query = { id: "accounts", route: "GET /voice/accounts", description: "The accounts a project follows.", params: { project: "project" }, returns: "{ accounts }" };
    await seedPlugin(noyau.directory, projectId, "youtube", { ...planner, id: "noyau-social", name: "Social", permissions: [...planner.permissions, "voice:read"], contributes: { ...planner.contributes, voice: { queries: [query] } } });
    noyau.env.NODE_OPTIONS = `--import ${path.join(noyau.directory, "fake-api.mjs")}`;
    await noyau.start();

    const page = await context.newPage();
    await page.goto(noyau.url);
    await page.evaluate(async ({ vault, PASSWORD, login }) => {
      const post = async (route, body, token) => { const reply = await fetch(vault + route, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-noyau-vault": token } : {}) }, body: JSON.stringify(body) }); if (!reply.ok) throw new Error(`${route} ${reply.status}`); return reply.json(); };
      const { token } = await post("/setup", { password: PASSWORD });
      for (const service of ["YOUTUBE_ATLAS", "Bank"]) await post("/entries", { service, values: { password: login } }, token);
    }, { vault: `/api/projects/${projectId}/vault`, PASSWORD, login });

    // First in the catalog for this project, then one question.
    await page.goto(`${noyau.url}/?view=playbooks`);
    const first = page.locator(".pb-card-wrap").first();
    await expect(first).toContainText("Connect your social accounts", { timeout: 30_000 });
    await expect(first.getByTestId("pb-card-suggested")).toBeVisible();
    await first.locator(".pb-card").click();
    await page.locator(".pb-apply button.primary").click();
    const quiz = page.locator(".pb-quiz");
    for (const name of ["YouTube", "Zernio"]) await quiz.locator(".pb-option").filter({ has: page.getByText(name, { exact: true }) }).click();
    await quiz.getByRole("button", { name: "Confirm my answer" }).click();
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Access/ }).click();
    await page.locator(".vault-lock input[type=password]").first().fill(PASSWORD);
    await page.locator(".vault-lock button[type=submit]").click();
    const card = page.getByTestId("access-create");
    await expect(card.getByTestId("access-create-logins")).toContainText("YOUTUBE_ATLAS");
    await card.getByRole("button", { name: /isolated/i }).click();
    await page.screenshot({ path: shotPath("dry-run-playbook-access.png") });
    await card.getByRole("button", { name: "Create it for me" }).click();
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toHaveAttribute("data-status", "working", { timeout: 30_000 });

    const { agentId } = (await noyau.api(context, "GET", `/api/projects/${projectId}/access-setups`)).setups[0];
    const remote = `/api/sessions/${agentId}/browser`;
    const output = () => fs.readFile(path.join(noyau.directory, "agent-output.log"), "utf8").catch(() => "");
    await expect.poll(async () => (await noyau.api(context, "GET", remote)).state?.ask?.reason || "", { timeout: 40_000 }).toContain("Sign in, then hand back").catch(async (error) => { throw new Error(`${error.message}\n${await output()}`); });
    await noyau.api(context, "POST", `${remote}/control`, { controller: "user" });
    await noyau.api(context, "POST", `${remote}/action`, { type: "click", selector: "#sign-in" });
    await noyau.api(context, "POST", `${remote}/control`, { controller: "agent" });
    await expect(card).toHaveAttribute("data-status", "connected", { timeout: 60_000 });
    await expect(page.getByTestId("playbook-access-linked")).toHaveText("Social has this key, for this project only.");
    await page.screenshot({ path: shotPath("dry-run-playbook-connected.png") });
    expect((await noyau.api(context, "GET", "/api/plugins/noyau-social/routes/state")).got).toEqual({ project: projectId, fields: ["key", "project"], size: key.length });

    // Nothing to link by hand any more: only the founder's confirmation in Social, then the agent's report.
    const base = `/api/projects/${projectId}/playbooks`;
    const [run] = (await noyau.api(context, "GET", base)).runs;
    expect(run.steps.map((step) => [step.id, step.state])).toEqual([["youtube-key", "done"], ["social-link", "done"], ["social-accounts", "todo"], ["social-verify", "todo"]]);
    await noyau.api(context, "POST", `${base}/${run.id}/launch`, {});
    await expect.poll(output, { timeout: 40_000 }).toContain("REPORT DONE");
    const said = await output();
    expect(said).toContain("YouTube: key checked and given to Social");
    expect(said).toContain("YouTube @atlas: 42 followers on 2026-12-25");
    expect(said).toMatch(/"YOUTUBE_ATLAS" can only be typed on accounts\.google\.com/);
    expect(said).toContain("This vault value is not for the agent of a key");
    for (const secret of [key, login]) for (const [name, text] of Object.entries({ said, log: noyau.log(), run: JSON.stringify(await noyau.api(context, "GET", base)) })) expect(text.includes(secret), `a secret is in: ${name}`).toBe(false);
    expect(await filesWith(noyau.directory, [key, login])).toEqual([]);
  } finally {
    await context.close();
    await noyau.stop();
    await new Promise((resolve) => { site.closeAllConnections(); site.close(resolve); });
  }
});
