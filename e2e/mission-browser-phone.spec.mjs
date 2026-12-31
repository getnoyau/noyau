// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const BASE = "/api/sessions/atlas-agent/browser";
const VAULT = "/api/projects/shop/vault";
const REASON = "Solve the captcha on the sign-up page, then hand back.";
const SIGNUP_HTML = `<body style="margin:0;font:16px system-ui;background:#fafafa"><header style="padding:24px 40px;background:#1d2a20;color:#fff;font-size:28px">Atlas social</header>
<main style="padding:40px;display:grid;gap:16px;max-width:420px"><h1>Create your account</h1><input placeholder="E-mail" style="font-size:18px;padding:10px"><input type="password" placeholder="Password" style="font-size:18px;padding:10px">
<div style="height:80px;border:2px dashed #999;display:grid;place-items:center">I'm not a robot</div><button style="font-size:20px;padding:12px;background:#2b6;color:#fff;border:0;border-radius:8px">Sign up</button></main></body>`;

// A fake server: one frame rendered by Chromium, an agent that asked the user to act, a locked project vault.
// silentStream: the live stream sends no frame (a still page, a slow relay); closeOnStream: the browser closes under the ask.
async function mockServer(page, browserContext, { recordings = [], silentStream = false, closeOnStream = false, canGoBack = false, botCheck = null, lent = null, chrome = false, pairing = false, reason = REASON, chromeSilent = false, vaultSaved = null, open = true } = {}) {
  const shot = await browserContext.newPage();
  await shot.setViewportSize({ width: 1280, height: 800 });
  await shot.setContent(SIGNUP_HTML);
  const frame = (await shot.screenshot({ type: "jpeg", quality: 70 })).toString("base64");
  await shot.close();
  const server = { open, focuses: 0, frameRequests: 0, controller: "user", ask: { id: "ask-mx1-0a0b0c", reason, atMs: Date.UTC(2026, 11, 8, 9) }, vaultDraft: null, vaultUnlocked: false, actions: [], controls: [], saved: [], streamQueries: [], handover: false, handovers: [], handoverStreams: 0, handoverActions: [], handoverControls: [], pairing, pairingAnswers: [] };
  const state = () => ({ url: "https://social.example/signup", controller: server.controller, viewport: "desktop", widthPx: 1280, heightPx: 800, recording: null, steps: [{ atMs: 2, actor: "agent", action: "ask", note: REASON }], annotationCount: 0, canGoBack, botCheck, ask: server.ask, vaultDraft: server.vaultDraft, vaultSaved, ...(lent ? { lent: true, startedAtMs: 1, remote: lent.remote, site: "https://social.example" } : {}) });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    const body = request.postDataJSON?.() || {};
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/extension/pair-requests") return json({ requests: server.pairing ? [{ id: "r1", name: "Chrome", ...(server.pairing === "member" ? {} : { code: "5JG-Q5K" }), createdAt: 1, expiresAt: Date.now() + 3_600_000 }] : [] });
    if (pathname.startsWith("/api/extension/pair-requests/")) { server.pairingAnswers.push({ method: request.method(), pathname }); server.pairing = false; return json({ approved: true }); }
    if (pathname === BASE && request.method() === "GET") return json({ open: server.open, state: server.open ? state() : null, recordings, chrome: { online: chrome, handover: server.handover } });
    // The page continued in the user's own Chrome: the same live view, through the extension.
    const handoverState = () => ({ lent: true, handover: true, url: "https://social.example/signup", title: "Sign up", site: "https://social.example", controller: "user", remote: "on", widthPx: 1280, heightPx: 800, ask: server.ask, askWithdrawn: Boolean(server.askWithdrawn), botCheck: null, canGoBack: true, steps: [{ atMs: 3, actor: "user", action: "scroll" }] });
    if (pathname === `${BASE}/handover` && request.method() === "POST") { server.handovers.push(body); server.handover = true; return json({ open: true, state: handoverState() }); }
    if (pathname === `${BASE}/handover` && request.method() === "GET") return json({ open: server.handover, state: server.handover ? handoverState() : null, recordings: [] });
    if (pathname === `${BASE}/handover/frame`) return chromeSilent ? json({ error: "The page has no image yet." }, 404) : json({ data: frame, widthPx: 1280, heightPx: 800, atMs: 1 });
    if (pathname === `${BASE}/handover/stream` && chromeSilent) return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(handoverState())}\n\n` });
    if (pathname === `${BASE}/handover` && request.method() === "DELETE") { server.handover = false; server.handoverCancelled = true; return json({ closed: true }); }
    if (pathname === `${BASE}/handover/stream`) { server.handoverStreams += 1; return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(handoverState())}\n\nevent: frame\ndata: ${JSON.stringify({ data: frame, widthPx: 1280, heightPx: 800 })}\n\n` }); }
    if (pathname === `${BASE}/handover/action`) { server.handoverActions.push(body); return json({ step: { actor: "user", action: body.type }, state: handoverState() }); }
    if (pathname === `${BASE}/handover/control`) {
      server.handoverControls.push(body);
      server.handover = false;
      server.ask = null;
      return json({ ...handoverState(), ended: true });
    }
    if (pathname === `${BASE}/focus`) { server.focuses += 1; return json({ focused: true }); }
    if (pathname === `${BASE}/frame` && silentStream && lent) { server.frameRequests += 1; return json({ error: "The page has no image yet." }, 404); }
    if (pathname === `${BASE}/frame`) { server.frameRequests += 1; return json({ data: frame, widthPx: 1280, heightPx: 800, atMs: 1 }); }
    if (pathname === `${BASE}/open`) { server.opened = true; return json(state()); }
    if (pathname === `${BASE}/stream`) {
      server.streamQueries.push(url.search);
      if (closeOnStream) {
        server.open = false;
        server.ask = null;
        return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\nevent: closed\ndata: ${JSON.stringify({ hadAsk: true })}\n\n` });
      }
      if (silentStream) return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\n` });
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\nevent: frame\ndata: ${JSON.stringify({ data: frame, widthPx: 1280, heightPx: 800 })}\n\n` });
    }
    if (pathname === `${BASE}/control`) {
      server.controls.push(body);
      server.controller = body.controller;
      if (body.controller === "agent") server.ask = null;
      return json(state());
    }
    if (pathname === `${BASE}/action`) { server.actions.push(body); return json({ step: { actor: "user", action: body.type }, state: state() }); }
    if (pathname === `${BASE}/fill-secret`) {
      server.vaultDraft = { id: "draft-1", name: body.name, username: body.username || "", email: body.email || "", url: "https://social.example/signup", notes: "", hasPassword: true, atMs: 1 };
      return json({ name: body.name, filled: true });
    }
    if (pathname === `${BASE}/vault-draft/password`) return json({ value: "Gen3rated!Pass#2026x" });
    if (pathname === `${BASE}/vault`) {
      server.saved.push({ body, token: request.headers()["x-noyau-vault"] });
      server.vaultDraft = null;
      return json({ entry: body.name, secrets: ["password", "email"] });
    }
    if (pathname === `${VAULT}/status`) return json({ initialized: true, unlocked: server.vaultUnlocked, idleMs: 900000 });
    if (pathname === `${VAULT}/unlock`) { server.vaultUnlocked = true; return json({ token: "ui-token", idleMs: 900000 }); }
    return json({});
  });
  return server;
}

// A real paste event with this text in its clipboard data, on a focused field or the page stage.
const pasteInto = (locator, text) => locator.evaluate((node, value) => {
  node.focus();
  const data = new DataTransfer();
  data.setData("text/plain", value);
  node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

// Touch drag through the DevTools protocol: real touch events, so pointer events carry pointerType "touch".
async function swipe(page, from, to, steps = 8) {
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let index = 1; index <= steps; index += 1) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + (to.x - from.x) * index / steps, y: from.y + (to.y - from.y) * index / steps }] });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}

test.describe("generated password saved at once", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the browser says the generated password is in the vault, or waits for an unlock, without a save sheet", async ({ page, context }) => {
    await mockServer(page, context, { vaultSaved: { name: "X_NOYAU", pending: true, atMs: 1 } });
    await page.goto(`/e2e/mission-browser.html?theme=noyau&ask=${encodeURIComponent(REASON)}`);
    const note = page.getByTestId("mission-browser-vault-saved");
    await expect(note).toHaveText("The generated password for X_NOYAU is saved, waiting for the vault to be unlocked.");
    await expect(note).toHaveClass(/is-warning/);
    await expect(page.getByTestId("mission-browser-vault-sheet")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);

    await mockServer(page, context, { vaultSaved: { name: "X_NOYAU", pending: false, atMs: 1 } });
    await page.reload();
    await expect(page.getByTestId("mission-browser-vault-saved")).toHaveText("The generated password for X_NOYAU is saved in the vault.");
    await expect(page.getByTestId("mission-browser-vault-saved")).not.toHaveClass(/is-warning/);
  });
});

for (const theme of ["noyau", "light"]) {
  test.describe(`phone ${theme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

    test(`mission browser phone ${theme}: an ask shows the agent's page even when the live stream sends no frame, and back stays off on the first page`, async ({ page, context }) => {
      const server = await mockServer(page, context, { silentStream: true });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);
      const live = page.getByTestId("mission-browser-live");
      await expect(live).toHaveClass(/is-fullscreen/);
      const screen = page.getByTestId("mission-browser-screen");
      await expect(screen.locator("img")).toBeVisible({ timeout: 8000 });
      await expect(page.getByText("Loading the page…")).toBeHidden();
      expect(server.frameRequests).toBeGreaterThan(0);
      // Taking over from the ask lands on the agent's page: back cannot leave it for the blank start page.
      await expect(page.getByTestId("mission-browser-back")).toBeDisabled();
      await expect(page.getByTestId("mission-browser-reload")).toBeEnabled();
      expect(server.opened).toBeUndefined();
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-still-frame-${theme}.png`) });
    });

    test(`mission browser phone ${theme}: a bot-check page says the site blocks automated browsers and offers the user's own browser`, async ({ page, context }) => {
      const reason = "Tick the Cloudflare box on npm, then hand back.";
      const login = "https://www.npmjs.com/login";
      // The conversation card, as the phone shows it before the pane opens.
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&pane=0&ask=${encodeURIComponent(reason)}&botcheck=${encodeURIComponent(login)}`);
      const card = page.getByTestId("browser-ask-card");
      await expect(card.getByTestId("bot-check-notice")).toContainText("blocks automated browsers");
      const open = card.getByTestId("bot-check-open");
      await expect(open).toHaveAttribute("href", login);
      await expect(open).toHaveAttribute("target", "_blank");
      await expect(card.getByRole("button", { name: "Open the browser" })).toBeVisible();
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-botcheck-card-${theme}.png`) });

      // The pane: the notice under the ask, hand back still there.
      await mockServer(page, context, { botCheck: "cloudflare" });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(reason)}`);
      const live = page.getByTestId("mission-browser-live");
      await expect(live).toHaveClass(/is-fullscreen/);
      await expect(live.getByTestId("bot-check-notice")).toContainText("Do this step in your own browser");
      await expect(live.getByTestId("bot-check-open")).toHaveAttribute("href", "https://social.example/signup");
      await expect(page.getByTestId("mission-browser-done")).toBeVisible();
      await expect(page.getByTestId("mission-browser-takeover")).toContainText("Hand back");
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-botcheck-pane-${theme}.png`) });
    });

    test(`mission browser phone ${theme}: a browser closed under the ask says so instead of opening a blank one`, async ({ page, context }) => {
      const server = await mockServer(page, context, { closeOnStream: true });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);
      await expect(page.getByTestId("mission-browser-closed-ask")).toContainText("browser was closed");
      await expect(page.getByTestId("mission-browser-live")).toHaveCount(0);
      expect(server.opened).toBeUndefined();
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-closed-ask-${theme}.png`) });
    });

    test(`mission browser phone ${theme}: an ask opens full screen, tap, swipe, zoom, keyboard, vault, hand back`, async ({ page, context, browserName }) => {
      test.skip(browserName !== "chromium", CDP_ONLY);
      const server = await mockServer(page, context);
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);

      // The ask opens straight into full-screen driving on a phone.
      const live = page.getByTestId("mission-browser-live");
      await expect(live).toHaveClass(/is-fullscreen/);
      await expect(page.getByTestId("mission-browser-ask")).toContainText(REASON);
      // The drive bar: keyboard first, full screen next to it, then zoom.
      const tools = await page.locator(".mission-browser-drivebar > *").evaluateAll((nodes) => nodes.map((node) => node.dataset.testid || node.getAttribute("aria-label") || node.className));
      expect(tools.slice(0, 3)).toEqual(["mission-browser-keyboard", "mission-browser-fullscreen", "Zoom out"]);
      const screen = page.getByTestId("mission-browser-screen");
      await expect(screen.locator("img")).toBeVisible();
      expect(server.streamQueries[0]).toBe("?maxWidth=1688");
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-ask-${theme}.png`) });

      // Tap = click at the same spot of the page, whatever the scale.
      let box = await screen.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(() => server.actions.length).toBe(1);
      // Touch points are whole CSS pixels: at this scale one pixel is about three page pixels.
      expect(server.actions[0].type).toBe("click");
      expect(Math.abs(server.actions[0].x - 640)).toBeLessThanOrEqual(3);
      expect(Math.abs(server.actions[0].y - 400)).toBeLessThanOrEqual(3);

      // Zoom in: the center of the page stays under the center of the stage, and a tap there still lands on it.
      await page.getByRole("button", { name: "Zoom in" }).click();
      await expect(page.locator(".mission-browser-stage")).toHaveAttribute("data-zoom", "1.50");
      await expect(page.getByRole("button", { name: "Fit the page" })).toHaveText("150%");
      const stage = await page.locator(".mission-browser-stage").boundingBox();
      await page.touchscreen.tap(stage.x + stage.width / 2, box.y + box.height / 2);
      await expect.poll(() => server.actions.length).toBe(2);
      expect(Math.abs(server.actions[1].x - 640)).toBeLessThanOrEqual(3);
      expect(Math.abs(server.actions[1].y - 400)).toBeLessThanOrEqual(3);
      await page.screenshot({ path: shotPath(`mission-browser-phone-zoomed-${theme}.png`) });

      // Swipe up past the zoomed edge: the page scrolls down, no click is sent.
      await page.getByRole("button", { name: "Fit the page" }).click();
      box = await screen.boundingBox();
      await swipe(page, { x: box.x + box.width / 2, y: box.y + box.height - 10 }, { x: box.x + box.width / 2, y: box.y + 10 });
      await expect.poll(() => server.actions.filter((action) => action.type === "scroll").length).toBeGreaterThan(0);
      expect(server.actions.filter((action) => action.type === "scroll").reduce((sum, action) => sum + action.deltaY, 0)).toBeGreaterThan(300);
      expect(server.actions.filter((action) => action.type === "click")).toHaveLength(2);

      // The keyboard: typing mirrors into the page, deletions are Backspace, keys and paste are one tap away.
      await page.getByTestId("mission-browser-keyboard").click();
      const typing = page.getByRole("textbox", { name: "Type into the page" });
      await expect(typing).toBeFocused();
      await typing.pressSequentially("hi@example.com");
      await expect.poll(() => server.actions.filter((action) => action.type === "type").map((action) => action.text).join("")).toBe("hi@example.com");
      await typing.press("Backspace");
      await expect.poll(() => server.actions.at(-1)).toEqual({ type: "press", key: "Backspace" });
      await page.getByRole("button", { name: "Tab", exact: true }).click();
      await expect.poll(() => server.actions.at(-1)).toEqual({ type: "press", key: "Tab" });
      await expect(typing).toHaveValue("");
      await expect(typing).toBeFocused();
      await pasteInto(typing, "Pasted code 4821");
      await expect.poll(() => server.actions.at(-1)).toEqual({ type: "type", text: "Pasted code 4821", paste: true });
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-keyboard-${theme}.png`) });
      await page.getByRole("button", { name: "Close the keyboard" }).click();

      // Save to vault: unlock, generate and fill server-side, reveal on demand, save; the agent only gets the name.
      await page.getByTestId("mission-browser-vault").click();
      await page.getByPlaceholder("Master password").fill("correct horse battery");
      await page.getByRole("button", { name: "Unlock" }).click();
      const sheet = page.getByTestId("mission-browser-vault-sheet");
      await expect(sheet.getByLabel("Entry name")).toHaveValue("SOCIAL");
      await sheet.getByLabel("Entry name").fill("SOCIAL_GETNOYAU");
      await sheet.getByLabel("E-mail").fill("hi@example.com");
      await sheet.getByRole("button", { name: "Generate" }).click();
      await expect(sheet.getByTestId("mission-browser-vault-generated")).toHaveValue("••••••••••••••••", { timeout: 6000 });
      await sheet.getByRole("button", { name: "Show the password" }).click();
      await expect(sheet.getByTestId("mission-browser-vault-generated")).toHaveValue("Gen3rated!Pass#2026x");
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-phone-vault-${theme}.png`) });
      await sheet.getByRole("button", { name: "Save to vault" }).click();
      await expect.poll(() => server.saved.length).toBe(1);
      expect(server.saved[0].token).toBe("ui-token");
      expect(server.saved[0].body).toMatchObject({ name: "SOCIAL_GETNOYAU", email: "hi@example.com", password: "", useGenerated: true });
      await expect(sheet).toBeHidden();

      // Done, hand back: the note goes with it and the phone leaves full screen.
      await page.getByRole("textbox", { name: "Note for the agent (optional)" }).fill("Captcha solved");
      await page.getByTestId("mission-browser-done").click();
      await expect.poll(() => server.controls.at(-1)).toEqual({ controller: "agent", note: "Captcha solved" });
      await expect(live).not.toHaveClass(/is-fullscreen/);
      await expect(page.getByTestId("mission-browser-ask")).toBeHidden();
    });
  });

  test(`mission browser desktop ${theme}: a bot-check page shows the notice on the card and in the pane`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockServer(page, context, { botCheck: "cloudflare" });
    await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}&botcheck=${encodeURIComponent("https://social.example/signup")}`);
    await expect(page.getByTestId("browser-ask-card").getByTestId("bot-check-open")).toHaveAttribute("href", "https://social.example/signup");
    await expect(page.getByTestId("mission-browser-live").getByTestId("bot-check-notice")).toBeVisible();
    expect(await auditUi(page, { scope: ".mission-browser-bench" })).toEqual([]);
    await page.screenshot({ path: shotPath(`mission-browser-desktop-botcheck-${theme}.png`) });
  });

  test(`mission browser desktop ${theme}: ask banner, conversation card, zoom, keyboard and full screen`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const server = await mockServer(page, context);
    await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);
    await expect(page.getByTestId("browser-ask-card")).toContainText(REASON);
    const live = page.getByTestId("mission-browser-live");
    await expect(live).not.toHaveClass(/is-fullscreen/);
    await expect(page.getByTestId("mission-browser-ask")).toBeVisible();
    const screen = page.getByTestId("mission-browser-screen");
    await expect(screen.locator("img")).toBeVisible();
    expect(await auditUi(page, { scope: ".mission-browser-bench" })).toEqual([]);
    await page.screenshot({ path: shotPath(`mission-browser-desktop-ask-${theme}.png`) });

    await page.getByRole("button", { name: "Zoom in" }).click();
    const stage = await page.locator(".mission-browser-stage").boundingBox();
    const box = await screen.boundingBox();
    await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await expect.poll(() => server.actions.length).toBe(1);
    expect(server.actions[0].type).toBe("click");
    expect(box.width).toBeGreaterThan(stage.width);

    // Ctrl+V on the page pastes this computer's clipboard there, not the remote one's.
    await pasteInto(page.locator(".mission-browser-stage"), "pasted on desktop");
    await expect.poll(() => server.actions.at(-1)).toEqual({ type: "type", text: "pasted on desktop", paste: true });

    // A real Ctrl+V lets go of Control, then pastes the clipboard once as text; a held Control is let go on blur.
    await allowClipboard(context);
    await page.evaluate(() => navigator.clipboard.writeText("from the clipboard"));
    await page.locator(".mission-browser-stage").focus();
    const before = server.actions.length;
    await page.keyboard.press("Control+v");
    await expect.poll(() => server.actions.at(-1)).toEqual({ type: "type", text: "from the clipboard", paste: true });
    await page.keyboard.down("Control");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect.poll(() => server.actions.at(-1)).toEqual({ type: "release" });
    await page.keyboard.up("Control");
    expect(server.actions.slice(before).map((action) => action.type)).toEqual(["release", "type", "release"]);

    await page.getByTestId("mission-browser-fullscreen").click();
    await expect(live).toHaveClass(/is-fullscreen/);
    await page.getByTestId("mission-browser-keyboard").click();
    await page.getByRole("textbox", { name: "Type into the page" }).pressSequentially("boots");
    await page.getByRole("textbox", { name: "Type into the page" }).press("Enter");
    await expect.poll(() => server.actions.at(-1)).toEqual({ type: "press", key: "Enter" });
    expect(server.actions.filter((action) => action.type === "type" && !action.paste).map((action) => action.text).join("")).toBe("boots");
    expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
    await page.screenshot({ path: shotPath(`mission-browser-desktop-fullscreen-${theme}.png`) });
    await page.getByRole("button", { name: "Close the keyboard" }).click();
    await page.getByTestId("mission-browser-fullscreen").click();
    await expect(live).not.toHaveClass(/is-fullscreen/);
  });
}

// A tab of the user's own Chrome, lent from Noyau for Chrome and shared through its debugger: driven like the agent's
// browser, without what only the server's browser has (viewport, recording, annotations, vault).
for (const theme of ["noyau", "light"]) {
  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`lent Chrome tab ${label} ${theme}: an ask hands the user's own tab over, they tap and type into it, then hand back`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { lent: { remote: "on" } });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);
      const live = page.getByTestId("mission-browser-live");
      if (label === "phone") await expect(live).toHaveClass(/is-fullscreen/);
      else await page.getByTestId("mission-browser-fullscreen").click();
      await expect(page.getByTestId("mission-browser-screen").locator("img")).toBeVisible({ timeout: 8000 });
      await expect(page.getByTestId("mission-browser-lent")).toContainText("Your Chrome tab");
      // Chrome's debugging bar: a tooltip at most, no paragraph over the page.
      await expect(page.getByTestId("mission-browser-lent")).toHaveAttribute("title", /debugging bar/);
      await expect(page.getByTestId("mission-browser-lent-note")).toHaveCount(0);
      for (const absent of ["mission-browser-record", "mission-browser-vault"]) await expect(page.getByTestId(absent)).toHaveCount(0);
      await expect(live.locator("select")).toHaveCount(0);
      await expect(page.getByLabel("Address")).toHaveAttribute("readonly", "");

      const box = await page.getByTestId("mission-browser-screen").locator("img").boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(() => server.actions.find((action) => action.type === "click")).toBeTruthy();
      await page.getByTestId("mission-browser-keyboard").click();
      await page.keyboard.type("me@example.com");
      await expect.poll(() => server.actions.some((action) => action.type === "type")).toBe(true);
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-lent-${label}-${theme}.png`) });

      await page.getByTestId("mission-browser-done").click();
      await expect.poll(() => server.controls.at(-1)?.controller).toBe("agent");
    });
  }

  test(`lent Chrome tab ${theme}: a cancelled debugging bar says how to share the tab again`, async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockServer(page, context, { lent: { remote: "canceled" } });
    await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);
    await expect(page.getByTestId("mission-browser-lent-note")).toContainText("Chrome stopped sharing this tab");
    expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
    await page.screenshot({ path: shotPath(`mission-browser-lent-canceled-${theme}.png`) });
  });
}

// The pane is already open in one window when the tab is lent from another: it has to notice on its own.
test("lent Chrome tab: an open pane picks up a tab lent later, with its picture", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const server = await mockServer(page, context, { open: false, lent: { remote: "on" } });
  server.ask = null;
  await page.goto("/e2e/mission-browser.html?theme=noyau");
  await expect(page.getByTestId("mission-browser-live")).toHaveCount(0);
  server.open = true;
  await expect(page.getByTestId("mission-browser-screen").locator("img")).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId("mission-browser-lent")).toContainText("Your Chrome tab");
});

// No picture to show: the panel says so, with one way out, never an endless wait.
for (const theme of ["noyau", "light"]) {
  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    for (const [status, remote, text] of [["hidden", "hidden", "Chrome isn't drawing this tab"], ["silent", "starting", "No picture from your Chrome yet"]]) {
      test(`lent Chrome tab ${label} ${theme}: ${status}, the pane says there is no picture and shows the tab in Chrome`, async ({ page, context }) => {
        await page.setViewportSize(viewport);
        const server = await mockServer(page, context, { lent: { remote }, silentStream: true });
        await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}`);
        await expect(page.getByTestId("mission-browser-lent-note")).toContainText(text, { timeout: 15_000 });
        await expect(page.getByText(/Connecting|Waiting for/)).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Show in Chrome" })).toHaveCount(1);
        await waitForAnimations(page);
        expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
        await page.screenshot({ path: shotPath(`mission-browser-lent-${status}-${label}-${theme}.png`) });
        await page.getByTestId("mission-browser-show-in-chrome").click();
        await expect.poll(() => server.focuses).toBe(1);
      });
    }
  }
}

