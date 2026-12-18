// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { runView, validatePlaybook } from "../packages/shared/playbook-plan.js";
import { onPageError } from "./helpers/page-errors.mjs";

// A playbook run whose agent waits on the founder in its mission browser: the ask shows in the run itself, on the step
// that asked, and the founder takes over and hands back from there. Only a local fake sign-up page: no network is contacted.
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ mode: "parallel" });

const BOOK = validatePlaybook(JSON.parse(fs.readFileSync(new URL("../playbooks/x-account.json", import.meta.url), "utf8")), "x-account");
const RUN = "run-x1";
const SESSION = "atlas-agent";
const BASE = `/api/sessions/${SESSION}/browser`;
const REASON = "Solve the captcha on the X sign-up page, then hand back.";
const SIGNUP_HTML = `<body style="margin:0;font:16px system-ui;background:#fafafa"><header style="padding:24px 40px;background:#111;color:#fff;font-size:28px">Social sign-up</header>
<main style="padding:40px;display:grid;gap:16px;max-width:420px"><h1>Create your account</h1><input placeholder="E-mail" style="font-size:18px;padding:10px">
<div style="height:80px;border:2px dashed #999;display:grid;place-items:center">I'm not a robot</div><button style="font-size:20px;padding:12px;background:#222;color:#fff;border:0;border-radius:8px">Sign up</button></main></body>`;

