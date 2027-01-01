// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import https from "node:https";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { PHONE } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shortTmpDir } from "../apps/server/test-support/short-tmp.js";
import { killTmuxServer } from "../apps/server/test-support/killed.js";

const exec = promisify(execFile);
// A terminal remount right after the tap must not steal the focus during this window.
const FOCUS_HOLD_MS = 1000;
async function port() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const number = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return number;
}
async function ready(portNumber) {
  return new Promise((resolve) => {
    const request = https.get({ hostname: "127.0.0.1", port: portNumber, path: "/version.json", rejectUnauthorized: false, timeout: 500 }, (response) => { response.resume(); resolve(response.statusCode === 200); });
    request.on("error", () => resolve(false));
    request.on("timeout", () => request.destroy());
  });
}

test("agent terminal accepts typing after switching views on desktop and touch", async ({ browser }) => {
  // Dedicated server + two browsers: ~45 s alone, more when the full suite loads the machine.
  test.setTimeout(150_000);
  const directory = await shortTmpDir("noyau-terminal-e2e-");
  const binary = path.join(directory, "fake-claude");
  await fs.writeFile(binary, '#!/bin/sh\nprintf "READY\\n"\nexec cat\n', { mode: 0o700 });
  const codexBinary = path.join(directory, "fake-codex");
  await fs.writeFile(codexBinary, `#!/bin/sh\nprintf '%s\\n' "You've hit your usage limit. Upgrade to Pro or try again at 6:09 PM." "? for shortcuts"\nexec cat\n`, { mode: 0o700 });
  await fs.writeFile(path.join(directory, "access-token"), "isolated-test-only");
  await fs.writeFile(path.join(directory, "profiles.json"), JSON.stringify({ admin: { name: "Test", primary: true, theme: "noyau", setupPending: false } }));
  // PATH reduced to node: otherwise the server launches the real agy, which writes to HOME after it exits.
  const bin = path.join(directory, "bin");
  await fs.mkdir(bin);
  await fs.symlink(process.execPath, path.join(bin, "node"));
  const mainPort = await port();
  let securePort = await port();
  while (securePort === mainPort) securePort = await port();
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: directory, TMUX_TMPDIR: directory, NOYAU_WORKSPACE_ROOT: directory, NOYAU_POWER: "off", NOYAU_DATA_DIR: directory, NOYAU_TOKEN: "isolated-test-only", NOYAU_URL: `https://127.0.0.1:${mainPort}`, PORT: String(mainPort), HOST: "127.0.0.1", NOYAU_HTTPS_PORT: String(securePort), CLAUDE_BIN: binary, CODEX_BIN: codexBinary, NODE_ENV: "production" };
  for (const key of ["TMUX", "TMUX_PANE", "NOYAU_TLS_CERT", "NOYAU_TLS_KEY", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]) delete env[key];
  const server = spawn(process.execPath, ["apps/server/index.js"], { cwd: process.cwd(), env, stdio: "ignore" });
  const contexts = [];
  try {
    await expect.poll(() => ready(mainPort), { timeout: 15_000 }).toBe(true);
    const desktop = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, locale: "fr-FR" });
    contexts.push(desktop);
    const page = await desktop.newPage();
    await page.goto(`https://127.0.0.1:${mainPort}/`);
    const sessionId = await page.evaluate(async (cwd) => {
      const auth = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "isolated-test-only" }) });
      if (!auth.ok) throw new Error("Isolated authentication failed");
      localStorage.setItem("noyau:lang", "fr");
      const response = await fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Test", description: "Test isolé", assistant: "claude", cwd }) });
      if (!response.ok) throw new Error("Isolated session creation failed");
      return (await response.json()).session.id;
    }, directory);
    const codexId = await page.evaluate(async (cwd) => {
      const headers = { "content-type": "application/json" };
      const response = await fetch("/api/sessions", { method: "POST", headers, body: JSON.stringify({ name: "Codex limite fictive", assistant: "codex", cwd }) });
      if (!response.ok) throw new Error("Could not create isolated Codex");
      return (await response.json()).session.id;
    }, directory);
    await expect.poll(() => page.evaluate(async (id) => {
      const response = await fetch(`/api/sessions/${id}/conversation`, {});
      return response.ok ? (await response.json()).paneQuotaExhausted : false;
    }, codexId), { timeout: 15_000 }).toBe(true);
    const capturePane = async () => {
      try { return (await exec("tmux", ["capture-pane", "-p", "-t", sessionId], { env })).stdout; }
      catch { return ""; }
    };
    const seen = async (marker) => (await capturePane()).includes(marker);
    await expect.poll(() => seen("READY"), { timeout: 15_000 }).toBe(true);
    await expect.poll(async () => page.evaluate(async () => {
      const response = await fetch("/api/sessions", {});
      return response.ok ? (await response.json()).sessions?.length : -response.status;
    }), { timeout: 15_000 }).toBeGreaterThan(0);
    const memoryResult = await page.evaluate(async (target) => {
      const headers = { "content-type": "application/json" };
      const base = `/api/agent-tools/agents/${encodeURIComponent(target)}/memory`;
      const put = async (text) => fetch(base, { method: "PUT", headers, body: JSON.stringify({ text }) });
      if (!(await put("ancienne note fictive")).ok) return "first-write-failed";
      const current = await put("nouvelle note fictive");
      if (!current.ok) return "second-write-failed";
      const revision = (await current.json()).revision;
      const list = await fetch(`${base}/history`, { headers });
      if (!list.ok) return "history-failed";
      const versions = (await list.json()).versions;
      const previous = versions.find((version) => version.size === "ancienne note fictive".length);
      if (!previous) return "version-missing";
      const restored = await fetch(`${base}/history/${encodeURIComponent(previous.id)}/restore`, { method: "POST", headers, body: JSON.stringify({ revision }) });
      if (!restored.ok) return "restore-failed";
      return (await restored.json()).notes === "ancienne note fictive" ? "ok" : "incorrect-restore";
    }, sessionId);
    expect(memoryResult).toBe("ok");
    const { NOYAU_AGENT_TOKEN: _token, NOYAU_SESSION_ID: _session, ...isolatedEnv } = env; // token and session of the agent running the tests: foreign to the isolated server
    const cliEnv = { ...isolatedEnv, NOYAU_API_URL: `https://127.0.0.1:${mainPort}` };
    const memoryCli = async (...args) => (await exec(process.execPath, ["scripts/noyau-agent.mjs", "memory", sessionId, ...args], { env: cliEnv })).stdout;
    const firstListText = await memoryCli("list");
    expect(firstListText).not.toContain("ancienne note fictive");
    const noteId = JSON.parse(firstListText).active[0].id;
    await memoryCli("edit", noteId, "note fictive corrigée");
    await memoryCli("archive", noteId);
    expect(JSON.parse(await memoryCli("list")).archived.map((item) => item.id)).toContain(noteId);
    await memoryCli("unarchive", noteId);
    await memoryCli("delete", noteId);
    expect(JSON.parse(await memoryCli("list")).active).toHaveLength(0);
    const accountResult = await page.evaluate(async (id) => {
      const headers = { "content-type": "application/json" };
      const account = await fetch("/api/claude-accounts", { method: "POST", headers, body: JSON.stringify({ name: "Compte fictif" }) });
      if (!account.ok) return "account-create-failed";
      const setting = await fetch(`/api/sessions/${encodeURIComponent(id)}/claude-auto-switch`, { method: "PATCH", headers, body: JSON.stringify({ enabled: false }) });
      if (!setting.ok || (await setting.json()).enabled !== false) return "auto-setting-failed";
      const sessions = await fetch("/api/sessions", { headers });
      if (!sessions.ok) return "sessions-failed";
      const data = await sessions.json();
      const accounts = data.quotas?.claudeAccounts;
      // The hidden "primary" account is no longer shown once a settings account exists.
      if (!Array.isArray(accounts) || accounts.length !== 1 || accounts[0].name !== "Compte fictif") return "account-quotas-missing";
      if (accounts.some((entry) => Object.hasOwn(entry, "identity"))) return "identity-exposed";
      const extra = accounts.find((entry) => entry.id !== "primary");
      const patch = await fetch(`/api/claude-accounts/${extra.id}`, { method: "PATCH", headers, body: JSON.stringify({ name: "Renommé" }) });
      if (!patch.ok || (await patch.json()).account.name !== "Renommé") return "account-rename-failed";
      const deleted = await fetch(`/api/claude-accounts/${extra.id}`, { method: "DELETE", headers });
      if (!deleted.ok) return "account-delete-failed";
      const after = await (await fetch("/api/sessions", { headers })).json();
      if (after.quotas.claudeAccounts.length !== 1) return "account-delete-stale";
      return "ok";
    }, sessionId);
    expect(accountResult).toBe("ok");
    const sessionResponse = await page.evaluate(async () => (await fetch("/api/sessions", {})).json());
    await page.route("**/api/sessions", (route) => route.fulfill({ json: sessionResponse }));
    await page.route("**/api/modules", (route) => route.fulfill({ json: { modules: [], proposals: [] } }));
    await page.route("**/api/projects", (route) => route.fulfill({ json: { projects: [] } }));
    await page.route("**/memory/usage", (route) => route.fulfill({ json: { used: 32000, limit: 32000 } }));
    await page.goto(`https://127.0.0.1:${mainPort}/?session=${sessionId}`);
    await expect(page.locator(".agent-chat-timeline-sidebar")).toHaveClass(/open/, { timeout: 20000 });
    // Under load, a re-render can close the panel right after the click: reopen until it holds.
    await expect(async () => {
      if (!(await page.locator(".ny-tmenu").isVisible())) await page.getByLabel("Actions de l’agent").click();
      await expect(page.getByRole("button", { name: /^Moteur/ })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });
    await page.getByRole("button", { name: /^Moteur/ }).click();
    await expect(page.getByRole("radiogroup", { name: "Moteur" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator(".ny-tmenu")).toHaveCount(0);
    await expect(page.locator(".memory-warning")).toBeVisible({ timeout: 20000 });
    await page.locator(".memory-warning").click();
    await expect(page.getByRole("dialog", { name: "Mémoire commune" })).toBeVisible();
    // Header × and footer « Fermer » both close the dialog; use the header one.
    await page.getByRole("dialog", { name: "Mémoire commune" }).locator("header").getByRole("button", { name: "Fermer" }).click();
    // Outside a repo, the conversation keeps the terminal toggle in "•••" only (0a4a5913).
    await expect(async () => {
      const item = page.getByRole("group", { name: "Raccourcis" }).getByRole("button", { name: "Afficher le terminal" });
      if (!(await item.isVisible())) await page.getByLabel("Actions de l’agent").click({ timeout: 2000 });
      await item.click({ timeout: 2000 });
    }).toPass({ timeout: 20000 });
    await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
    await page.keyboard.type("DesktopTerminalMarker");
    await expect.poll(() => seen("DesktopTerminalMarker"), { timeout: 15_000 }).toBe(true);
    await page.keyboard.press("Enter");
    // Echoed while typing, then printed again by `cat` once Enter reached the pane.
    await expect.poll(async () => (await capturePane()).split("DesktopTerminalMarker").length - 1, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);

    const mobile = await browser.newContext({ ignoreHTTPSErrors: true, ...PHONE, locale: "fr-FR" });
    contexts.push(mobile);
    await mobile.addCookies(await desktop.cookies());
    await seedStorage(mobile, { local: { "noyau:physical-keyboard": "1" } });
    const phone = await mobile.newPage();
    await phone.goto(`https://127.0.0.1:${mainPort}/?session=${sessionId}`);
    // Phone: the agent's table of contents and actions go through the "•••" sheet (Actions du fil).
    await phone.getByRole("button", { name: "Actions du fil" }).tap();
    await phone.getByRole("button", { name: /Panneau latéral/ }).tap();
    await expect(phone.locator(".agent-chat-timeline-sidebar")).toHaveClass(/open/);
    await phone.locator(".agent-chat-timeline-drawer").getByRole("button", { name: "Fermer" }).tap();
    await expect(phone.locator(".agent-chat-timeline-sidebar")).not.toHaveClass(/open/);
    // In the sheet, the engine is a native system list, full row.
    await phone.getByRole("button", { name: "Actions du fil" }).tap();
    await expect(phone.getByLabel("Fournisseur")).toBeVisible({ timeout: 20000 });
    await phone.getByLabel("Fournisseur").tap();
    await phone.keyboard.press("Escape");
    // Phone: the action bar is hidden, the terminal toggle is in the "•••" sheet.
    // The header also carries the toggle; use the sheet's « Raccourcis » entry.
    await expect(async () => {
      const item = phone.getByRole("group", { name: "Raccourcis" }).getByRole("button", { name: "Afficher le terminal" });
      if (!(await item.isVisible())) await phone.getByRole("button", { name: "Actions du fil" }).tap();
      await item.tap({ timeout: 2000 });
    }).toPass({ timeout: 20000 });
    await phone.locator(".xterm-screen").evaluate((screen) => {
      screen.addEventListener("mousedown", () => document.querySelector(".xterm-helper-textarea")?.focus());
    });
    await phone.locator(".terminal-frame").tap({ position: { x: 80, y: 120 } });
    const field = phone.getByLabel("Clavier terminal");
    await expect(field).toBeFocused();
    // Do not let a terminal remount steal focus immediately after the tap.
    await phone.waitForTimeout(FOCUS_HOLD_MS);
    await expect(field).toBeFocused();
    await field.fill("MobileTerminalMarker");
    await expect.poll(() => seen("MobileTerminalMarker"), { timeout: 15_000 }).toBe(true);
  } finally {
    for (const context of contexts) await context.close();
    const exited = server.exitCode !== null || server.signalCode !== null ? Promise.resolve() : new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM");
    const force = setTimeout(() => server.kill("SIGKILL"), 5000);
    await exited; clearTimeout(force);
    killTmuxServer(env);
    await fs.rm(directory, { recursive: true, force: true });
  }
});
