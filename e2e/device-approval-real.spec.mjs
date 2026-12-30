// SPDX-License-Identifier: AGPL-3.0-only
// A new phone signs in from the Internet to a real isolated server and is answered on a computer already signed in.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { hasTmux, root, startServer } from "../apps/server/test-support/real-server.js";

const PASSWORD = "motdepasse-test-1";
const NET = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
test.skip(!hasTmux, "tmux missing");
test.setTimeout(240_000);

let server, base, cleanups;
test.beforeEach(async () => {
  cleanups = [];
  server = await startServer({ after: (fn) => cleanups.push(fn) }, { env: { NODE_ENV: "production" } });
  base = `https://127.0.0.1:${server.port}`;
});
test.afterEach(async () => { for (const cleanup of cleanups) await cleanup(); });

async function open(browser, { width, isRemote = false, theme = "dark" }) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-US", colorScheme: theme, viewport: { width, height: width < 500 ? 844 : 800 }, serviceWorkers: "block", ...(isRemote ? { extraHTTPHeaders: NET } : {}) });
  return context.newPage();
}
async function atHome(browser, identifier, width) {
  const page = await open(browser, { width });
  expect((await page.context().request.post(`${base}/api/auth`, { data: { identifier, password: PASSWORD } })).ok()).toBe(true);
  await page.goto(base);
  await expect(page.locator(".content")).toBeVisible({ timeout: 30_000 });
  return page;
}
async function signIn(page, password = PASSWORD) {
  await page.goto(base);
  await page.locator("#login-identifier").fill("sam");
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Allow this sign-in on another device" })).toBeVisible();
}
const card = (page) => page.getByRole("dialog", { name: "Allow this device to sign in?" });
const code = (page) => page.locator(".nyapv-code").innerText();
const facts = (page) => page.locator(".nyapv-facts dd").allInnerTexts();

test("both screens show the same code; Allow signs the phone in; It was not me signs it out", async ({ browser }) => {
  const computer = await atHome(browser, "sam", 1280);
  const phone = await open(browser, { width: 390, isRemote: true });
  await signIn(phone);
  await expect(card(computer)).toBeVisible();
  expect(await code(phone)).toBe(await code(computer));
  expect((await facts(phone)).slice(0, 2)).toEqual((await facts(computer)).slice(0, 2));
  await phone.getByText("Nothing on your other devices?").click();
  expect(await auditUi(phone, { scope: ".nyauth" })).toEqual([]);
  expect(await auditUi(computer, { scope: ".nyapv" })).toEqual([]);
  await phone.screenshot({ path: shotPath("waiting-390.png"), fullPage: true });
  await computer.screenshot({ path: shotPath("approval-1280.png") });
  await computer.setViewportSize({ width: 390, height: 844 });
  expect(await auditUi(computer, { scope: ".nyapv" })).toEqual([]);
  await computer.screenshot({ path: shotPath("approval-390.png") });
  await computer.setViewportSize({ width: 1280, height: 800 });
  await phone.setViewportSize({ width: 1280, height: 800 });
  expect(await auditUi(phone, { scope: ".nyauth" })).toEqual([]);
  await phone.screenshot({ path: shotPath("waiting-1280.png") });
  await phone.setViewportSize({ width: 390, height: 844 });

  const shown = await code(phone);
  await phone.reload();
  expect(await code(phone), "a page loaded again keeps its request").toBe(shown);
  await card(computer).getByRole("button", { name: "Allow" }).click();
  await expect(card(computer)).toBeHidden();
  await expect(phone.locator(".content")).toBeVisible({ timeout: 30_000 });

  await computer.goto(`${base}/?view=settings&section=compte`);
  const row = computer.locator(".nymy-list li", { hasText: "203.0.113.x" });
  await expect(row).toHaveCount(1);
  expect(await auditUi(computer, { scope: ".nymy-list" })).toEqual([]);
  await row.scrollIntoViewIfNeeded();
  await computer.screenshot({ path: shotPath("devices-1280.png") });
  await computer.setViewportSize({ width: 390, height: 844 });
  await row.scrollIntoViewIfNeeded();
  expect(await auditUi(computer, { scope: ".nymy-list" })).toEqual([]);
  await computer.screenshot({ path: shotPath("devices-390.png") });
  await row.getByRole("button", { name: "It was not me" }).click();
  await row.getByRole("button", { name: "Sign it out?" }).click();
  await expect(computer.getByText("This device is signed out and must be allowed again.")).toBeVisible();
  await expect(row).toHaveCount(0);
  await phone.reload();
  await expect(phone.locator("#login-password")).toBeVisible({ timeout: 30_000 });
});