// Noyau for Chrome listens on the user's computer: a bot check continues in their own Chrome, watched and driven here.
for (const theme of ["noyau", "light"]) {
  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`continue in my Chrome ${label} ${theme}: the bot check opens in the user's Chrome, they drive it here, then hand back`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { botCheck: "cloudflare", chrome: true });
      const bench = `/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}&botcheck=${encodeURIComponent("https://social.example/signup")}&chrome=1`;
      // On a phone the conversation shows the card alone; the pane opens full screen over it.
      await page.goto(label === "phone" ? `${bench}&pane=0` : bench);
      const card = page.getByTestId("browser-ask-card");
      const button = card.getByTestId("continue-in-chrome");
      await expect(button).toContainText("Continue in my Chrome");
      await expect(card.getByTestId("bot-check-open")).toHaveCount(0);
      expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);
      await page.screenshot({ path: shotPath(`continue-in-chrome-card-${label}-${theme}.png`) });

      if (label === "phone") {
        await page.goto(bench);
        const inPane = page.getByTestId("mission-browser-ask").getByTestId("continue-in-chrome");
        // boundingBox() neither waits nor survives a re-render: measure through a waiting locator call.
        await expect(inPane).toBeVisible();
        // Under load the button is first laid out at height 0 while the ask card animates in.
        await expect.poll(() => inPane.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        await waitForAnimations(page);
        expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
        await page.screenshot({ path: shotPath(`continue-in-chrome-pane-${label}-${theme}.png`) });
        await inPane.click();
      } else await button.click();
      await expect.poll(() => server.handovers[0]?.url).toBe("https://social.example/signup");
      const live = page.getByTestId("mission-browser-live");
      if (label === "phone") await expect(live).toHaveClass(/is-fullscreen/);
      await expect(page.getByTestId("mission-browser-lent")).toContainText("Your Chrome tab");
      await expect(page.getByTestId("mission-browser-lent-note")).toHaveCount(0);
      await expect(page.getByTestId("mission-browser-ask")).toContainText(REASON);
      // A step without its value (the user's own scroll) reads plainly, never "undefined".
      await expect(page.locator(".mission-browser-status-text")).toHaveText("You drive: the agent waits · scroll");
      await expect(page.getByTestId("mission-browser-screen").locator("img")).toBeVisible({ timeout: 8000 });
      for (const absent of ["mission-browser-record", "mission-browser-vault"]) await expect(page.getByTestId(absent)).toHaveCount(0);
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`continue-in-chrome-live-${label}-${theme}.png`) });

      const box = await page.getByTestId("mission-browser-screen").locator("img").boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(() => server.handoverActions.find((action) => action.type === "click")).toBeTruthy();
      expect(server.actions, "nothing reaches the agent's own browser").toEqual([]);

      // Paste from this device: the keyboard field's paste goes to the tab whole, at once.
      await page.getByTestId("mission-browser-keyboard").click();
      await pasteInto(page.getByRole("textbox", { name: "Type into the page" }), "ABC-123 from my phone");
      await expect.poll(() => server.handoverActions.at(-1)).toEqual({ type: "type", text: "ABC-123 from my phone", paste: true });
      await expect(page.getByRole("textbox", { name: "Type into the page" })).toHaveValue("");
      await page.getByRole("button", { name: "Close the keyboard" }).click();

      // Leaving the pane (another agent, the phone asleep) does not end the sharing: back, it resumes by itself.
      const streams = server.handoverStreams;
      await page.evaluate(() => {
        for (const state of ["hidden", "visible"]) {
          Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
          document.dispatchEvent(new Event("visibilitychange"));
        }
      });
      await expect.poll(() => server.handoverStreams).toBeGreaterThan(streams);
      await page.goto(bench);
      await expect(page.getByTestId("mission-browser-lent")).toContainText("Your Chrome tab");
      await expect(page.getByTestId("mission-browser-screen").locator("img")).toBeVisible({ timeout: 8000 });
      await expect(page.getByTestId("mission-browser-chrome-after")).toHaveCount(0);
      if (label === "phone") await expect(live).toHaveClass(/is-fullscreen/);

      await page.getByTestId("mission-browser-done").click();
      await expect.poll(() => server.handoverControls.at(-1)?.controller).toBe("agent");
      await expect(page.getByTestId("mission-browser-lent")).toHaveCount(0);
      // Not the agent's own browser looking like it waits for taps: a plain "handed back".
      await expect(page.getByTestId("mission-browser-chrome-after")).toContainText("Handed back to the agent");
      await expect(page.getByTestId("mission-browser-screen")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`continue-in-chrome-after-${label}-${theme}.png`) });
      await page.getByTestId("mission-browser-after-agent").click();
      await expect(page.getByTestId("mission-browser-live")).toBeVisible();
    });
  }
}

