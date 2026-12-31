// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { catalogCard, runView, validatePlaybook } from "../packages/shared/playbook-plan.js";
import { ACCESS_SERVICES, publicService } from "../packages/shared/access-services.js";
import { operateInTab } from "../apps/chrome-extension/src/lend.js";
import { codeSelector, passwordSelector } from "../apps/server/lent-tabs.js";
import { MissionBrowserSession } from "../apps/server/mission-browser/session.js";
import { auditUi } from "./ui-audit.mjs";
import { onPageError } from "./helpers/page-errors.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// "Connect your social accounts": first in the catalog when the project is ready for it, networks to tick, then their keys.
test.use({ serviceWorkers: "block", locale: "en-US", actionTimeout: 8_000 });
test.describe.configure({ mode: "parallel" });

const load = (id) => validatePlaybook(JSON.parse(fs.readFileSync(new URL(`../playbooks/${id}.json`, import.meta.url), "utf8")), id);
const BOOK = load("connect-social");
const BOOKS = [load("app-store"), BOOK, load("seo")];

async function mockServer(page, { suggested = ["connect-social"] } = {}) {
  const server = { settings: { networks: ["zernio"] }, quizAt: null, isStarted: false, access: { instagram: { logins: ["INSTAGRAM_SHOP"] } }, calls: [] };
  const run = () => runView(BOOK, { id: "run-1", playbookId: BOOK.id, projectId: "shop", status: "active", settings: server.settings, gates: {}, steps: server.steps || {}, readyNetworks: server.ready || [], access: server.access, created: [], agentIds: {}, prereqs: { "social-plugin": true }, startedAt: 1, updatedAt: 7, launchedAt: null, quizAt: server.quizAt });
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    if (method !== "GET") server.calls.push({ method, pathname, body: route.request().postDataJSON?.() || null });
    if (pathname === "/api/playbooks") return json({ playbooks: BOOKS.map(catalogCard) });
    if (pathname === "/api/projects/shop/playbooks/marks") return json({ marks: {}, suggested });
    if (pathname === "/api/projects/shop/playbooks" && method === "POST") { server.isStarted = true; return json({ run: run(), resumed: false }); }
    if (pathname === "/api/projects/shop/playbooks") return json({ runs: server.isStarted ? [run()] : [] });
    if (pathname === "/api/projects/shop/playbooks/run-1" && method === "PATCH") { Object.assign(server, { settings: route.request().postDataJSON().settings, quizAt: 3 }); return json(run()); }
    if (pathname === "/api/projects/shop/playbooks/run-1" || pathname === "/api/projects/shop/playbooks/run-1/inventory") return json(run());
    if (pathname === "/api/projects/shop/vault/status") return json({ initialized: true, unlocked: false });
    if (pathname === "/api/projects/shop/vault/unlock") {
      // The server merges what waited, then reads the vault again: the key counts and its step ticks.
      if (server.access.instagram?.pending) Object.assign(server, { access: { instagram: { present: true, pending: false, ok: null } }, steps: { "instagram-key": { state: "done", by: "inventory" } } });
      return json({ token: "vault-token" });
    }
    if (pathname === "/api/projects/shop/access-setups") return json({ services: Object.values(ACCESS_SERVICES).map(publicService), setups: [], browsers: { computer: true, chrome: false, missing: null } });
    if (pathname === "/api/projects/shop/todo-founder") return json({ items: [] });
    if (pathname === "/api/projects/shop/playbooks/run-1/access/x" && method === "POST") {
      Object.assign(server.access.x, { linked: true, linkError: null });
      return json({ result: { ok: true }, run: run() });
    }
    return json({});
  });
  return server;
}

