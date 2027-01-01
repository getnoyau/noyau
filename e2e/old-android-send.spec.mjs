// SPDX-License-Identifier: AGPL-3.0-only
// An installed Android app from before its own socket plugin: on a computer it pairs by key, the live link never
// opens. Messages must still be written to an agent, each typed once. Real isolated server, mocked Capacitor.
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Draws an input the server can read back, like a real agent CLI, and logs each message it is given.
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
if (process.argv.includes("--version")) { console.log("2.1.358 (Claude Code)"); process.exit(0); }
const rule = "─".repeat(50);
let input = "", note = "Ready", pasting = false;
const draw = () => process.stdout.write("\\x1b[2J\\x1b[H" + [note, rule, "❯ " + input.split("\\n").join("\\r\\n  "), rule, "  ? for shortcuts"].join("\\r\\n"));
process.stdin.setRawMode?.(true); process.stdin.setEncoding("utf8");
process.stdout.write("\\x1b[?2004h");
process.stdin.on("data", (data) => {
  for (const part of data.split(/(\\x1b\\[20[01]~)/)) {
    if (part === "\\x1b[200~") { pasting = true; continue; }
    if (part === "\\x1b[201~") { pasting = false; continue; }
    for (const key of part.replace(/\\x1b\\[[0-9;?]*[A-Za-z]/g, "")) {
      if (key === "\\r" && !pasting) { if (input.trim()) { fs.appendFileSync(path.join(process.env.HOME, "agent-input.log"), input.trim() + "\\n"); note = "Received"; } input = ""; }
      else if (key === "\\r" || key === "\\n") input += "\\n";
      else if (key === "\\x15") input = "";
      else if (key >= " ") input += key;
    }
  }
  draw();
});
draw(); setInterval(() => {}, 1e6);
`;

let noyau;
test.describe.configure({ timeout: 90_000 });
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: FAKE_CLAUDE }); });
test.afterAll(async () => { await noyau?.stop(); });

const received = async (text) => (await fs.readFile(path.join(noyau.directory, "agent-input.log"), "utf8").catch(() => "")).split(text).length - 1;

function mockOldAndroid() {
  const realFetch = window.fetch.bind(window);
  window.CapacitorCustomPlatform = { name: "android" };
  const headers = { CapacitorHttp: ["request"], Network: ["addListener", "removeListener", "getStatus"], App: ["addListener", "removeListener", "getLaunchUrl"],
    LocalNotifications: ["addListener", "removeListener", "checkPermissions", "getPending", "cancel", "schedule"], PushNotifications: ["addListener", "removeListener"], Preferences: ["get", "set", "remove"] };
  window.Capacitor = {
    PluginHeaders: Object.entries(headers).map(([name, methods]) => ({ name, methods: methods.map((method) => ({ name: method, rtype: /Listener/.test(method) ? "callback" : "promise" })) })),
    nativeCallback: () => "fixture-listener",
    nativePromise: async (plugin, method, options) => {
      if (plugin === "Network" && method === "getStatus") return { connected: true, connectionType: "wifi" };
      if (plugin === "LocalNotifications" && method === "checkPermissions") return { display: "denied" };
      if (plugin === "LocalNotifications" && method === "getPending") return { notifications: [] };
      if (plugin === "Preferences" && method === "get") return { value: null };
      if (plugin !== "CapacitorHttp") return {};
      const response = await realFetch(options.url, { method: options.method, headers: options.headers, credentials: "include", body: options.data === undefined ? undefined : typeof options.data === "string" ? options.data : JSON.stringify(options.data) });
      const answered = Object.fromEntries(response.headers);
      if ((answered["content-type"] || "").includes("application/json")) return { status: response.status, headers: answered, data: await response.text() };
      let binary = ""; for (const byte of new Uint8Array(await response.arrayBuffer())) binary += String.fromCharCode(byte);
      return { status: response.status, headers: answered, data: btoa(binary) };
    },
  };
}

// link: "never" closes every terminal socket; "cut" lets it open and drops it on the first message, which never reaches the server;
// "unacked" delivers that message to the server and drops the link before its answer comes back.
async function open(browser, { link = "never", theme = "dark", isOldApp = true } = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: theme });
  await noyau.login(context);
  await context.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:onboarding-dismissed", "1"); localStorage.setItem("noyau:native-server", location.origin); localStorage.setItem("noyau:signed-in", "1"); localStorage.setItem("noyau:profile", "admin"); });
  // The server's profile keeps the dark theme: the light one is painted over it for the screenshot and the audit.
  const paint = () => page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme === "light" ? "light" : "noyau");
  const id = await noyau.createSession(context, `Old app ${link}`);
  if (isOldApp) await context.addInitScript(mockOldAndroid);
  const page = await context.newPage();
  const posts = [];
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith(`/api/sessions/${id}/message`)) posts.push(request.postDataJSON()); });
  let cut = false;
  await page.routeWebSocket(/\/terminal/, (socket) => {
    if (link === "never" || cut) { void socket.close(); return; }
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (!String(message).includes('"type":"submit"')) { server.send(message); return; }
      cut = true;
      if (link === "unacked") server.send(message);
      void socket.close();
      if (link === "cut") void server.close();
    });
    // Nothing comes back once the link is dropped.
    server.onMessage((message) => { if (!cut) socket.send(message); });
  });
  await page.goto(`${noyau.url}/?session=${id}`);
  const field = page.locator(".agent-conversation textarea").first();
  await expect(field).toBeVisible({ timeout: 30_000 });
  const send = () => page.locator(".agent-chat-compose button[type=submit]").click();
  return { context, page, id, posts, field, send, paint };
}

for (const theme of ["dark", "light"]) {
  test(`a message leaves once while the live link never opens (${theme})`, async ({ browser }) => {
    const { context, page, posts, field, send, paint } = await open(browser, { theme });
    const text = `only once ${theme} ${Date.now()}`;
    await field.fill(text);
    await send();
    await expect.poll(() => received(text)).toBe(1);
    await expect(field).toHaveValue("");
    await expect(page.locator(".agent-conversation").getByText(text)).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Messages work. The live terminal needs the new app." })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".ny-m-thead-offline, .terminal-link-pill")).toHaveCount(0);
    await page.waitForTimeout(4000);
    expect(posts.map((post) => post.text)).toEqual([text]);
    expect(await received(text)).toBe(1);
    if (theme === "light") await paint();
    await page.screenshot({ path: `.data/e2e-results/old-android-send-${theme}.png` });
    const { auditUi } = await import("./ui-audit.mjs");
    expect(await auditUi(page, { scope: ".terminal-view, .agent-conversation" })).toEqual([]);
    await context.close();
  });
}

test("a message with an attached file leaves once", async ({ browser }) => {
  const { context, page, posts, field, send } = await open(browser);
  await page.locator('.agent-chat-compose input[type="file"]').setInputFiles({ name: "piece.txt", mimeType: "text/plain", buffer: Buffer.from("attached") });
  await expect(page.locator(".agent-conversation").getByText("piece.txt")).toBeVisible();
  const text = `with a file ${Date.now()}`;
  await field.fill(text);
  await send();
  await expect.poll(() => received(text)).toBe(1);
  await expect(field).toHaveValue("");
  expect(posts).toHaveLength(1);
  expect(posts[0].text).toContain("Attached file: ");
  await context.close();
});

test("a refused message stays in the field", async ({ browser }) => {
  const { context, page, field, send } = await open(browser);
  await page.route("**/api/sessions/*/message", (route) => route.fulfill({ status: 500, json: { error: "The agent could not take it." } }));
  // The mocked native request reads the page's own fetch, so the route above answers it.
  await field.fill("keep these words");
  await send();
  await expect(page.getByText("The agent could not take it.")).toBeVisible({ timeout: 20_000 });
  await expect(field).toHaveValue("keep these words");
  expect(await received("keep these words")).toBe(0);
  await context.close();
});

test("a message leaves by HTTP whatever keeps the live link shut", async ({ browser }) => {
  const { context, page, posts, field, send } = await open(browser, { isOldApp: false });
  const text = `no live link ${Date.now()}`;
  await field.fill(text);
  await send();
  await expect.poll(() => received(text)).toBe(1);
  await expect(field).toHaveValue("");
  await expect(page.getByRole("status").filter({ hasText: "Messages work." })).toHaveCount(0);
  await page.waitForTimeout(4000);
  expect(posts.map((post) => post.text)).toEqual([text]);
  expect(await received(text)).toBe(1);
  await context.close();
});

test("a message caught by a network cut goes once when the network is back", async ({ browser }) => {
  const { context, page, posts, field, send } = await open(browser, { link: "cut", isOldApp: false });
  await expect(page.locator(".ny-sub-connection")).toHaveText(/Connected$/, { timeout: 20_000 });
  let isCut = true; let asked = 0;
  await page.route("**/version.json", (route) => { if (!isCut) return route.continue(); asked += 1; return route.abort("internetdisconnected"); });
  const text = `network cut ${Date.now()}`;
  await field.fill(text);
  await send();
  await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(posts).toHaveLength(0);
  expect(await received(text)).toBe(0);
  // Something sent cannot leave: the calm word of a cut is not enough.
  await expect(page.locator(".ny-m-thead-offline")).toHaveClass(/is-lost/, { timeout: 15_000 });
  isCut = false;
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:network-return")));
  await expect.poll(() => received(text), { timeout: 30_000 }).toBe(1);
  await page.waitForTimeout(12_000);
  expect(posts).toHaveLength(1);
  expect(await received(text)).toBe(1);
  await context.close();
});

for (const [link, how] of [["cut", "before it reaches the server"], ["unacked", "after the server took it"]]) {
  test(`a message whose link drops ${how} is typed once`, async ({ browser }) => {
    const { context, page, posts, field, send } = await open(browser, { link });
    await expect(page.getByRole("status").filter({ hasText: "Messages work." })).toHaveCount(0);
    await expect(page.locator(".ny-sub-connection")).toHaveText(/Connected$/, { timeout: 20_000 });
    const text = `${link} on the way ${Date.now()}`;
    await field.fill(text);
    await send();
    await expect.poll(() => received(text), { timeout: 30_000 }).toBe(1);
    // The resend by HTTP happens in both cases; the server types it only if the first one never arrived.
    await expect.poll(() => posts.map((post) => post.text), { timeout: 20_000 }).toEqual([text]);
    await page.waitForTimeout(4000);
    expect(posts).toHaveLength(1);
    expect(await received(text)).toBe(1);
    await context.close();
  });
}