const LONG_REASON = "Open npm's sign-in page, tick the Cloudflare check, then sign in with the account in the vault, type the code from the e-mail npm sends, and hand back once the dashboard shows.";

// On a phone: a long ask stays one line, a pending Chrome connection is approved where the user already is, and the
// conversation is always one tap away from the full-screen browser.
for (const theme of ["noyau", "light"]) {
  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`ask card ${label} ${theme}: one line of reason, the pending Chrome connection approved inline`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { pairing: true, reason: LONG_REASON });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(LONG_REASON)}&pane=0`);
      const card = page.getByTestId("browser-ask-card");
      const reason = card.getByTestId("clamped-text");
      await expect(card.getByTestId("chrome-access-code")).toHaveText("5JG-Q5K");
      const lineHeight = await reason.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight));
      expect((await reason.boundingBox()).height).toBeLessThanOrEqual(lineHeight + 1);
      await expect(reason).toHaveAttribute("title", LONG_REASON);
      expect((await card.getByTestId("chrome-access-approve").boundingBox()).height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: shotPath(`ask-card-pairing-${label}-${theme}.png`) });
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);

      await card.getByRole("button", { name: "Show more" }).click();
      expect((await reason.boundingBox()).height).toBeGreaterThan(lineHeight * 2 + 1);
      await expect(reason).not.toHaveAttribute("title");
      // Continue first: the browser is not connected yet, so the code to check is pointed out.
      await expect(card.getByTestId("continue-in-chrome")).toHaveClass(/ny-btn--primary/);
      await card.getByTestId("continue-in-chrome").click();
      await expect(card.getByTestId("chrome-access-prompt")).toHaveClass(/is-asked/);
      expect(server.handovers).toEqual([]);
      await card.getByTestId("chrome-access-approve").click();
      await expect.poll(() => server.pairingAnswers[0]).toEqual({ method: "POST", pathname: "/api/extension/pair-requests/r1/approve" });
      await expect.poll(() => server.handovers.length, { message: "approving opens the page in that Chrome" }).toBe(1);
      await expect(card.getByTestId("chrome-access-prompt")).toHaveCount(0);
    });
  }

  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`ask card ${label} ${theme}: an account that does not see the code types it`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { pairing: "member", reason: LONG_REASON });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(LONG_REASON)}&pane=0`);
      const card = page.getByTestId("browser-ask-card");
      await expect(card.getByTestId("chrome-access-approve")).toBeDisabled();
      await card.getByTestId("chrome-access-input").fill("5jg-q5k");
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);
      await page.screenshot({ path: shotPath(`ask-card-type-code-${label}-${theme}.png`) });
      await card.getByTestId("chrome-access-approve").click();
      await expect.poll(() => server.pairingAnswers[0]).toEqual({ method: "POST", pathname: "/api/extension/pair-requests/r1/approve" });
    });
  }

  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`hand-over ${label} ${theme}: the agent stops waiting, the user is told and can still hand back`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { botCheck: "cloudflare", chrome: true });
      const bench = `/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}&botcheck=${encodeURIComponent("https://social.example/signup")}&chrome=1`;
      await page.goto(bench);
      await page.getByTestId("mission-browser-ask").getByTestId("continue-in-chrome").click();
      await expect(page.getByTestId("mission-browser-screen").locator("img")).toBeVisible({ timeout: 8000 });
      await expect(page.getByTestId("mission-browser-ask-withdrawn")).toHaveCount(0);
      server.ask = null;
      server.askWithdrawn = true;
      await page.goto(bench);
      await expect(page.getByTestId("mission-browser-ask-withdrawn")).toHaveText("The agent stopped waiting. Hand back when you are done.");
      await expect(page.getByTestId("mission-browser-ask")).toHaveCount(0);
      await expect(page.locator(".mission-browser-status-text")).toHaveText("You drive · scroll");
      expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
      await page.screenshot({ path: shotPath(`handover-ask-withdrawn-${label}-${theme}.png`) });
      await page.getByTestId("mission-browser-takeover").click();
      await expect.poll(() => server.handoverControls.length).toBe(1);
    });

    test(`ask card ${label} ${theme}: one request for several things shows them all, one per line`, async ({ page, context }) => {
      const list = "1. Type the SMS code\n2. Solve the captcha on the next page\n3. Take the photo that the site asks for";
      await page.setViewportSize(viewport);
      await mockServer(page, context, { reason: list });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(list)}&pane=0`);
      const card = page.getByTestId("browser-ask-card");
      const reason = card.getByTestId("clamped-text");
      await expect(reason).toHaveText(list, { useInnerText: true });
      const lineHeight = await reason.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight));
      expect((await reason.boundingBox()).height).toBeGreaterThan(lineHeight * 3 - 1);
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);
      await page.screenshot({ path: shotPath(`ask-card-list-${label}-${theme}.png`) });
    });

    test(`ask banner ${label} ${theme}: one line of reason, the rest on tap`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await mockServer(page, context, { reason: LONG_REASON });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}`);
      const reason = page.getByTestId("mission-browser-ask").getByTestId("clamped-text");
      await expect(reason).toBeVisible();
      const lineHeight = await reason.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight));
      expect((await reason.boundingBox()).height).toBeLessThanOrEqual(lineHeight + 1);
      await expect(reason).toHaveAttribute("title", LONG_REASON);
      await page.screenshot({ path: shotPath(`ask-banner-${label}-${theme}.png`) });
      expect(await auditUi(page, { scope: "[data-testid=mission-browser-ask]" })).toEqual([]);
      await reason.click();
      expect((await reason.boundingBox()).height).toBeGreaterThan(lineHeight * 2 + 1);
    });
  }

  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`one Chrome button ${label} ${theme}: on one row with the other action, and it only shows a running hand-over`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { botCheck: "cloudflare", chrome: true });
      const bench = `/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}&botcheck=${encodeURIComponent("https://social.example/signup")}&chrome=1`;
      await page.goto(`${bench}&pane=0`);
      const card = page.getByTestId("browser-ask-card");
      const middle = async (locator) => { const box = await locator.boundingBox(); return box.y + box.height / 2; };
      const sameRow = async (a, b) => Math.abs(await middle(a) - await middle(b)) < 2;
      await expect(card.getByTestId("continue-in-chrome")).toBeVisible();
      // Under load the card may still be entering: measure rows and contrast once it has settled.
      await waitForAnimations(page);
      expect(await sameRow(card.getByTestId("continue-in-chrome"), card.getByTestId("browser-ask-open"))).toBe(true);
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);
      await page.screenshot({ path: shotPath(`chrome-button-card-${label}-${theme}.png`) });

      // The pane banner: Continue and Done side by side.
      await page.goto(bench);
      const banner = page.getByTestId("mission-browser-ask");
      await expect(banner.getByTestId("continue-in-chrome")).toBeVisible();
      await waitForAnimations(page);
      expect(await sameRow(banner.getByTestId("continue-in-chrome"), banner.getByTestId("mission-browser-done"))).toBe(true);
      expect(await auditUi(page, { scope: "[data-testid=mission-browser-ask]" })).toEqual([]);
      await page.screenshot({ path: shotPath(`chrome-button-banner-${label}-${theme}.png`) });

      // A hand-over already running: the card keeps the one button, which only brings the pane up.
      await page.goto(`${bench}&pane=0&inchrome=1`);
      await page.evaluate(() => { window.opened = []; window.addEventListener("noyau:open-timeline", (event) => window.opened.push(event.detail.pane)); });
      // Action buttons only: the reason's "Show more" appears when the font cuts it (WebKit and Firefox at 390 px).
      await expect(card.locator("button:not(.clamped-text-toggle)")).toHaveCount(1);
      await expect(card.getByTestId("continue-in-chrome")).toHaveText("Continue in my Chrome");
      await card.getByTestId("continue-in-chrome").click();
      expect(await page.evaluate(() => window.opened)).toEqual(["browser"]);
      expect(server.handovers, "no second hand-over").toEqual([]);
      expect(await auditUi(page, { scope: ".bench-card" })).toEqual([]);
    });
  }

  test(`browser pane phone ${theme}: the pending connection in the ask banner, and a way back to the conversation`, async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockServer(page, context, { pairing: true, reason: LONG_REASON });
    await page.goto(`/e2e/mission-browser.html?theme=${theme}`);
    const live = page.getByTestId("mission-browser-live");
    await expect(live).toHaveClass(/is-fullscreen/);
    await expect(page.getByTestId("mission-browser-ask").getByTestId("chrome-access-code")).toHaveText("5JG-Q5K");
    const leave = page.getByTestId("mission-browser-leave");
    await expect(leave).toBeVisible();
    expect((await leave.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // The fullscreen pane fades its buttons in: audit their contrast once it has settled.
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".mission-browser-live" })).toEqual([]);
    await page.screenshot({ path: shotPath(`mission-browser-pairing-phone-${theme}.png`) });
    await leave.click();
    await expect(live).not.toHaveClass(/is-fullscreen/);
    await expect(page.getByTestId("timeline-closed")).toHaveAttribute("data-count", "1");
  });
}

