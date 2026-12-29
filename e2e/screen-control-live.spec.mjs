// SPDX-License-Identifier: AGPL-3.0-only
// The whole chain on a private virtual screen (Xvfb), never a real one: a launched agent gets the desktop tools, opens
// Chrome, answers a native file picker, and Stop in Noyau ends it. Needs a built dist/, Xvfb and Chrome.
import { test, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const EMAIL = "founder@example.com";
const STOP_LIMIT_MS = 1000;
// Stands in for Claude: keeps what Noyau launched it with, so the test starts the very MCP server it was given.
const FAKE_CLAUDE = `#!/usr/bin/env node
if (!process.argv.includes("--append-system-prompt")) process.exit(0);
require("fs").writeFileSync(process.env.HOME + "/launch.json", JSON.stringify({ args: process.argv.slice(2), env: process.env }));
setInterval(() => {}, 1000);`;
// A bus that starts no service: Chrome would otherwise wait for a keyring to be unlocked before loading any page.
const BUS_CONFIG = `<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`;
const PAGE = `<title>Upload</title><body style="margin:0;font:32px sans-serif"><label style="display:grid;place-items:center;height:100vh;background:#dfe9ff"><span id="name">Choose a file</span>
<input type="file" hidden onchange="document.getElementById('name').textContent=this.files[0].name;fetch('/chosen?'+encodeURIComponent(this.files[0].name))"></label>`;

test.skip(process.platform !== "linux" || !["Xvfb", "google-chrome", "dbus-daemon"].every(has), "needs Xvfb, Chrome and D-Bus");

function mcpClient({ command, args }, env) {
  const child = spawn(command, args, { env, stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => { const reply = JSON.parse(line); waiting.get(reply.id)?.(reply); });
  let lastId = 0;
  const request = (method, params) => new Promise((resolve) => {
    lastId += 1;
    waiting.set(lastId, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: lastId, method, params })}\n`);
  });
  const use = async (name, input = {}) => {
    const { result } = await request("tools/call", { name, arguments: input });
    if (result.isError) throw new Error(result.content[0].text);
    return result.content[0].type === "image" ? result.content[0] : JSON.parse(result.content[0].text);
  };
  return { use, stop: () => child.kill() };
}

test("an allowed agent opens a page, answers the native file picker, Stop pauses it at once and one tap lets it go on", async ({ browser }) => {
  test.setTimeout(150_000);
  const processes = [];
  const start = async (command, args, stream) => {
    const child = spawn(command, args, { stdio: ["ignore", stream === 1 ? "pipe" : "ignore", "ignore", "pipe"] });
    processes.push(child);
    return String((await once(child.stdio[stream], "data"))[0]).trim();
  };
  const display = `:${await start("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], 3)}`;
  const busConfig = test.info().outputPath("bus.conf");
  await fs.writeFile(busConfig, BUS_CONFIG);
  const bus = await start("dbus-daemon", [`--config-file=${busConfig}`, "--nofork", "--print-address"], 1);
  const chosen = [];
  const site = http.createServer((request, response) => {
    if (request.url.startsWith("/chosen")) chosen.push(decodeURIComponent(request.url.split("?")[1]));
    response.setHeader("content-type", "text/html");
    response.end(PAGE);
  }).listen(0, "127.0.0.1");
  await once(site, "listening");
  const noyau = await startIsolatedNoyau({ claudeScript: FAKE_CLAUDE, env: { DISPLAY: display, XAUTHORITY: "/dev/null", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: null, DBUS_SESSION_BUS_ADDRESS: bus, GTK_USE_PORTAL: "0" } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: { width: 1280, height: 800 } });
  let agent = null;
  try {
    const chromeDir = path.join(noyau.directory, ".config/google-chrome");
    await fs.mkdir(path.join(chromeDir, "Default"), { recursive: true });
    await fs.writeFile(path.join(chromeDir, "First Run"), "");
    await fs.writeFile(path.join(chromeDir, "Local State"), JSON.stringify({ browser: { last_whats_new_version: 9999 }, profile: { info_cache: { Default: { name: "Founder", user_name: EMAIL } } } }));
    await fs.writeFile(path.join(noyau.directory, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: EMAIL } }));
    await fs.writeFile(path.join(noyau.directory, "invoice.pdf"), "%PDF");
    await noyau.login(context);
    await noyau.api(context, "PUT", "/api/screen-control/enabled", { enabled: true });
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Shop", rootPath: noyau.directory });
    const { enabled } = await noyau.api(context, "PUT", `/api/projects/${project.id}/screen/enabled`, { enabled: true });
    expect(enabled).toBe(true);
    const { session } = await noyau.api(context, "POST", "/api/sessions", { name: "Atlas", assistant: "claude", cwd: noyau.directory, projectId: project.id });
    await noyau.api(context, "PUT", `/api/sessions/${session.id}/screen/mode`, { mode: "autonomous" });
    let launch = null;
    await expect.poll(async () => { launch = await fs.readFile(path.join(noyau.directory, "launch.json"), "utf8").then(JSON.parse, () => null); return Boolean(launch); }, { timeout: 15_000, message: await noyau.tmux("capture-pane", "-p", "-t", session.id).catch(String) }).toBe(true);
    expect(launch.args.join(" ")).toContain("Never type a password");
    const config = launch.args.find((arg) => arg.startsWith("--mcp-config="));
    agent = mcpClient(JSON.parse(config.slice("--mcp-config=".length)).mcpServers["noyau-desktop"], launch.env);

    const page = await context.newPage();
    await page.goto(`${noyau.url}/?lang=en`);
    const shoot = async (name) => {
      await fs.writeFile(shotPath(`screen-live-${name}.png`), Buffer.from((await agent.use("screenshot")).data, "base64"));
    };
    const windowNamed = async (title) => {
      let found;
      await expect.poll(async () => {
        const windows = await agent.use("windows");
        found = windows.find((item) => title.test(item.title));
        return windows.map((item) => item.title).join(", ");
      }, { timeout: 20_000 }).toMatch(title);
      await agent.use("focus_window", { id: found.id });
      await agent.use("wait", { seconds: 1 });
      return found;
    };
    await agent.use("open", { url: `http://127.0.0.1:${site.address().port}/` });
    const chrome = await windowNamed(/\bUpload - /);
    await shoot("1-page");
    await agent.use("click", { x: chrome.x + chrome.width / 2, y: chrome.y + chrome.height * 0.6 });
    await windowNamed(/Open File|Ouvrir/);
    await shoot("2-native-dialog");
    await agent.use("type", { text: path.join(noyau.directory, "invoice.pdf") });
    await agent.use("wait", { seconds: 1 });
    await shoot("3-typed");
    await agent.use("press", { key: "Enter" });
    await expect.poll(() => chosen).toEqual(["invoice.pdf"]);
    await agent.use("wait", { seconds: 1 });
    await shoot("4-chosen");

    const banner = page.getByTestId("screen-control-pill");
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: shotPath("screen-live-5-banner.png") });
    const waiting = agent.use("wait", { seconds: 10 }).then(() => "finished", (error) => error.message);
    await page.waitForTimeout(300);
    const startedAtMs = Date.now();
    await banner.getByTestId("screen-control-banner-stop").click();
    expect(await waiting).toMatch(/stopped you/);
    expect(Date.now() - startedAtMs).toBeLessThan(STOP_LIMIT_MS);
    await expect(agent.use("screenshot")).rejects.toThrow(/stopped you/);
    await expect(banner).toHaveCount(0);

    const { history } = await noyau.api(context, "GET", `/api/sessions/${session.id}/screen`);
    const actions = history.map((step) => step.action).reverse();
    for (const action of ["open", "windows", "focus", "screenshot", "click", "type", "press", "stop"]) expect(actions).toContain(action);
    expect(history.find((step) => step.action === "press").shot).toMatch(/^[0-9a-f]{64}$/);

    // The conversation says it once: closed or answered, the card goes, and the pause stays until "Let it continue".
    const stop = () => noyau.api(context, "POST", `/api/sessions/${session.id}/screen/stop`);
    const overview = () => noyau.api(context, "GET", `/api/sessions/${session.id}/screen`);
    const sizes = [[1280, 800], [390, 844]];
    for (const [width, height] of sizes) {
      if (width === 390) await stop();
      expect((await overview()).enabled).toBe(true);
      await page.setViewportSize({ width, height });
      await page.goto(`${noyau.url}/?session=${session.id}&lang=en`);
      const card = page.getByTestId("screen-paused-card");
      await expect(card).toBeVisible({ timeout: 10_000 });
      expect(await auditUi(page, { scope: ".screen-paused-card" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-paused-${width}.png`) });
      if (width === 1280) {
        await card.getByTestId("screen-paused-close").click();
        await expect(card).toHaveCount(0);
        const polled = page.waitForResponse("**/api/screen-control");
        await page.reload();
        await polled;
      } else {
        await page.locator(".agent-chat-bottom textarea").first().fill("Carry on without the screen.");
        await page.locator(".agent-chat-send").click();
      }
      await expect(card).toHaveCount(0, { timeout: 10_000 });
      expect((await overview()).paused).toBe(true);
      await page.screenshot({ path: shotPath(`screen-paused-gone-${width}.png`) });
      const toolbar = page.locator(".terminal-toolbar");
      await (width < 760 ? toolbar.getByRole("button", { name: "Thread actions" }) : toolbar.locator(".terminal-actions").getByRole("button", { name: "Agent actions" })).click();
      await page.getByRole("dialog", { name: "Thread actions" }).getByRole("button", { name: /^Screen/ }).click();
      const tab = page.locator(".agent-workbench");
      await expect(tab.getByTestId("screen-paused-card")).toBeVisible({ timeout: 10_000 });
      expect(await auditUi(page, { scope: ".screen-paused-card" })).toEqual([]);
      // The phone's drawer slides in.
      await tab.evaluate(async (node) => { for (let root = node; root; root = root.parentElement) await Promise.all(root.getAnimations().map((animation) => animation.finished)); });
      await page.waitForTimeout(500);
      await page.screenshot({ path: shotPath(`screen-paused-tab-${width}.png`) });
      await tab.getByTestId("screen-control-resume").click();
      await expect(tab.getByTestId("screen-paused-card")).toHaveCount(0);
      await agent.use("screenshot");
    }

    // Settings lists who is paused, each with its switch.
    for (const [width, height] of sizes) {
      await stop();
      await page.setViewportSize({ width, height });
      await page.goto(`${noyau.url}/?view=settings&section=agents&lang=en`);
      const list = page.getByTestId("computer-control-off-agents");
      await expect(list).toContainText("Paused by Stop", { timeout: 10_000 });
      await list.scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: '[data-testid="computer-control-off-agents"]' })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-off-agents-${width}.png`) });
      await list.getByRole("switch", { name: "Atlas" }).click();
      await expect(list).toHaveCount(0);
      await agent.use("screenshot");
    }
  } catch (error) {
    const failed = await agent?.use("screenshot").catch(() => null);
    if (failed) await fs.writeFile(shotPath("screen-live-failure.png"), Buffer.from(failed.data, "base64")).catch(() => {});
    throw error;
  } finally {
    agent?.stop();
    await context.close();
    await noyau.stop();
    site.closeAllConnections();
    site.close();
    for (const child of processes.reverse()) child.kill();
  }
});