for (const { tag, ...viewport } of [{ tag: "desktop", width: 1280, height: 860 }, { tag: "phone", width: 390, height: 844 }]) for (const theme of ["noyau", "light"]) test.describe(`${tag} ${theme}`, () => {
  test.use({ viewport, isMobile: tag === "phone", hasTouch: tag === "phone" });
  test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("noyau:lang", "en")));

  const look = async (page, name) => {
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`connect-social-${name}-${tag}-${theme}.png`), fullPage: true });
    expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]);
  };

  test("suggested first, networks to tick, then one key per network", async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    const server = await mockServer(page);
    await page.goto(`/e2e/playbook-run.html?theme=${theme}`);
    const cards = page.locator(".pb-card-wrap");
    await expect(cards.first()).toContainText("Connect your social accounts");
    await expect(page.getByTestId("pb-card-suggested")).toHaveCount(1);
    // A search keeps what the project is ready for first.
    await page.getByRole("searchbox").fill("o");
    await expect(cards).toHaveCount(BOOKS.length);
    await expect(cards.first()).toContainText("Connect your social accounts");
    await page.getByRole("searchbox").fill("");
    await look(page, "catalog");

    await cards.first().locator(".pb-card").click();
    await look(page, "detail");
    await page.locator(".pb-apply button.primary").click();

    const quiz = page.locator(".pb-quiz");
    const box = (name) => quiz.locator(".pb-option").filter({ has: page.getByText(name, { exact: true }) });
    const confirm = quiz.getByRole("button", { name: "Confirm my answer" });
    await expect(box("Zernio")).toHaveAttribute("aria-pressed", "true");
    await box("Zernio").click();
    await expect(confirm, "one network at least").toBeDisabled();
    for (const name of ["Instagram", "X", "TikTok"]) await box(name).click();
    await expect(quiz.locator(".pb-option.selected")).toHaveCount(3);
    await look(page, "networks");
    await confirm.click();
    await expect.poll(() => server.calls.at(-1)?.body).toEqual({ settings: { networks: ["instagram", "x", "tiktok"] } });

    await page.locator(".pb-tabs").getByRole("tab", { name: /^Steps/ }).click();
    await expect(page.locator(".pb-view")).toContainText("Connect TikTok yourself");
    await look(page, "steps");
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Access/ }).click();
    await page.locator(".vault-lock input[type=password]").first().fill("correct horse battery");
    await page.locator(".vault-lock button[type=submit]").click();
    await expect(page.locator(".pb-access-steps button")).toHaveText([/Instagram/, /X/]);
    await expect(page.getByTestId("access-create-logins")).toContainText("INSTAGRAM_SHOP");
    await look(page, "key");
    expect(errors).toEqual([]);
  });

  test("a key Social has, a key it refused, and no suggestion without a reason", async ({ page }) => {
    const server = await mockServer(page, { suggested: [] });
    await page.goto(`/e2e/playbook-run.html?theme=${theme}`);
    await expect(page.locator(".pb-card-wrap").first()).toContainText("App Store");
    await expect(page.getByTestId("pb-card-suggested")).toHaveCount(0);
    const ok = { present: true, ok: true, label: "Checked" };
    Object.assign(server, { isStarted: true, quizAt: 3, settings: { networks: ["youtube", "x"] }, access: { youtube: { ...ok, linked: true }, x: { ...ok, linked: false, linkError: "Too many keys." } } });
    await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=run-1`);
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Access/ }).click();
    await page.locator(".vault-lock input[type=password]").first().fill("correct horse battery");
    await page.locator(".vault-lock button[type=submit]").click();
    const linked = page.getByTestId("playbook-access-linked");
    await page.locator(".pb-access-steps button").filter({ hasText: "YouTube" }).click();
    await expect(linked).toHaveText("Social has this key, for this project only.");
    await look(page, "linked");
    await page.locator(".pb-access-steps button").last().click();
    await expect(linked).toContainText("The key is valid, but not linked to Social yet. Too many keys.");
    await look(page, "refused");

    // Refused by an older plugin: its advice to make another key is not repeated, and one tap offers the key again.
    server.access.x = { ...ok, linked: false, linkError: "X refused the access token. Create a new one and enter it again in Connections." };
    await page.reload();
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Access/ }).click();
    await page.locator(".vault-lock input[type=password]").first().fill("correct horse battery");
    await page.locator(".vault-lock button[type=submit]").click();
    await page.locator(".pb-access-steps button").last().click();
    await expect(linked).toContainText("Update Social if an update is offered, then try again: no new key is needed.");
    await expect(linked).not.toContainText("Create a new one");
    await expect(page.getByRole("button", { name: "Also use in Social" })).toHaveCount(0);
    await look(page, "relink");
    await page.getByTestId("playbook-access-relink").click();
    await expect(linked).toHaveText("Social has this key, for this project only.");
    expect(server.calls.at(-1)).toMatchObject({ method: "POST", pathname: "/api/projects/shop/playbooks/run-1/access/x", body: { values: {}, files: [] } });
  });

  test("a saved key waits for the vault, ticks at unlock, and ready accounts are added only by a tap", async ({ page }) => {
    const server = await mockServer(page, { suggested: [] });
    Object.assign(server, { isStarted: true, quizAt: 3, settings: { networks: ["youtube", "instagram"] }, ready: ["facebook", "x", "tiktok"], access: { instagram: { present: true, pending: true, ok: null } } });
    await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=run-1`);
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Steps/ }).click();
    const row = page.locator('.pb-step[data-step="instagram-key"]');
    await expect(row.getByTestId("playbook-step-locked")).toHaveText("Key saved. Unlock the vault to finish.");
    await expect(row.getByRole("button", { name: "Give access" })).toHaveCount(0);
    await expect(page.locator('.pb-step[data-step="social-link"]')).toContainText("The agent gives the key to Social.");
    await expect(page.locator(".pb-view")).not.toContainText("noyau-playbook");
    const ready = page.getByTestId("playbook-ready-accounts");
    await expect(ready.locator("li")).toHaveText([/Facebook/, /X.*credits/, /TikTok.*Zernio or Buffer/]);
    await look(page, "waiting");

    await row.getByTestId("playbook-step-unlock").click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("input[type=password]").first().fill("correct horse battery");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`connect-social-unlock-${tag}-${theme}.png`) });
    expect(await auditUi(page, { scope: "[role=dialog]" })).toEqual([]);
    await dialog.locator("button[type=submit]").click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveClass(/\bdone\b/);
    await expect(row.getByTestId("playbook-step-locked")).toHaveCount(0);

    expect(server.calls.filter((call) => call.method === "PATCH")).toEqual([]);
    await page.getByTestId("playbook-ready-add-facebook").click();
    await expect.poll(() => server.calls.filter((call) => call.method === "PATCH").at(-1)?.body).toEqual({ settings: { networks: ["youtube", "instagram", "facebook"] } });
    await expect(ready.locator("li")).toHaveCount(2);
    await expect(row, "progress is kept").toHaveClass(/\bdone\b/);
    await look(page, "added");
  });
});