// The page is still opening in the user's Chrome: a clear wait, nothing to tap and no hand-back by mistake.
for (const theme of ["noyau", "light"]) {
  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`continue in my Chrome ${label} ${theme}: before the first image, a wait screen and Cancel instead of Done`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      const server = await mockServer(page, context, { botCheck: "cloudflare", chrome: true, chromeSilent: true });
      await page.goto(`/e2e/mission-browser.html?theme=${theme}&ask=${encodeURIComponent(REASON)}&botcheck=${encodeURIComponent("https://social.example/signup")}&chrome=1&pane=${label === "phone" ? 0 : 1}`);
      await page.getByTestId("browser-ask-card").getByTestId("continue-in-chrome").click();
      await expect.poll(() => server.handovers.length).toBe(1);
      if (label === "phone") await page.goto(`/e2e/mission-browser.html?theme=${theme}`);
      await expect(page.getByTestId("mission-browser-chrome-wait")).toBeVisible();
      await expect(page.getByTestId("mission-browser-chrome-opening")).toContainText("Opening in your Chrome");
      await expect(page.getByTestId("mission-browser-done")).toHaveCount(0);
      await expect(page.getByTestId("mission-browser-takeover")).toBeDisabled();
      await expect(page.getByTestId("mission-browser-screen")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`continue-in-chrome-wait-${label}-${theme}.png`) });
      await page.getByTestId("mission-browser-chrome-cancel").click();
      await expect.poll(() => server.handoverCancelled).toBe(true);
      expect(server.handoverControls, "cancelling does not answer the agent").toEqual([]);
      await expect(page.getByTestId("mission-browser-chrome-wait")).toHaveCount(0);
    });
  }
}

