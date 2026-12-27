// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { runView, validatePlaybook } from "../packages/shared/playbook-plan.js";
import { onPageError } from "./helpers/page-errors.mjs";

// A brand account run in the founder's own Chrome: the "Chrome connected" prerequisite gates Launch, then the run shows
// the agent's Chrome tab live, with what it does now, "See in Chrome", and the founder's take-over that pauses the step.
// A fake API stands for Noyau and the extension; the real refusal and resume message are covered in lent-tabs.test.js.
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ mode: "parallel" });

const BOOK = validatePlaybook(JSON.parse(fs.readFileSync(new URL("../playbooks/x-account.json", import.meta.url), "utf8")), "x-account");
const RUN = "run-x2";
const SESSION = "atlas-agent";
const BASE = `/api/sessions/${SESSION}/browser`;
const SIGNUP_URL = "https://x.com/i/flow/signup";
const TAB_HTML = `<body style="margin:0;font:16px system-ui;background:#000;color:#fff"><main style="padding:48px;display:grid;gap:16px;max-width:420px">
<h1>Create your account</h1><input placeholder="Name" style="font-size:18px;padding:10px"><input placeholder="Email" style="font-size:18px;padding:10px">
<button style="font-size:18px;padding:12px;border-radius:999px;border:0">Next</button></main></body>`;

async function mockServer(page, context, { launched = true, chrome = true } = {}) {
  const shot = await context.newPage();
  await shot.setViewportSize({ width: 1280, height: 800 });
  await shot.setContent(TAB_HTML);
  const frame = (await shot.screenshot({ type: "jpeg", quality: 70 })).toString("base64");
  await shot.close();
  const server = {
    chrome, browser: null, launchedAt: launched ? 2 : null, controller: "agent",
    controls: [], focuses: [], launches: [], patches: [], agentRefusals: 0, agentNotified: [], inventories: 0,
    status: { state: "working", label: "Working", detail: "" },
    conversation: {
      activity: "Thinking about the handle\nChecking x.com/brandname",
      messages: [{ stableId: "m1", direction: "in", text: "Set up the X account for Shop.", at: 1000 }, { stableId: "m2", direction: "out", text: "On it: checking which **handles** are free first.", at: 2000 }],
      tools: [{ id: "t1", name: "Bash", kind: "command", title: "node scripts/noyau-social.mjs plan x", status: "done", at: 3000 }, { id: "t2", name: "Bash", kind: "command", title: "node scripts/noyau-browser.mjs open https://x.com/i/flow/signup --chrome", status: "running", at: 4000 }],
    },
    steps: { handles: { state: "done", at: 1 }, bio: { state: "done", at: 2 }, assets: { state: "done", at: 3 }, pinned: { state: "done", at: 4 }, signup: { state: "doing", at: 5 } },
  };
  const run = () => ({
    id: RUN, playbookId: BOOK.id, projectId: "shop", status: "active", settings: { pinned: "yes" }, gates: {}, steps: server.steps, access: {}, created: [],
    agentIds: server.launchedAt ? { social: SESSION } : {}, startedAt: 1, updatedAt: 7, launchedAt: server.launchedAt, quizAt: 3, browser: server.browser,
    prereqs: { chrome: server.browser === "chromium" || server.chrome },
  });
  const state = () => ({
    lent: true, requested: true, handover: false, url: SIGNUP_URL, title: "Sign up for X", site: "x.com", controller: server.controller, remote: "on",
    widthPx: 1280, heightPx: 800, steps: [{ atMs: 6, actor: "agent", action: "navigate", target: SIGNUP_URL, url: SIGNUP_URL }], canGoBack: true, botCheck: null, ask: null, vaultDraft: null,
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const body = request.postDataJSON?.() || {};
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/playbooks") return json({ playbooks: [] });
    if (pathname === "/api/projects/shop/playbooks") return json({ runs: [runView(BOOK, run())] });
    if (pathname === "/api/projects/shop/todo-founder") return json({ items: [] });
    if (pathname === `/api/projects/shop/playbooks/${RUN}`) {
      if (request.method() === "PATCH") { server.patches.push(body); if (body.browser) server.browser = body.browser; }
      return json({ ...runView(BOOK, run()), ...(server.silent && !server.chrome ? { chromeSilent: server.silent } : {}) });
    }
    if (pathname === `/api/projects/shop/playbooks/${RUN}/launch`) { server.launches.push(body); server.launchedAt = 9; return json({ run: runView(BOOK, run()) }); }
    if (pathname === `/api/projects/shop/playbooks/${RUN}/browser`) {
      if (!server.launchedAt) return json({ agents: [] });
      const takenOver = server.controller === "user";
      return json({ agents: [{
        sessionId: SESSION, role: "social", title: { en: "X setup" }, name: "X brand account · X setup", status: server.status, open: true, inChrome: true, takenOver, pausedStepId: takenOver ? "signup" : null,
        page: { url: SIGNUP_URL, title: "Sign up for X" }, activity: { action: "navigate", actor: "agent", url: SIGNUP_URL, atMs: 6 }, ask: null,
      }] });
    }
    if (pathname === `/api/sessions/${SESSION}/conversation`) return json({ ...server.conversation, total: server.conversation.messages.length });
    if (pathname === `/api/projects/shop/playbooks/${RUN}/inventory`) { server.inventories += 1; server.steps = { ...server.steps, signup: { state: "done", at: 10 } }; return json(runView(BOOK, run())); }
    if (pathname === BASE) return json({ open: true, state: state(), recordings: [], chrome: { online: true, paired: true, handover: false } });
    if (pathname === `${BASE}/frame`) return json({ data: frame, widthPx: 1280, heightPx: 800, atMs: 1 });
    if (pathname === `${BASE}/stream`) return route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: state\ndata: ${JSON.stringify(state())}\n\nevent: frame\ndata: ${JSON.stringify({ data: frame, widthPx: 1280, heightPx: 800 })}\n\n` });
    if (pathname === `${BASE}/focus`) { server.focuses.push(1); return json({ focused: true }); }
    // The agent's own action, as noyau-browser sends it: refused while the founder holds the tab.
    if (pathname === `${BASE}/agent-action`) {
      if (server.controller === "user") { server.agentRefusals += 1; return json({ error: "The user has taken over this browser. Stop acting in it and do not retry." }, 409); }
      return json({ ok: true });
    }
    if (pathname === `${BASE}/control`) {
      const wasHeld = server.controller === "user";
      server.controls.push(body);
      server.controller = body.controller;
      if (wasHeld && body.controller === "agent") server.agentNotified.push(`The founder handed the browser back to you on ${SIGNUP_URL}.`);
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

      test(`chrome prerequisite ${view.tag} ${theme}: Launch waits for Chrome, Connect leads to Settings, launches once connected`, async ({ page, context }) => {
        await page.addInitScript(() => {
          localStorage.setItem("noyau:lang", "en");
          window.__navigations = [];
          window.addEventListener("noyau:navigate", (event) => window.__navigations.push(event.detail.url));
        });
        const errors = [];
        onPageError(page, (error) => errors.push(error.message));
        const server = await mockServer(page, context, { launched: false, chrome: false });
        await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=${RUN}`);
        const row = page.getByTestId("playbook-prereq-chrome");
        await expect(row).toHaveAttribute("data-ready", "no");
        await expect(row).toContainText("No Chrome connected on this computer");
        const launch = page.getByTestId("playbook-launch");
        await expect(launch).toBeDisabled();
        await expect(launch).toHaveAttribute("title", "Connect your Chrome first, or choose the isolated browser");
        expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
        await page.screenshot({ path: shotPath(`playbook-chrome-prereq-${view.tag}-${theme}.png`), fullPage: true });

        await row.getByTestId("playbook-prereq-chrome-connect").click();
        expect(await page.evaluate(() => window.__navigations)).toEqual(["/?view=settings&section=chrome"]);
        // The founder pairs Chrome in Settings: the run sees it on its own and Launch unlocks.
        server.chrome = true;
        await expect(row).toHaveAttribute("data-ready", "yes", { timeout: 8000 });
        await expect(launch).toBeEnabled();
        await launch.click();
        await expect.poll(() => server.launches.at(-1)).toEqual({ founderLanguage: "en" });
        expect(errors).toEqual([]);
      });
    });
  }
}

