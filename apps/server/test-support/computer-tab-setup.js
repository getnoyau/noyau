// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the computer-tab*.test.js files: a computer tab on a made-up screen.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { ComputerBrowser } from "../computer-tab.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { ScreenControl } from "../screen-control/manager.js";

export const AGENT = "noyau-agent-one";

function fakeDriver(page) {
  const driver = { calls: [], page, values: {} };
  const record = (name) => async (...args) => { driver.calls.push([name, ...args]); };
  return Object.assign(driver, {
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false,
    capture: async () => ({ widthPx: 64, heightPx: 36, data: Buffer.alloc(64 * 36 * 4) }), pointer: async () => ({ x: 1, y: 1 }),
    move: record("move"), button: record("button"), wheel: record("wheel"), press: record("press"),
    type: async (text) => { driver.calls.push(["type", text]); },
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false,
    windows: async () => [{ id: 1, title: "Create account - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
    focusWindow: async () => true,
    readPage: async () => driver.page,
    readValueAt: async () => "AIza-the-key-2026",
  });
}

export async function setup(t, { master = true, allowed = true, available = true } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "computer-tab-"));
  const driver = fakeDriver({
    title: "Create account - Google Chrome", url: "https://shop.example/signup", text: "Create your shop",
    controls: [
      { tag: "input", type: "text", label: "Email", x: 100, y: 200, width: 200, height: 24 },
      { tag: "input", type: "password", label: "Password", x: 100, y: 260, width: 200, height: 24 },
      { tag: "button", type: "", label: "Sign up", x: 100, y: 320, width: 100, height: 30 },
      { tag: "button", type: "", label: "Sign in", x: 300, y: 320, width: 100, height: 30 },
    ],
  });
  const state = { master, allowed, opened: [], notified: [], asked: [] };
  const screenControl = new ScreenControl({ tidyPacing: { lookMs: 1, settleMs: 1 },
    dataDir, presenceCheckMs: 0, isEnabled: () => state.allowed, getMode: () => state.mode || "autonomous", isMasterOn: () => state.master, canRequest: () => true,
    openPage: async (_id, url) => { state.opened.push(url); return new URL(url).origin; },
    pick: () => (available ? { driver, reason: null } : { driver: null, reason: "no-display" }),
  });
  const browser = new ComputerBrowser({ screenControl, notifyEnable: (id) => state.notified.push(id), notifyAsk: (id, ask) => state.asked.push([id, ask]) });
  t.after(async () => { await screenControl.closeAll(); await fs.rm(dataDir, { recursive: true, force: true }); });
  return { driver, state, screenControl, browser };
}

export const NO_LENT_TAB = { get: () => null, blockedPorts: [], extensionOnline: () => false, extensionPaired: () => false, extensionReachable: () => false, handoverOf: () => null, refreshHandoverAsk: () => {} };

export async function serveBrowser(t, deps) {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.agentSessionId = request.get("x-agent") || undefined; request.profile = { id: "owner" }; next(); });
  app.use(missionBrowserRoutes({ missionBrowsers: { get: () => null }, lentTabs: NO_LENT_TAB, primaryProfileId: "owner", profileUploadDir: () => "/nonexistent", sessionVisible: () => true, store: new Map([[AGENT, { profileId: "owner" }]]), ...deps }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const item = app.listen(0, "127.0.0.1", () => resolve(item)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return async (method, route, body, agent = AGENT) => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/sessions/${AGENT}/browser${route}`, { method, headers: { "content-type": "application/json", ...(agent ? { "x-agent": agent } : {}) }, body: body && JSON.stringify(body) });
    return { status: reply.status, text: await reply.text() };
  };
}