// A code typed in a comment, a message or a search could be published: on a real page it lands in a one-line field or nowhere.
test("the code of a sign-in reaches a one-line field only, in Chrome and in the isolated browser", async ({ page }) => {
  page.setDefaultTimeout(1000);
  const REFUSED = { "#area": "<textarea id=area></textarea>", "#editor": "<div contenteditable id=editor></div>", "#search": "<input id=search type=search>", "#upper": "<input id=upper type=SEARCH>", "#box": "<input id=box role=searchbox>", "#combo": "<input id=combo role=combobox>", "#mail": "<input id=mail type=email>", "#list": "<select id=list><option>482913</select>" };
  const TAKEN = { "#plain": "<input id=plain>", "#text": "<input id=text type=text>", "#tel": "<input id=tel type=tel autocomplete=one-time-code>", "#number": "<input id=number type=number>", "#hidden": "<input id=hidden type=password>" };
  await page.setContent(`<form>${Object.values(REFUSED).join("")}${Object.values(TAKEN).join("")}</form>`);
  const values = (selectors) => page.evaluate((list) => list.map((selector) => { const node = document.querySelector(selector); return node.matches("select") ? "" : node.value ?? node.textContent; }), selectors);
  const inChrome = (selector) => page.evaluate(operateInTab, { type: "fill", selector: codeSelector(selector), text: "482913" });
  const session = new MissionBrowserSession({ sessionId: "agent-1", browser: null, dir: "/nonexistent", now: Date.now });
  session.page = page;
  const isolated = (selector) => session.fillFromVault("agent", { entry: "X_SHOP", secret: "e-mail code", selector, isCode: true }, async (ref, consume) => { await consume("771204"); return { service: ref.entry, secret: ref.name }; });
  for (const selector of Object.keys(REFUSED)) {
    expect((await inChrome(selector)).code, selector).toBe("not-found");
    await expect(isolated(selector), selector).rejects.toThrow(/field of one line only/);
  }
  expect(await values(Object.keys(REFUSED))).toEqual(Object.keys(REFUSED).map(() => ""));
  for (const selector of Object.keys(TAKEN)) expect((await inChrome(selector)).ok, selector).toBe(true);
  expect(await values(Object.keys(TAKEN))).toEqual(Object.keys(TAKEN).map(() => "482913"));
  for (const selector of Object.keys(TAKEN)) await isolated(selector);
  expect(await values(Object.keys(TAKEN))).toEqual(Object.keys(TAKEN).map(() => "771204"));
});

