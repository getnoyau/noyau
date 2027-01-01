// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import express from "express";
import { screenControlRoutes } from "../apps/server/routes/screen-control.js";
import { ScreenControl } from "../apps/server/screen-control/manager.js";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];
// On a phone the mode and the hand-over are in the menu of the one-line banner.
const showControls = async (page) => { const more = page.getByTestId("screen-control-banner-more"); if (await more.count() && await more.getAttribute("aria-expanded") === "false") await more.click(); };
const BASE = "/api/sessions/atlas-agent/screen";
const SCREEN = { widthPx: 1920, heightPx: 1080 };
const DESKTOP_HTML = `<body style="margin:0;height:100vh;font:20px system-ui;background:#26343a;color:#eee"><div style="height:40px;background:#111;text-align:center;line-height:40px">09:41</div>
<div style="position:absolute;left:560px;top:260px;width:800px;height:480px;border-radius:14px;background:#2d2d2d;box-shadow:0 20px 60px #0008"><div style="display:flex;justify-content:space-between;padding:16px;background:#3a3a3a;border-radius:14px 14px 0 0"><span>Cancel</span><b>Open a file</b><span style="background:#e95420;padding:4px 16px;border-radius:6px">Open</span></div><p style="padding:0 24px">logo.png</p><p style="margin:0 12px;padding:12px;background:#5a2d1e;border-radius:8px">invoice-2026.pdf</p></div></body>`;

