// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { openBusyThread } from "./helpers/busy-thread.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];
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
    if (pathname === `${BASE}/action` && server.isMacDialog) return json({ error: "refused", code: "consent" }, 409);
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

for (const viewport of VIEWPORTS.slice(0, 1)) {
  for (const theme of ["noyau"]) {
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
      // A window of macOS that cannot be clicked says so where the tap landed.
      server.isMacDialog = true;
      await screen.click(middle);
      await expect(live.locator(".mission-browser-tapnote")).toContainText("answer it on the computer itself");
      await page.screenshot({ path: shotPath(`screen-mac-dialog-${viewport.name}-${theme}.png`) });
      server.isMacDialog = false;
      await live.getByTestId("screen-control-takeover").click();
      await expect(live).not.toHaveClass(/is-fullscreen/);

      await page.getByTestId("screen-control-history").getByRole("button").click();
      await expect(page.getByTestId("screen-control-history")).toContainText("took the screen back");
      expect(await auditUi(page, { scope: ".nyds" })).toEqual([]);

      server.open = false;
      await expect(banner).toHaveCount(0, { timeout: 10_000 });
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

test("on a phone, pins, screen control, a manager and a mission leave one bar, and Stop is two taps away", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, serviceWorkers: "block", locale: "en-US", viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const server = await openBusyThread(page, { screen: { pendingStop: { label: "click at 640, 320" } } });
  const sign = page.locator(".terminal-toolbar").getByTestId("screen-control-sign");
  await expect(sign).toBeVisible();
  await expect(page.getByTestId("thread-head-line")).toContainText("Next review in 23 hours");
  await expect(page.getByTestId("steps-line")).toContainText("3/5");
  const bandsPx = await page.evaluate(() => document.querySelector(".agent-chat-feed").getBoundingClientRect().top - document.querySelector(".terminal-toolbar").getBoundingClientRect().bottom);
  expect(bandsPx).toBeLessThanOrEqual(1);
  expect(await auditUi(page, { scope: ".terminal-toolbar", touchMin: 44 })).toEqual([]);
  await sign.tap();
  const stopAction = page.getByTestId("screen-control-stop-action");
  await expect(page.getByTestId("screen-control-plan").getByRole("listitem")).toHaveCount(3);
  expect((await stopAction.boundingBox()).height).toBeGreaterThanOrEqual(56);
  expect(await stopAction.evaluate((button) => button.parentElement.firstElementChild === button)).toBe(true);
  expect(await auditUi(page, { scope: "[role=dialog]", touchMin: 44 })).toEqual([]);
  await page.screenshot({ path: shotPath("phone-stop-action.png"), animations: "disabled" });
  await stopAction.tap();
  await expect(stopAction).toHaveCount(0);
  expect(server.stoppedActions).toBe(1);
  await page.getByRole("dialog").getByRole("button", { name: "Stop", exact: true }).tap();
  await expect(sign).toHaveCount(0);
  expect(server.stops).toBe(1);
  await context.close();
});