test("Refuse offers a new password, and the refused phone learns nothing", async ({ browser }) => {
  const computer = await atHome(browser, "sam", 1280);
  const phone = await open(browser, { width: 390, isRemote: true, theme: "light" });
  await signIn(phone);
  const stranger = await open(browser, { width: 390, isRemote: true, theme: "light" });
  await signIn(stranger, "not-the-password");
  await card(computer).getByRole("button", { name: "Refuse" }).click();
  const refused = computer.getByRole("dialog", { name: "Sign-in refused" });
  await expect(refused).toBeVisible();
  expect(await auditUi(computer, { scope: ".nyapv" })).toEqual([]);
  await computer.screenshot({ path: shotPath("refused-1280.png") });
  await phone.waitForTimeout(4000);
  const words = async (page) => (await page.locator(".nyauth-card").innerText()).replace(await code(page), "").replaceAll(await code(page), "").replace(/\d+:\d\d/, "");
  expect(await words(phone)).toBe(await words(stranger));
  await phone.screenshot({ path: shotPath("waiting-light-390.png") });
  await refused.getByRole("button", { name: "Change my password" }).click();
  await expect(computer.locator("#account-password")).toBeVisible();
});

test("a single sign-on comes back to the same waiting screen", async ({ browser }) => {
  const phone = await open(browser, { width: 390, isRemote: true });
  const waiting = { status: "approval", request: "x.1.y", code: "ABC DEF", device: "Safari · iPhone", address: "203.0.113.x", expiresAt: Date.now() + 600_000 };
  await phone.route("**/api/auth/device-approval", (route) => route.fulfill({ json: { status: "expired" } }));
  await phone.goto(`${base}/#device-approval=${encodeURIComponent(JSON.stringify(waiting))}`);
  expect(await code(phone)).toBe("ABC DEF");
  expect(new URL(phone.url()).hash).toBe("");
  await expect(phone.getByRole("heading", { name: "This request has ended" })).toBeVisible();
  expect(await auditUi(phone, { scope: ".nyauth" })).toEqual([]);
  await phone.screenshot({ path: shotPath("expired-390.png") });
  await phone.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(phone.locator("#login-password")).toBeVisible();
});

test("turning the approval off says the risk and asks for the password", async ({ browser }) => {
  expect((await server.alex("POST", "/api/profiles/alex/password", { json: { password: PASSWORD } })).status).toBe(200);
  for (const width of [1280, 390]) {
    const page = await atHome(browser, "alex", width);
    await page.goto(`${base}/?view=admin&section=exterieur`);
    const toggle = page.getByRole("switch", { name: "Approve new devices from the Internet" });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.scrollIntoViewIfNeeded();
    expect(await auditUi(page, { scope: ".nyadm-card:has([role=switch])" })).toEqual([]);
    await page.screenshot({ path: shotPath(`setting-${width}.png`) });
    await toggle.click();
    const ask = page.getByRole("dialog", { name: "Stop approving new devices?" });
    await expect(ask).toContainText("without your approval");
    await ask.getByLabel("Confirm your password").fill("wrong");
    await ask.getByRole("button", { name: "Turn off" }).click();
    await expect(ask.getByRole("alert")).toBeVisible();
    expect(await auditUi(page, { scope: ".ny-modal-layer" })).toEqual([]);
    await page.screenshot({ path: shotPath(`turn-off-${width}.png`) });
    await ask.getByLabel("Confirm your password").fill(PASSWORD);
    await ask.getByRole("button", { name: "Turn off" }).click();
    await expect(ask).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  }
});

test("a visitor from the Internet cannot read the exact version, a signed-in person can", async ({ browser }) => {
  const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  const visitor = await open(browser, { width: 1280, isRemote: true });
  const texts = [];
  visitor.on("response", (response) => { if (response.url().startsWith(base)) texts.push(response.text().then((text) => [response.url(), text], () => null)); });
  await visitor.goto(base);
  await expect(visitor.locator("#login-password")).toBeVisible();
  const seen = (await Promise.all(texts)).filter(Boolean);
  expect(seen.length).toBeGreaterThan(3);
  expect(seen.filter(([, text]) => text.includes(version)).map(([url]) => url)).toEqual([]);
  expect((await visitor.context().request.get(`${base}/ui-manifest.json`)).status()).toBe(404);
  const computer = await atHome(browser, "alex", 1280);
  await computer.goto(`${base}/?view=admin`);
  await expect(computer.getByText(version).first()).toBeVisible();
});