// The server with a fake screen: one state behind the switch, the live view and the banner.
async function mockServer(page, context, initial = {}) {
  const shot = await context.newPage();
  await shot.setViewportSize({ width: SCREEN.widthPx, height: SCREEN.heightPx });
  await shot.setContent(DESKTOP_HTML);
  const frame = (await shot.screenshot({ type: "jpeg", quality: 70 })).toString("base64");
  await shot.close();
  const server = { enabled: false, projectEnabled: false, stops: 0, available: true, message: "", open: false, controller: "agent", ask: null, isScreenLocked: false, mode: "supervised", planApproved: true, pendingStop: null, confirm: null, unattended: null, unasked: [], choices: [], modes: [], stoppedActions: 0, answers: [], actions: [], controls: [], steps: [{ atMs: Date.UTC(2026, 11, 13, 9), actor: "agent", action: "screenshot" }, { atMs: Date.UTC(2026, 11, 13, 9, 0, 4), actor: "agent", action: "click", x: 640, y: 310, count: 2 }], ...initial };
  const supervision = () => ({ mode: server.mode, unattended: server.unattended, planApproved: server.planApproved, pendingStop: server.pendingStop, confirm: server.confirm });
  const state = () => ({ ...supervision(), controller: server.controller, takenBy: null, isScreenLocked: server.isScreenLocked, ...SCREEN, steps: server.steps, ask: server.ask, url: "" });
  const overview = () => ({ enabled: server.enabled, mode: server.mode, unattended: server.unattended, available: server.available, message: server.message, open: server.open, state: server.open ? state() : null });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const body = request.postDataJSON?.() || {};
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/screen-control") return json({ active: server.open ? { sessionId: "atlas-agent", name: "Atlas checkout", controller: server.controller, ask: server.ask, step: server.steps.at(-1), ...supervision() } : null, computer: { available: server.available, enabled: true, requests: [], off: [], unasked: server.open ? [] : server.unasked } });
    // The project's own browser, with a network signed in and one on another account.
    if (pathname === "/api/projects/shop/browser") return json({ available: true, created: true, running: false, allPages: false, networks: [{ id: "instagram", label: "Instagram", account: "atlas.shop", state: "connected", seen: "atlas.shop", checkedAt: 1 }, { id: "x", label: "X", account: "atlas_shop", state: "otherAccount", seen: "a.much.longer.personal.account.name", checkedAt: 1 }] });
    if (pathname.startsWith("/api/projects/shop/screen")) {
      if (request.method() === "PUT") server.projectEnabled = body.enabled;
      return json({ enabled: server.projectEnabled, available: server.available, message: server.message });
    }
    if (pathname === `${BASE}/stop`) {
      // A pause: the setting stays as it was.
      Object.assign(server, { stops: server.stops + 1, open: false });
      return json(overview());
    }
    if (pathname === BASE) return json({ ...overview(), history: [...server.steps].reverse() });
    if (pathname === `${BASE}/enabled`) {
      server.enabled = body.enabled;
      if (!body.enabled) server.open = false;
      return json(overview());
    }
    if (pathname === `${BASE}/control`) {
      server.controls.push(body);
      server.controller = body.controller;
      if (body.controller === "agent") server.ask = null;
      server.steps.push({ atMs: Date.UTC(2026, 11, 13, 9, 0, 9), actor: "user", action: body.controller === "user" ? "take-back" : "give-back" });
      return json(state());
    }
    if (pathname === `${BASE}/unattended`) {
      server.choices.push(body);
      if (server.refusal) return json({ error: server.refusal }, 403);
      Object.assign(server, { mode: "unattended", unattended: { untilMs: body.duration === "until-off" ? null : Date.now() + 3_600_000, pays: body.pays, count: 0 } });
      return json(overview());
    }
    if (pathname === `${BASE}/hide-unasked`) { server.unasked = []; return json(overview()); }
    if (pathname === `${BASE}/mode`) { server.modes.push(body.mode); Object.assign(server, { mode: body.mode, unattended: null, planApproved: false, pendingStop: null }); return json({ mode: body.mode }); }
    if (pathname === `${BASE}/stop-action`) { Object.assign(server, { stoppedActions: server.stoppedActions + 1, planApproved: false, pendingStop: null }); return json({ ok: true }); }
    if (pathname.startsWith(`${BASE}/confirm/`)) { server.answers.push([pathname, body]); Object.assign(server, { confirm: null, planApproved: body.approved }); return json({ status: body.approved ? "approved" : "declined" }); }
    if (pathname === `${BASE}/action`) { server.actions.push(body); return json({ step: { actor: "user", action: body.type }, state: state() }); }
    if (pathname === `${BASE}/frame`) return server.isScreenLocked ? json({ error: "The screen is locked." }, 400) : json({ data: frame, ...SCREEN });
    if (pathname === `${BASE}/stream`) return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\n${server.isScreenLocked ? "" : `event: frame\ndata: ${JSON.stringify({ data: frame, ...SCREEN })}\n\n`}` });
    // The other project sections are not under test: unavailable, they stay out of the way.
    if (pathname.startsWith("/api/projects/shop/")) return json({ error: "Not available" }, 404);
    if (pathname.endsWith("/autonomy")) return json({ settings: {} });
    return json({});
  });
  return server;
}

// The real routes and session on a screen that does not exist. A mocked route can only answer a finished stream.
async function startScreenServer() {
  const sessionId = "noyau-agent-atlas";
  const nothing = async () => {};
  const driver = {
    clicks: 0, open: nothing, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), move: nothing, press: nothing, releaseAll: nothing, close: () => {}, isPasswordFocused: async () => false,
    button: async (_name, isDown) => { if (isDown) driver.clicks += 1; },
    capture: async (area) => { const widthPx = area?.width || 64; const heightPx = area?.height || 40; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4) }; },
    windows: async () => [{ id: 1, title: "Notes", app: "notes", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
  };
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-banner-"));
  const screenControl = new ScreenControl({ dataDir, presenceCheckMs: 0, isEnabled: () => true, pick: () => ({ driver, reason: null }) });
  const app = express().use(express.json()).use((request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(screenControlRoutes({ screenControl, store: new Map([[sessionId, { name: "Atlas checkout", profileId: "owner" }]]), projects: new Map(), primaryProfileId: "owner", sessionVisible: () => true, setEnabled: nothing, setProjectEnabled: nothing }));
  app.use((_request, response) => response.json({}));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const session = await screenControl.acquire(sessionId);
  const close = async () => { await screenControl.closeAll(); server.closeAllConnections(); server.close(); await fs.rm(dataDir, { recursive: true, force: true }); };
  return { origin: `http://127.0.0.1:${server.address().port}`, session, driver, close };
}

