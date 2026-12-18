// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
  { name: "wide", width: 2560, height: 1440 },
];
const BASE = "/api/sessions/atlas-agent/browser";
const SHOP_HTML = `<body style="margin:0;font:16px system-ui;background:#fafafa"><header style="padding:24px 40px;background:#1d2a20;color:#fff;font-size:28px">Atlas shop</header>
<main style="padding:40px"><h1>Trail boots</h1><p>Waterproof, 420 g.</p><button style="font-size:22px;padding:14px 28px;background:#2b6;color:#fff;border:0;border-radius:8px">Add to cart</button></main></body>`;

// A fake server: a page frame rendered once by Chromium, then the browser state the routes would return.
async function mockServer(page, browserContext) {
  const shot = await browserContext.newPage();
  await shot.setViewportSize({ width: 1280, height: 800 });
  await shot.setContent(SHOP_HTML);
  const frame = (await shot.screenshot({ type: "jpeg", quality: 70 })).toString("base64");
  await shot.close();
  const server = { open: false, controller: "agent", recording: null, annotations: [], comments: [] };
  const recording = { id: "rec-mx1-a1b2c3", title: "Checkout", startedAtMs: Date.UTC(2026, 11, 7, 10), endedAtMs: Date.UTC(2026, 11, 7, 10, 0, 42), hasVideo: false, frames: [{ name: "000000.jpg", offsetMs: 0 }], steps: [
    { atMs: 1, offsetMs: 0, actor: "agent", action: "navigate", target: "https://atlas.example/boots" },
    { atMs: 2, offsetMs: 3100, actor: "agent", action: "click", selector: "main > button", text: "Add to cart" },
    { atMs: 3, offsetMs: 9000, actor: "user", action: "annotate", selector: "main > button", note: "Button too green" },
  ] };
  const state = () => ({ url: "https://atlas.example/boots", controller: server.controller, viewport: "desktop", widthPx: 1280, heightPx: 800, recording: server.recording, steps: [{ atMs: 2, actor: "agent", action: "click", selector: "main > button", text: "Add to cart" }], annotationCount: server.annotations.length });
  const summary = { id: recording.id, title: recording.title, startedAtMs: recording.startedAtMs, endedAtMs: recording.endedAtMs, stepCount: 3, frameCount: 1, hasVideo: false };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const body = request.postDataJSON?.() || {};
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === BASE && request.method() === "GET") return json({ open: server.open, state: server.open ? state() : null, recordings: [summary] });
    if (pathname === "/api/sessions/atlas-agent/dev-servers") return json({ preview: { running: false }, servers: [{ name: "vite", port: 5173 }] });
    if (pathname === `${BASE}/open`) { server.open = true; return json(state()); }
    if (pathname === `${BASE}/stream`) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\nevent: frame\ndata: ${JSON.stringify({ data: frame, widthPx: 1280, heightPx: 800 })}\n\n` });
    }
    if (pathname === `${BASE}/control`) { server.controller = body.controller; return json(state()); }
    if (pathname === `${BASE}/action`) return json({ step: { actor: "user", action: body.type }, state: state() });
    if (pathname === `${BASE}/annotations`) {
      const annotation = { id: "ann-1", kind: body.kind, url: "https://atlas.example/boots", box: { x: 40, y: 200, width: 260, height: 56 }, element: { selector: "main > button", tag: "button", text: "Add to cart" }, note: "", imagePath: "/data/uploads/atlas-agent-crop.png", imageUrl: null };
      server.annotations.push(annotation);
      return json(annotation);
    }
    if (pathname === `${BASE}/recordings`) { server.recording = { id: "rec-live", startedAtMs: Date.now(), stepCount: 0 }; return json(server.recording); }
    if (pathname === `${BASE}/recordings/${recording.id}`) return json(recording);
    if (pathname.startsWith(`${BASE}/recordings/${recording.id}/frames/`)) return route.fulfill({ status: 200, contentType: "image/jpeg", body: Buffer.from(frame, "base64") });
    if (pathname === "/api/todos") return json({ todos: [{ id: "t1", text: "Fix the cart button colour", completed: false, sessionId: "atlas-agent" }, { id: "t2", text: "Old task", completed: true }] });
    if (pathname === "/api/todos/t1/comments") { server.comments.push(body.text); return json({ ok: true }, 201); }
    return json({});
  });
  return server;
}

for (const viewport of VIEWPORTS) {
  for (const theme of ["noyau", "light"]) {
    test(`mission browser ${viewport.name} ${theme}: start, take over, annotate, record, replay`, async ({ page, context }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page, context);
      await page.goto(`/e2e/mission-browser.html?theme=${theme}`);
      const panel = page.locator(".mission-browser");

      await expect(page.getByRole("heading", { name: "Navigateur de mission" })).toBeVisible();
      await expect(page.getByRole("button", { name: "127.0.0.1:5173" })).toBeVisible();
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-start-${viewport.name}-${theme}.png`) });

      await page.getByRole("button", { name: "Utiliser plutôt l'aperçu local" }).click();
      await expect(page.getByTestId("local-preview")).toBeVisible();
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.getByRole("button", { name: "Navigateur de mission" }).click();

      await page.getByRole("button", { name: "Ouvrir" }).click();
      const screen = page.getByTestId("mission-browser-screen");
      await expect(screen.locator("img")).toBeVisible();
      await expect(page.getByText("L'agent pilote")).toBeVisible();
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-live-${viewport.name}-${theme}.png`) });

      // Watching only: a click on the page does nothing until the user takes over.
      const actions = [];
      page.on("request", (request) => { if (request.url().endsWith(`${BASE}/action`)) actions.push(request.postDataJSON()); });
      await screen.click({ position: { x: 20, y: 20 } });
      await page.getByTestId("mission-browser-takeover").click();
      await expect(page.getByText("Vous pilotez : l'agent attend")).toBeVisible();
      // Taking over adds the driving tools above the page: measure once the page has been fitted again.
      await expect(page.getByRole("toolbar", { name: "Outils de pilotage" })).toBeVisible();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      // Playwright positions are relative to the padding box: the middle of the image, inside the border.
      const inner = await screen.evaluate((node) => ({ width: node.clientWidth, height: node.clientHeight }));
      await screen.click({ position: { x: inner.width / 2, y: inner.height / 2 } });
      await expect.poll(() => actions.length).toBe(1);
      // Clicks land on whole CSS pixels: allow one CSS pixel, two to four page pixels depending on the fit.
      const pagePxPerCssPx = 1280 / inner.width;
      expect(actions[0].type).toBe("click");
      expect(Math.abs(actions[0].x - 640)).toBeLessThanOrEqual(Math.max(3, Math.ceil(pagePxPerCssPx)));
      expect(Math.abs(actions[0].y - 400)).toBeLessThanOrEqual(Math.max(3, Math.ceil(pagePxPerCssPx)));

      await page.getByRole("radio", { name: "Désigner un élément" }).click();
      await screen.click({ position: { x: 30, y: 60 } });
      const card = page.getByTestId("mission-browser-annotation");
      await expect(card.getByText("main > button")).toBeVisible();
      await card.getByRole("textbox").fill("Button too green");
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-annotation-${viewport.name}-${theme}.png`) });
      await card.getByRole("button", { name: "Envoyer à l'agent" }).click();
      await expect(page.getByTestId("composer")).toContainText("- Element: `main > button` <button> \"Add to cart\"");
      await expect(page.getByTestId("composer")).toContainText("- Screenshot crop: /data/uploads/atlas-agent-crop.png");
      await expect(page.getByTestId("composer")).toContainText("- Note: Button too green");

      await page.getByTestId("mission-browser-record").click();
      await expect(page.getByTestId("mission-browser-record")).toHaveClass(/is-recording/);

      // On a phone, taking over opened full screen: leave it to reach the recordings below.
      if (viewport.name === "phone") {
        await expect(page.getByTestId("mission-browser-live")).toHaveClass(/is-fullscreen/);
        await page.getByTestId("mission-browser-fullscreen").click();
      }
      await page.getByTestId("mission-browser-history").click();
      await page.getByRole("button", { name: /Checkout/ }).click();
      await expect(panel.getByText("open https://atlas.example/boots")).toBeVisible();
      await panel.getByRole("combobox", { name: "Joindre à une tâche" }).focus();
      await panel.getByRole("combobox", { name: "Joindre à une tâche" }).selectOption("t1");
      await panel.getByRole("button", { name: "Joindre", exact: true }).click();
      await expect(panel.getByText("Joint à la tâche.")).toBeVisible();
      expect(server.comments[0]).toContain("Browser recording \"Checkout\" (3 steps)");
      await panel.locator(".mission-browser-recordings").scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: ".mission-browser" })).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-browser-recording-${viewport.name}-${theme}.png`) });
    });
  }
}