// The real clipboard and real keys, not synthetic events: Ctrl+V on the page and in the keyboard field, typing, and Paste.
test("real Ctrl+V and typing reach the page from the stage and from the keyboard field", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await allowClipboard(context);
  const server = await mockServer(page, context);
  await page.goto(`/e2e/mission-browser.html?theme=noyau&ask=${encodeURIComponent(REASON)}`);
  const screen = page.getByTestId("mission-browser-screen");
  await expect(screen.locator("img")).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText("from clipboard 1"));
  const inner = await screen.evaluate((node) => ({ width: node.clientWidth, height: node.clientHeight }));
  await screen.click({ position: { x: inner.width / 2, y: inner.height / 2 } });
  await page.keyboard.press("Control+V");
  await expect.poll(() => server.actions.at(-1)).toEqual({ type: "type", text: "from clipboard 1", paste: true });
  await page.keyboard.type("abc");
  await expect.poll(() => server.actions.filter((action) => action.type === "type" && !action.paste).map((action) => action.text).join("")).toBe("abc");
  await page.getByTestId("mission-browser-keyboard").click();
  const typing = page.getByRole("textbox", { name: "Type into the page" });
  await page.evaluate(() => navigator.clipboard.writeText("from clipboard 2"));
  await typing.focus();
  await page.keyboard.press("Control+V");
  await expect.poll(() => server.actions.at(-1)).toEqual({ type: "type", text: "from clipboard 2", paste: true });
  await page.evaluate(() => navigator.clipboard.writeText("from clipboard 3"));
  await page.getByRole("button", { name: "Paste" }).click();
  await expect.poll(() => server.actions.at(-1)).toEqual({ type: "type", text: "from clipboard 3", paste: true });
});