for (const viewport of VIEWPORTS) {
  for (const theme of ["noyau", "light"]) {
    test(`screen control ${viewport.name} ${theme}: allow, watch, take back, drive, give back`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context);
      const isPhone = viewport.name === "phone";
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      await expect(page.getByRole("heading", { name: "Screen" })).toBeVisible();
      await expect(page.getByTestId("screen-control-banner")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".nyds" })).toEqual([]);

      // Off by default; the switch applies at once.
      await page.getByRole("button", { name: "Agent settings" }).click();
      const option = page.getByTestId("screen-control-option");
      const toggle = option.getByRole("checkbox");
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(toggle).toBeChecked();
      expect(server.enabled).toBe(true);
      await option.scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: ".edit-agent-modal" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-option-${viewport.name}-${theme}.png`) });
      await page.getByRole("button", { name: "Cancel" }).click();

      // The agent takes the screen: the live view comes up on its own and stands in for the banner.
      server.open = true;
      const banner = page.getByTestId("screen-control-banner");
      const live = page.getByTestId("screen-control-live");
      await expect(live.locator("img")).toBeVisible();
      await expect(live).toContainText("double click at 640, 310");
      await expect(banner).toHaveCount(0);
      expect(await auditUi(page, { scope: ".nyds" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-agent-${viewport.name}-${theme}.png`) });

      // Watching only: a tap does nothing until the screen is taken back.
      await live.getByTestId("mission-browser-screen").click({ position: { x: 100, y: 100 } });
      expect(server.actions).toEqual([]);

      // From the live view: take back, right click, then a plain click, in real screen pixels.
      await expect(live.getByTestId("screen-control-takeover")).toHaveText("Take back");
      await live.getByTestId("screen-control-takeover").click();
      await expect(live.getByRole("toolbar")).toBeVisible();
      if (isPhone) await expect(live).toHaveClass(/is-fullscreen/);
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-drive-${viewport.name}-${theme}.png`) });
      const choice = await live.getByRole("combobox").boundingBox();
      expect(choice.x + choice.width).toBeLessThanOrEqual(viewport.width - 8);
      await live.getByRole("combobox").selectOption("right");
      const screen = live.getByTestId("mission-browser-screen");
      const inner = await screen.evaluate((node) => ({ width: node.clientWidth, height: node.clientHeight }));
      const middle = { position: { x: inner.width / 2, y: inner.height / 2 } };
      await screen.click(middle);
      await screen.click(middle);
      await expect.poll(() => server.actions.filter((action) => action.type === "click").length).toBe(2);
      const [right, plain] = server.actions.filter((action) => action.type === "click");
      expect([right.button, plain.button]).toEqual(["right", undefined]);
      expect(Math.abs(right.x - 960)).toBeLessThanOrEqual(6);
      expect(Math.abs(right.y - 540)).toBeLessThanOrEqual(6);
      await live.getByTestId("screen-control-takeover").click();
      await expect(live).not.toHaveClass(/is-fullscreen/);

      await page.getByTestId("screen-control-history").getByRole("button").click();
      await expect(page.getByTestId("screen-control-history")).toContainText("took the screen back");
      expect(await auditUi(page, { scope: ".nyds" })).toEqual([]);

      server.open = false;
      await expect(banner).toHaveCount(0, { timeout: 10_000 });
    });

    test(`screen control ${viewport.name} ${theme}: the banner takes the screen back from any view`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context, { enabled: true, open: true });
      await page.goto(`/e2e/screen-control.html?theme=${theme}&pane=0`);
      const banner = page.getByTestId("screen-control-banner");
      await page.getByTestId("screen-control-pill-open").click();
      await expect(banner).toHaveAccessibleName("Atlas checkout is controlling this computer's screen");
      await expect(banner).toContainText("Atlas checkout");
      expect((await banner.boundingBox()).height).toBeLessThan(48);
      expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-banner-${viewport.name}-${theme}.png`) });
      await showControls(page);
      await page.getByTestId("screen-control-banner-control").click();
      await expect(banner).toHaveAccessibleName(/^You took the screen back/);
      expect(server.controls).toEqual([{ controller: "user" }]);
      await page.mouse.move(5, viewport.height - 5);
      // The button fades from one colour to the other: the last state counts.
      await expect.poll(() => auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-taken-${viewport.name}-${theme}.png`) });
      await showControls(page);
      await page.getByTestId("screen-control-banner-control").click();
      await expect(banner).toHaveAttribute("data-controller", "agent");
      server.open = false;
      await expect(banner).toHaveCount(0, { timeout: 10_000 });
    });

    test(`screen control ${viewport.name} ${theme}: the live view shows the mode, the plan to approve, and each action with its Stop`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context, { enabled: true, open: true, planApproved: false, confirm: { id: "confirm-1", kind: "plan", summary: "1. Open the settings app\n2. Open Display\n3. Move the brightness slider" } });
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const live = page.getByTestId("screen-control-live");
      const line = live.getByTestId("screen-control-next");
      const shoot = (state) => page.screenshot({ path: shotPath(`screen-supervised-${state}-${viewport.name}-${theme}.png`) });
      await expect(live.locator("img")).toBeVisible();
      await expect(page.getByTestId("screen-control-banner")).toHaveCount(0);

      // The card is in the live view, once, and the picture stays in sight.
      const card = page.getByTestId("screen-control-confirm");
      await expect(card).toHaveCount(1);
      await expect(live.getByTestId("screen-control-confirm")).toBeVisible();
      await expect(card.getByTestId("screen-control-confirm-watch")).toHaveCount(0);
      await expect(line).toHaveText("No approved plan: the agent can look, not act.");
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await shoot("plan");
      await card.getByTestId("screen-control-confirm-approve").click();
      await expect(card).toHaveCount(0);
      expect(server.answers).toEqual([[`${BASE}/confirm/confirm-1/answer`, { approved: true }]]);
      await expect(line).toContainText("Plan approved");

      server.pendingStop = { label: "click \"Save the brightness and close the settings window\"", untilMs: Date.now() + 3000 };
      await expect(line).toContainText("Next: click");
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await shoot("next");
      await live.getByTestId("screen-control-stop-action").click();
      await expect(live.getByTestId("screen-control-stop-action")).toHaveCount(0);
      expect(server.stoppedActions).toBe(1);
      await expect(line).toContainText("No approved plan");

      await live.getByTestId("screen-control-mode").selectOption("autonomous");
      await expect(line).toContainText("Acts on its own");
      expect(server.modes).toEqual(["autonomous"]);
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await shoot("autonomous");
    });

    test(`screen control ${viewport.name} ${theme}: the live view shows the steps of a small task whole`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const path = "/usr/local/Cellar/node@24/24.11.1/libexec/lib/node_modules/corepack/shims/nodewin/very-long-folder-name-without-any-space/bin/node";
      const steps = [
        { do: "click", name: "Add", opensFiles: true, role: "button", place: "bottomLeft" }, { do: "press", key: "Meta+Shift+g" }, { do: "type", text: path }, { do: "press", key: "Enter" }, { do: "click", name: "Open", isInFiles: true },
      ];
      await mockServer(page, context, { enabled: true, open: true, mode: "autonomous", confirm: { id: "confirm-1", kind: "system", summary: "Let Node.js read the shop's backup disk, so that the nightly copy works again", steps } });
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const task = page.getByTestId("screen-control-live").getByTestId("screen-control-task");
      await expect(task.getByRole("listitem")).toHaveCount(5);
      expect(await task.evaluate((node) => [node.scrollHeight - node.clientHeight, node.scrollWidth - node.clientWidth])).toEqual([0, 0]);
      for (const id of ["approve", "decline"]) await expect(page.getByTestId(`screen-control-confirm-${id}`)).toBeInViewport({ ratio: 1 });
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-task-live-${viewport.name}-${theme}.png`) });
    });

    test(`screen control ${viewport.name} ${theme}: the banner shows an action as soon as it is announced, not at the next poll`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const { origin, session, driver, close } = await startScreenServer();
      try {
        // The real server, except that the poll never sees the action: only the stream can show it.
        await page.route("**/api/**", async (route) => {
          const { pathname, search } = new URL(route.request().url());
          if (pathname !== "/api/screen-control") return route.continue({ url: `${origin}${pathname}${search}` });
          const reply = await (await route.fetch({ url: `${origin}${pathname}` })).json();
          return route.fulfill({ json: { ...reply, active: reply.active && { ...reply.active, pendingStop: null } } });
        });
        session.answerConfirm(session.requestConfirm("plan", "1. Click Save").id, true);
        await page.goto(`/e2e/screen-control.html?theme=${theme}&pane=0`);
        const banner = page.getByTestId("screen-control-banner");
        const isPhone = viewport.name === "phone";
        const status = isPhone ? page.getByTestId("screen-control-banner-menu") : banner.getByTestId("screen-control-next");
        await page.getByTestId("screen-control-pill-open").click();
        await showControls(page);
        await expect(status).toContainText("Plan approved");
        const click = session.act("agent", { type: "click", x: 5, y: 5 }).then(() => "clicked", (error) => error.message);
        await expect(banner.getByTestId("screen-control-next")).toHaveText(isPhone ? "click" : "Next: click", { timeout: 1500 });
        await banner.getByTestId("screen-control-stop-action").click();
        expect(await click).toContain("The founder stopped this action");
        expect(driver.clicks).toBe(0);
        await showControls(page);
        await expect(status).toContainText("No approved plan");

        // One left to run: the look of the banner while it waits.
        session.answerConfirm(session.requestConfirm("plan", "1. Click Save").id, true);
        const next = session.act("agent", { type: "click", x: 5, y: 5 }).then(() => "clicked", (error) => error.message);
        await expect(banner.getByTestId("screen-control-stop-action")).toBeVisible({ timeout: 1500 });
        expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
        await page.screenshot({ path: shotPath(`screen-banner-next-${viewport.name}-${theme}.png`) });
        expect(await next).toBe("clicked");
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await close();
      }
    });

    test(`screen control ${viewport.name} ${theme}: full autonomy is chosen knowingly, shows everywhere, and says at the end what it did`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context, { enabled: true, open: true, mode: "autonomous" });
      const settled = () => page.evaluate(() => Promise.all(document.getAnimations().filter((item) => Number.isFinite(item.effect.getComputedTiming().endTime)).map((item) => item.finished.catch(() => {}))));
      const isWhole = (locator) => locator.evaluate((node) => node.scrollHeight <= node.clientHeight + 1);
      const shoot = async (state) => { await settled(); await page.screenshot({ path: shotPath(`screen-unattended-${state}-${viewport.name}-${theme}.png`) }); };
      const dialog = page.getByRole("alertdialog", { name: "Give Atlas checkout full autonomy (unsafe)?" });
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const live = page.getByTestId("screen-control-live");
      await expect(live.locator("img")).toBeVisible();

      // Choosing it changes nothing before the confirmation, which says what is no longer asked.
      await live.getByTestId("screen-control-mode").selectOption("unattended");
      for (const text of ["Delete files", "Publish and send in your name", "Sign in to your existing accounts", "Change system settings", "can hide instructions", "Accept terms, agreements and permission windows", "Captchas, codes and passwords that are not in the vault stay yours"]) await expect(dialog).toContainText(text);
      await expect(dialog.getByRole("radio", { name: "1 hour" })).toBeChecked();
      await expect(dialog.getByTestId("screen-unattended-pays")).toHaveAttribute("aria-checked", "false");
      expect(await auditUi(page, { scope: ".nyds-unattended" })).toEqual([]);
      await shoot("dialog");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      expect(server.choices).toEqual([]);
      await expect(live.getByTestId("screen-control-mode")).toHaveValue("autonomous");

      // Refused: the window stays, with the reason.
      server.refusal = "Only a person signed in to Noyau turns on full autonomy.";
      await live.getByTestId("screen-control-mode").selectOption("unattended");
      await dialog.getByTestId("screen-unattended-confirm").click();
      await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 0.99 });
      await shoot("dialog-refused");
      expect(await auditUi(page, { scope: ".nyds-unattended" })).toEqual([]);
      server.refusal = null;
      await dialog.getByRole("radio", { name: "Until I turn it off" }).click();
      await dialog.getByTestId("screen-unattended-pays").click();
      await expect(dialog).toContainText("On: the agent can spend money without your approval.");
      await settled();
      expect(await auditUi(page, { scope: ".nyds-unattended" })).toEqual([]);
      await shoot("dialog-pays");
      await dialog.getByTestId("screen-unattended-confirm").click();
      await expect(dialog).toHaveCount(0);
      expect(server.choices.at(-1)).toEqual({ confirmed: true, duration: "until-off", pays: true });
      await expect(live.getByTestId("screen-control-next")).toHaveText("Full autonomy until turned off, payments included.");
      await expect(live.getByTestId("screen-control-mode")).toHaveValue("unattended");
      expect(await isWhole(live.getByTestId("screen-control-next"))).toBe(true);
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await shoot("live");

      // The banner of every other view, folded and open; another mode ends it.
      await page.goto(`/e2e/screen-control.html?theme=${theme}&pane=0`);
      await expect(page.getByTestId("screen-control-pill")).toContainText("Full autonomy");
      expect(await auditUi(page, { scope: ".nyds-pill" })).toEqual([]);
      await shoot("pill");
      await page.getByTestId("screen-control-pill-open").click();
      const banner = page.getByTestId("screen-control-banner");
      await expect(banner).toHaveClass(/is-unattended/);
      await showControls(page);
      await expect(viewport.name === "phone" ? page.getByTestId("screen-control-banner-menu") : banner).toContainText("Full autonomy until turned off");
      expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
      await shoot("banner");
      // The window outlives the banner it was opened from.
      await page.getByTestId("screen-control-mode").selectOption("supervised");
      await expect(banner).not.toHaveClass(/is-unattended/);
      expect(server.modes).toEqual(["supervised"]);
      await showControls(page);
      await page.getByTestId("screen-control-mode").selectOption("unattended");
      await expect(dialog).toBeVisible();
      server.open = false;
      await expect(banner).toHaveCount(0, { timeout: 10_000 });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel" }).click();

      // With no screen open, the agent's settings say it and turn it off.
      Object.assign(server, { mode: "unattended", unattended: { untilMs: null, pays: false } });
      await page.getByRole("button", { name: "Agent settings" }).click();
      const option = page.getByTestId("screen-control-option-mode");
      await expect(option).toContainText("Full autonomy until turned off. Only payments ask.");
      await option.scrollIntoViewIfNeeded();
      const [box, words] = await Promise.all([option.boundingBox(), option.locator("small").boundingBox()]);
      expect(words.width).toBeGreaterThan(box.width * 0.8);
      expect(await auditUi(page, { scope: ".edit-agent-modal" })).toEqual([]);
      await shoot("option");
      await option.getByTestId("screen-control-option-mode-select").selectOption("autonomous");
      await expect(option).not.toContainText("Full autonomy until");
      expect(server.modes.at(-1)).toBe("autonomous");

      // What it did, once the screen is closed.
      server.unasked = [{ sessionId: "atlas-agent", count: 3, kinds: { delete: 2, "sign-in": 1 } }];
      server.steps.push({ atMs: Date.UTC(2026, 11, 13, 9, 1), actor: "agent", action: "unasked", kind: "delete", note: "Delete the old invoices" });
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const card = page.getByTestId("screen-unasked-card");
      await expect(card).toContainText("3 actions done without asking");
      await expect(card).toContainText("Deletions: 2 · Sign-ins: 1");
      await page.getByTestId("screen-control-history").getByRole("button").click();
      await expect(page.getByTestId("screen-control-history")).toContainText("deletion done without asking: Delete the old invoices");
      expect(await auditUi(page, { scope: ".nyds" })).toEqual([]);
      await shoot("summary");
      await card.getByTestId("screen-unasked-close").click();
      await expect(card).toHaveCount(0);
      expect(server.unasked).toEqual([]);
    });

    test(`screen control ${viewport.name} ${theme}: a locked screen replaces the last picture`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context, { enabled: true, open: true });
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const live = page.getByTestId("screen-control-live");
      await expect(live.locator("img")).toBeVisible();
      server.isScreenLocked = true;
      await expect(live).toContainText("The screen is locked", { timeout: 15_000 });
      await expect(live.locator("img")).toHaveCount(0);
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-locked-${viewport.name}-${theme}.png`) });
      server.isScreenLocked = false;
      await expect(live.locator("img")).toBeVisible({ timeout: 15_000 });
    });

    test(`screen control ${viewport.name} ${theme}: Stop ends it, from the banner and from the live view`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context, { enabled: true, open: true });
      await page.goto(`/e2e/screen-control.html?theme=${theme}&pane=0`);
      const banner = page.getByTestId("screen-control-pill");
      await banner.getByRole("button", { name: "Stop" }).click();
      await expect(banner).toHaveCount(0);
      expect([server.stops, server.enabled]).toEqual([1, true]);
      server.open = true;
      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const live = page.getByTestId("screen-control-live");
      await live.getByTestId("screen-control-stop").click();
      await expect(live).toHaveCount(0);
      expect(server.stops).toBe(2);
    });

    test(`screen control ${viewport.name} ${theme}: a project allows its agents, off by default`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context);
      await page.goto(`/e2e/screen-control.html?theme=${theme}&pane=0`);
      await page.getByRole("button", { name: "Project settings" }).click();
      const option = page.getByTestId("screen-control-option");
      const toggle = option.getByRole("switch");
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(toggle).toBeChecked();
      expect(server.projectEnabled).toBe(true);
      await option.scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: ".project-modal" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-project-${viewport.name}-${theme}.png`) });
      const browser = page.getByTestId("project-browser");
      await browser.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await expect(browser).toContainText("signed in as a.much.longer.personal.account.name");
      expect(await auditUi(page, { scope: ".project-modal" })).toEqual([]);
      await page.screenshot({ path: shotPath(`project-browser-modal-${viewport.name}-${theme}.png`) });
    });

    test(`screen control ${viewport.name} ${theme}: the agent asks, the user answers`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context, { enabled: true, open: true, controller: "user", ask: { id: "ask-1", reason: "Type the code you received by SMS" } });
      await page.goto(`/e2e/screen-control.html?theme=${theme}&ask=1&pane=0`);
      const banner = page.getByTestId("screen-control-banner");
      await expect(banner).toContainText("Atlas checkout needs you on the screen");
      await expect(banner.getByTestId("screen-control-banner-control")).toHaveCount(0);
      const opened = page.evaluate(() => new Promise((resolve) => { window.addEventListener("noyau:open-timeline", (event) => resolve(event.detail.pane), { once: true }); }));
      const card = page.getByTestId("browser-ask-card");
      await expect(card).toContainText("Your turn on the screen");
      await expect(card.getByRole("button")).toHaveCount(1);
      await card.getByRole("button", { name: "Show the screen" }).click();
      expect(await opened).toBe("screen");
      expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-ask-card-${viewport.name}-${theme}.png`) });
      await banner.getByTestId("screen-control-banner-open").click();
      await expect(page.getByTestId("opened")).toHaveAttribute("data-session", "atlas-agent");

      await page.goto(`/e2e/screen-control.html?theme=${theme}`);
      const live = page.getByTestId("screen-control-live");
      await expect(live.getByTestId("mission-browser-ask")).toContainText("Type the code you received by SMS");
      await expect(live.locator("img")).toBeVisible();
      expect(await auditUi(page, { scope: "[data-testid=screen-control-live]" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-ask-${viewport.name}-${theme}.png`) });
      await live.getByTestId("mission-browser-done").click();
      await expect.poll(() => server.controls.length).toBe(1);
      expect(server.controls[0].controller).toBe("agent");
    });
  }
}

test("screen control: unavailable systems say so and the switch stays off", async ({ page, context }) => {
  await mockServer(page, context, { available: false, message: "Screen control is not available yet on macOS." });
  await page.goto("/e2e/screen-control.html");
  await page.getByRole("button", { name: "Agent settings" }).click();
  const option = page.getByTestId("screen-control-option");
  await expect(option).toContainText("not available yet on macOS");
  await expect(option.getByRole("checkbox")).toBeDisabled();
});