for (const view of VIEWPORTS) {
  test.describe(`${view.tag} silent`, () => {
    test.use({ viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone });

    test(`chrome prerequisite ${view.tag}: a paired browser that no longer answers is named, with the way to connect this one`, async ({ page, context }) => {
      await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
      const server = await mockServer(page, context, { launched: false, chrome: false });
      server.silent = { name: "Chrome on Linux", seenAt: Date.parse("2026-12-26T09:30:00Z") };
      await page.goto(`/e2e/playbook-run.html?run=${RUN}`);
      const row = page.getByTestId("playbook-prereq-chrome");
      await expect(row).toContainText('"Chrome on Linux" was last seen on');
      await expect(row).toContainText("26");
      await expect(row.getByTestId("playbook-prereq-chrome-connect")).toBeVisible();
      await expect(page.getByTestId("playbook-launch")).toBeDisabled();
      expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
      await page.screenshot({ path: shotPath(`playbook-chrome-silent-${view.tag}.png`), fullPage: true });
    });
  });
}

test("chrome prerequisite: the isolated browser is an explicit choice, and Chrome can be chosen back", async ({ page, context }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
  const server = await mockServer(page, context, { launched: false, chrome: false });
  await page.goto(`/e2e/playbook-run.html?run=${RUN}`);
  const row = page.getByTestId("playbook-prereq-chrome");
  await expect(page.getByTestId("playbook-launch")).toBeDisabled();
  await row.getByTestId("playbook-prereq-isolated").click();
  await expect.poll(() => server.patches.at(-1)).toEqual({ browser: "chromium" });
  await expect(row).toContainText("Isolated browser chosen for this run");
  await expect(page.getByTestId("playbook-launch")).toBeEnabled();
  await row.getByRole("button", { name: "Use my Chrome" }).click();
  await expect.poll(() => server.patches.at(-1)).toEqual({ browser: "chrome" });
  await expect(page.getByTestId("playbook-launch")).toBeDisabled();
});

