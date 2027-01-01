// SPDX-License-Identifier: AGPL-3.0-only
// A new phone signs in from the Internet to a real isolated server and is answered on a computer already signed in.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { hasTmux, startServer } from "../apps/server/test-support/real-server.js";

test.skip(!hasTmux, "tmux missing");

const PASSWORD = "motdepasse-test-1";
const NET = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
test.setTimeout(240_000);
test.use({ actionTimeout: 15_000 });

let server, base, cleanups;
test.beforeEach(async () => {
  cleanups = [];
  server = await startServer({ after: (fn) => cleanups.push(fn) }, { env: { NODE_ENV: "production" } });
  base = `https://127.0.0.1:${server.port}`;
});
test.afterEach(async () => { for (const cleanup of cleanups) await cleanup(); });

async function open(browser, { width, isRemote = false }) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-US", viewport: { width, height: width < 500 ? 844 : 800 }, serviceWorkers: "block", ...(isRemote ? { extraHTTPHeaders: NET } : {}) });
  return context.newPage();
}
/**
 * Audits and captures one state at both widths, in both themes. Soft, so that one run shows every finding.
 * `reopen` brings the state back after a change of width: settings are another page on a phone, which closes their dialogs.
 */
async function look(page, name, scope, reopen = async () => {}) {
  const before = page.viewportSize();
  const resize = async (width) => { await page.setViewportSize({ width, height: width < 500 ? 844 : 800 }); await reopen(); };
  for (const width of [1280, 390]) {
    await resize(width);
    await page.locator(scope).first().scrollIntoViewIfNeeded();
    for (const theme of ["dark", "light"]) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme === "dark" ? "noyau" : "light");
      await page.waitForTimeout(300);
      expect.soft(await auditUi(page, { scope }), `${name} ${width} ${theme}`).toEqual([]);
      await page.screenshot({ path: shotPath(`${name}-${width}-${theme}.png`) });
    }
    await expect(page.getByText("This screen crashed.")).toHaveCount(0);
    await page.evaluate(() => { document.documentElement.dataset.theme = "noyau"; });
  }
  await resize(before.width);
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
  await look(phone, "waiting", ".nyauth");
  await phone.getByText("Nothing on your other devices?").click();
  await look(phone, "waiting-help", ".nyauth");
  await look(computer, "approval", ".nyapv");

  const shown = await code(phone);
  await phone.reload();
  expect(await code(phone), "a page loaded again keeps its request").toBe(shown);
  await card(computer).getByRole("button", { name: "Allow" }).click();
  await expect(card(computer)).toBeHidden();
  await expect(phone.locator(".content")).toBeVisible({ timeout: 30_000 });

  const openAccount = async () => { await computer.goto(`${base}/?view=settings&section=compte`); await expect(computer.locator(".nymy-list li").first()).toBeVisible(); };
  await openAccount();
  const row = computer.locator(".nymy-list li", { hasText: "203.0.113.x" });
  await expect(row).toHaveCount(1);
  await look(computer, "devices", ".nymy-list", openAccount);
  await computer.setViewportSize({ width: 390, height: 844 });
  await openAccount();
  expect(await computer.locator(".nymy-list small").evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth).length), "address and activity are not cut on a phone").toBe(0);
  await computer.setViewportSize({ width: 1280, height: 800 });
  await openAccount();
  await row.getByRole("button", { name: "It was not me" }).click();
  await row.getByRole("button", { name: "Sign it out?" }).click();
  await expect(computer.getByText("This device is signed out and must be allowed again.")).toBeVisible();
  await expect(row).toHaveCount(0);
  await phone.reload();
  await expect(phone.locator("#login-password")).toBeVisible({ timeout: 30_000 });

  expect((await computer.context().request.post(`${base}/api/auth/sessions/sign-out-others`, { headers: { origin: base }, data: { password: PASSWORD } })).ok()).toBe(true);
  await computer.reload();
  await expect(computer.locator(".nymy-list li")).toHaveCount(1);
  await look(computer, "devices-none", ".nymy-list", openAccount);
});

test("Refuse offers a new password, and the refused phone learns nothing", async ({ browser }) => {
  const computer = await atHome(browser, "sam", 1280);
  const phone = await open(browser, { width: 390, isRemote: true });
  await signIn(phone);
  const stranger = await open(browser, { width: 390, isRemote: true });
  await signIn(stranger, "not-the-password");
  await card(computer).getByRole("button", { name: "Refuse" }).click();
  const refused = computer.getByRole("dialog", { name: "Sign-in refused" });
  await expect(refused).toBeVisible();
  await look(computer, "refused", ".nyapv");
  await phone.waitForTimeout(4000);
  const words = async (page) => (await page.locator(".nyauth-card").innerText()).replace(await code(page), "").replaceAll(await code(page), "").replace(/\d+:\d\d/, "");
  expect(await words(phone)).toBe(await words(stranger));
  await refused.getByRole("button", { name: "Change my password" }).click();
  await expect(computer.locator("#account-password")).toBeVisible();
});