// The agent picks the selector: on a real page, whatever it writes, its password lands in a password input or nowhere.
test("a password for a key's agent reaches a password input only, in Chrome and in the isolated browser", async ({ page }) => {
  page.setDefaultTimeout(1000);
  await page.setContent(`<form><input id="email"><textarea id="post"></textarea><div contenteditable id="editor"></div><input type="password" id=":r1:" aria-label="Password (8+)"><input type="password" id="old" readonly></form>`);
  const values = () => page.evaluate(() => [...document.querySelectorAll("input, textarea, #editor")].map((node) => node.value ?? node.textContent));
  const inChrome = (selector) => page.evaluate(operateInTab, { type: "fill", selector: passwordSelector(selector), text: "from-chrome" });
  for (const selector of ["#email", "#post", "#editor", "textarea, #email", ":focus"]) expect((await inChrome(selector)).code, selector).toBe("not-found");
  expect(await values()).toEqual(["", "", "", "", ""]);
  for (const selector of ["#\\:r1\\:", 'input[aria-label="Password (8+)"]', "form > input:nth-of-type(2)"]) expect((await inChrome(selector)).ok, selector).toBe(true);
  expect(await values()).toEqual(["", "", "", "from-chrome", ""]);

  // The extension looks again at the page it types in: another site, or a frame, gets nothing.
  const opened = await page.context().newPage();
  await opened.route("https://shop.example/**", (route) => route.fulfill({ contentType: "text/html", body: route.request().url().endsWith("/frame") ? '<input type="password" id="in">' : '<input type="password" id="top"><iframe src="https://shop.example/frame"></iframe>' }));
  await opened.goto("https://shop.example/login");
  const typeOn = (target, selector, host) => target.evaluate(operateInTab, { type: "fill", selector: passwordSelector(selector), text: "from-chrome", host });
  expect(await typeOn(opened, "#top", "evil.example")).toEqual({ ok: false, code: "wrong-site" });
  expect(await opened.locator("#top").inputValue()).toBe("");
  await expect(opened.frameLocator("iframe").locator("#in")).toBeVisible();
  expect((await typeOn(opened.frames()[1], "#in", "shop.example")).code).toBe("wrong-site");
  expect((await typeOn(opened, "#top", "shop.example")).ok).toBe(true);
  await opened.close();

  const session = new MissionBrowserSession({ sessionId: "agent-1", browser: null, dir: "/nonexistent", now: Date.now });
  session.page = page;
  const isolated = (selector, isPasswordOnly = true) => session.fillFromVault("agent", { entry: "X_SHOP", selector, isPasswordOnly }, async (ref, consume) => { await consume("from-isolated"); return { service: ref.entry, secret: ref.name }; });
  for (const selector of ["#email", "#post", "#editor"]) await expect(isolated(selector)).rejects.toThrow(/not a password field/);
  await isolated('[aria-label="Password (8+)"]');
  expect(await values()).toEqual(["", "", "", "from-isolated", ""]);
  // A fill that fails says so without the value, for every agent.
  for (const isPasswordOnly of [true, false]) {
    const error = await isolated("#old", isPasswordOnly).catch((failure) => failure);
    expect(error.message).toMatch(/could not be typed/);
    expect(String(error.stack)).not.toContain("from-isolated");
  }
});