async function mockServer(page, context) {
  const shot = await context.newPage();
  await shot.setViewportSize({ width: 1280, height: 800 });
  await shot.setContent(SIGNUP_HTML);
  const frame = (await shot.screenshot({ type: "jpeg", quality: 70 })).toString("base64");
  await shot.close();
  const server = {
    controller: "user", controls: [], actions: [],
    ask: { id: "ask-x1", reason: REASON, atMs: 6 },
    steps: { handles: { state: "done", at: 1 }, bio: { state: "done", at: 2 }, assets: { state: "done", at: 3 }, pinned: { state: "done", at: 4 }, signup: { state: "doing", at: 5 } },
  };
  const run = () => ({ id: RUN, playbookId: BOOK.id, projectId: "shop", status: "active", settings: { pinned: "yes" }, gates: {}, steps: server.steps, access: {}, created: [], agentIds: { social: SESSION }, startedAt: 1, updatedAt: 7, launchedAt: 2, quizAt: 3 });
  const state = () => ({ url: "https://signup.fake.test/", controller: server.controller, viewport: "desktop", widthPx: 1280, heightPx: 800, recording: null, steps: [{ atMs: 6, actor: "agent", action: "ask", note: REASON }], annotationCount: 0, canGoBack: false, botCheck: null, ask: server.ask, vaultDraft: null });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const body = request.postDataJSON?.() || {};
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/playbooks") return json({ playbooks: [] });
    if (pathname === "/api/projects/shop/playbooks") return json({ runs: [runView(BOOK, run())] });
    if (pathname === "/api/projects/shop/todo-founder") return json({ items: [] });
    if (pathname === `/api/projects/shop/playbooks/${RUN}`) return json(runView(BOOK, run()));
    if (pathname === `/api/projects/shop/playbooks/${RUN}/browser`) {
      return json({ agents: [{ sessionId: SESSION, role: "social", title: { en: "X setup" }, name: "X brand account · X setup", open: true, ask: server.ask ? { ...server.ask, stepId: "signup", chrome: false, inChrome: false } : null }] });
    }
    if (pathname === BASE) return json({ open: true, state: state(), recordings: [], chrome: { online: false, handover: false } });
    if (pathname === `${BASE}/frame`) return json({ data: frame, widthPx: 1280, heightPx: 800, atMs: 1 });
    if (pathname === `${BASE}/stream`) return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\nevent: frame\ndata: ${JSON.stringify({ data: frame, widthPx: 1280, heightPx: 800 })}\n\n` });
    if (pathname === `${BASE}/action`) { server.actions.push(body); return json({ step: { actor: "user", action: body.type }, state: state() }); }
    if (pathname === `${BASE}/control`) {
      server.controls.push(body);
      server.controller = body.controller;
      // Handed back: the agent's ask is answered and the run goes on with the next step.
      if (body.controller === "agent") {
        server.ask = null;
        server.steps = { ...server.steps, signup: { state: "done", at: 8 }, credentials: { state: "doing", at: 9 } };
      }
      return json(state());
    }
    return json({});
  });
  return server;
}

const VIEWPORTS = [
  { tag: "desktop", width: 1280, height: 860, phone: false },
  { tag: "phone", width: 390, height: 844, phone: true },
];

for (const view of VIEWPORTS) {
  for (const theme of ["noyau", "light"]) {
    test.describe(`${view.tag} ${theme}`, () => {
      test.use({ viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone });

      test(`playbook run ${view.tag} ${theme}: the agent's ask shows in the run, on its step; take over, hand back, the run goes on`, async ({ page, context }) => {
        await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
        const errors = [];
        onPageError(page, (error) => errors.push(error.message));
        const server = await mockServer(page, context);
        // The desktop comes from the ask's notification (browser=1); the phone opens the run as usual and finds the card.
        await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=${RUN}${view.phone ? "" : "&browser=1"}`);
        await expect(page.locator(".pb-run-head h2")).toHaveText("X brand account");
        const stepAsk = page.locator(".pb-step.is-asking").getByTestId("playbook-step-ask");
        await expect(stepAsk).toHaveText(`Waiting for you: ${REASON}`);
        const section = page.getByTestId("playbook-run-browser");
        await expect(section).toContainText("Waiting for you");

        if (view.phone) {
          const card = section.getByTestId("browser-ask-card");
          await expect(card).toContainText(REASON);
          expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
          await page.screenshot({ path: shotPath(`playbook-run-ask-${view.tag}-${theme}.png`), fullPage: true });
          await card.getByTestId("browser-ask-open").click();
          await expect(page.getByTestId("mission-browser-live")).toHaveClass(/is-fullscreen/);
        } else {
          await expect(section.getByTestId("browser-ask-card")).toHaveCount(0);
          await expect(section.getByTestId("mission-browser-ask")).toContainText(REASON);
        }
        // Take over: the founder drives the agent's page.
        const screen = page.getByTestId("mission-browser-screen");
        await expect(screen.locator("img")).toBeVisible({ timeout: 8000 });
        await screen.click({ position: { x: 60, y: 60 } });
        await expect.poll(() => server.actions.length).toBeGreaterThan(0);
        expect(await auditUi(page, { scope: view.phone ? ".mission-browser-live" : ".pb-run" })).toEqual([]);
        await page.screenshot({ path: shotPath(`playbook-run-takeover-${view.tag}-${theme}.png`), fullPage: !view.phone });

        await page.getByTestId("mission-browser-done").click();
        await expect.poll(() => server.controls.at(-1)?.controller).toBe("agent");
        // Back with the agent: the ask leaves the run and its step, the sign-up step is done.
        await expect(page.locator(".pb-step.is-asking")).toHaveCount(0, { timeout: 10_000 });
        await expect(section.getByText("Waiting for you")).toHaveCount(0);
        await expect(page.locator(".pb-step.done", { hasText: "Sign up on X" }).first()).toBeVisible();
        // A phone folds the pane away once handed back; the desktop keeps watching the agent's page.
        if (view.phone) await expect(page.getByTestId("mission-browser-live")).toHaveCount(0);
        else await expect(page.getByTestId("mission-browser-live")).toBeVisible();
        expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
        await page.screenshot({ path: shotPath(`playbook-run-handed-back-${view.tag}-${theme}.png`), fullPage: true });
        expect(errors).toEqual([]);
      });
    });
  }
}

test.describe("phone notification", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("an ask's notification opens the run with the agent's page in full screen", async ({ page, context }) => {
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
    await mockServer(page, context);
    await page.goto(`/e2e/playbook-run.html?run=${RUN}&browser=1`);
    await expect(page.getByTestId("mission-browser-live")).toHaveClass(/is-fullscreen/);
    await expect(page.getByTestId("mission-browser-ask")).toContainText(REASON);
  });
});