// A long history stays folded under the page, and leaving is a small icon that never covers the status line.
for (const theme of ["noyau", "light"]) {
  test(`phone pane ${theme}: history folded by default, a small back icon beside the full status line`, async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const recordings = Array.from({ length: 12 }, (_, index) => ({ id: `rec-${index}`, title: `Sign in to npm, attempt ${index + 1}`, startedAtMs: 1_700_000_000_000 + index * 60_000, endedAtMs: 1_700_000_030_000 + index * 60_000, stepCount: 14 }));
    const server = await mockServer(page, context, { recordings });
    server.ask = null;
    server.controller = "agent";
    await page.goto(`/e2e/mission-browser.html?theme=${theme}`);
    const history = page.getByTestId("mission-browser-history");
    await expect(history).toHaveText("History (12)");
    await expect(history).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".mission-browser-recording-row")).toHaveCount(0);
    const leave = page.getByTestId("mission-browser-leave");
    const status = page.locator(".mission-browser-status-text");
    const [leaveBox, statusBox] = [await leave.boundingBox(), await status.boundingBox()];
    expect([leaveBox.width, leaveBox.height]).toEqual([44, 44]);
    expect(leaveBox.x + leaveBox.width, "the back icon ends before the status text").toBeLessThanOrEqual(statusBox.x);
    expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
    await page.screenshot({ path: shotPath(`phone-pane-history-folded-${theme}.png`) });
    await history.click();
    await expect(page.locator(".mission-browser-recording-row")).toHaveCount(12);
    expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
  });
}
