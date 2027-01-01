// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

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

for (const theme of ["noyau"]) {
  test.describe(`phone ${theme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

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

}