for (const view of VIEWPORTS) {
  for (const theme of ["noyau", "light"]) {
    test.describe(`${view.tag} ${theme} live`, () => {
      test.use({ viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone });

      test(`chrome run ${view.tag} ${theme}: the agent's Chrome tab live; take over pauses the step, hand back resumes it`, async ({ page, context }) => {
        await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
        const errors = [];
        onPageError(page, (error) => errors.push(error.message));
        const server = await mockServer(page, context);
        await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=${RUN}`);
        const section = page.getByTestId("playbook-run-browser");
        await expect(section.getByTestId("playbook-run-browser-activity")).toHaveText("Opened x.com");
        await section.getByTestId("playbook-run-browser-chrome").click();
        await expect.poll(() => server.focuses.length).toBe(1);
        if (!view.phone) await expect(page.getByTestId("mission-browser-screen").locator("img")).toBeVisible({ timeout: 8000 });
        expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
        await page.screenshot({ path: shotPath(`playbook-chrome-run-${view.tag}-${theme}.png`), fullPage: true });

        // Take over: from the header on a phone (40 px), from the live pane's own button on a desktop.
        if (view.phone) {
          const control = section.getByTestId("playbook-run-browser-control");
          expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(40);
          await control.click();
        } else {
          await page.getByTestId("mission-browser-takeover").click();
        }
        await expect.poll(() => server.controls.at(-1)?.controller).toBe("user");
        await expect(section.getByTestId("playbook-run-browser-held")).toHaveText("You have control", { timeout: 8000 });
        await expect(section.getByTestId("playbook-run-browser-activity")).toHaveText("The agent waits for you to hand back");
        await expect(page.getByTestId("playbook-step-paused")).toBeVisible({ timeout: 8000 });
        await expect(page.locator(".pb-step.is-paused", { hasText: "Sign up on X" })).toBeVisible();
        // The agent tries to act meanwhile: refused, and told to wait.
        const refused = await page.evaluate((url) => fetch(url, { method: "POST" }).then((response) => response.status), `${BASE}/agent-action`);
        expect(refused).toBe(409);
        expect(server.agentRefusals).toBe(1);
        expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
        await page.screenshot({ path: shotPath(`playbook-chrome-held-${view.tag}-${theme}.png`), fullPage: true });

        if (view.phone) await section.getByTestId("playbook-run-browser-control").click();
        else await page.getByTestId("mission-browser-takeover").click();
        await expect.poll(() => server.controls.at(-1)?.controller).toBe("agent");
        expect(server.agentNotified).toEqual([`The founder handed the browser back to you on ${SIGNUP_URL}.`]);
        await expect(section.getByTestId("playbook-run-browser-held")).toHaveCount(0, { timeout: 8000 });
        await expect(page.getByTestId("playbook-step-paused")).toHaveCount(0, { timeout: 8000 });
        expect(errors).toEqual([]);
      });
    });
  }
}

test("run agent live: state, messages and tool calls as short lines, conversation link, 'Your turn' banner, check again result", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("noyau:lang", "en");
    window.__navigations = [];
    window.addEventListener("noyau:navigate", (event) => window.__navigations.push(event.detail.url));
  });
  const errors = [];
  onPageError(page, (error) => errors.push(error.message));
  const server = await mockServer(page, context);
  await page.goto(`/e2e/playbook-run.html?run=${RUN}`);
  const card = page.getByTestId("playbook-run-browser");
  await expect(card.getByTestId("playbook-agent-phase")).toHaveText("Working");
  const live = card.getByTestId("playbook-agent-live");
  await expect(live.locator("li")).toHaveCount(5);
  await expect(live).toContainText("On it: checking which handles are free first.");
  await expect(live).toContainText("noyau-browser.mjs open https://x.com/i/flow/signup --chrome");
  await expect(card.getByTestId("playbook-agent-now")).toContainText("Checking x.com/brandname");
  await card.getByTestId("playbook-agent-open").click();
  expect(await page.evaluate(() => window.__navigations)).toEqual([`/?session=${SESSION}`]);

  // The agent now waits on the founder: the card and the banner say what to do.
  server.status = { state: "waiting", label: "Waiting", detail: "Approve the bio" };
  await expect(card.getByTestId("playbook-agent-phase")).toHaveText("Waiting for you", { timeout: 8000 });
  await expect(card.getByTestId("playbook-agent-todo")).toHaveText("Approve the bio");
  await expect(page.getByTestId("playbook-your-turn")).toContainText("Your turn · Approve the bio");

  await page.getByTestId("playbook-recheck").click();
  await expect(page.getByTestId("playbook-recheck-result")).toContainText("1 new item found ·");
  expect(server.inventories).toBe(1);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 860 });
    expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
    await page.screenshot({ path: shotPath(`playbook-agent-live-${width}.png`) });
  }
  expect(errors).toEqual([]);
});
