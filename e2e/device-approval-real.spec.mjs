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

test("after a single sign-on the server hands the request over; a link cannot open the waiting screen", async ({ browser }) => {
  const waiting = { status: "approval", request: "x.1.y", code: "ABC DEF", device: "Safari · iPhone", address: "203.0.113.x", expiresAt: Date.now() + 600_000 };
  const victim = await open(browser, { width: 390, isRemote: true });
  await victim.goto(`${base}/#device-approval=${encodeURIComponent(JSON.stringify(waiting))}`);
  await expect(victim.locator("#login-password")).toBeVisible();
  await expect(victim.locator(".nyapv-code")).toHaveCount(0);

  const phone = await open(browser, { width: 390, isRemote: true });
  await phone.context().addCookies([{ name: "__Host-noyau_waiting", value: encodeURIComponent(JSON.stringify(waiting)), domain: "127.0.0.1", path: "/", secure: true, httpOnly: true, sameSite: "Strict" }]);
  await phone.route("**/api/auth/device-approval", (route) => route.fulfill({ json: { status: "expired" } }));
  await phone.goto(base);
  expect(await code(phone)).toBe("ABC DEF");
  expect((await phone.context().cookies()).filter(({ name }) => name === "__Host-noyau_waiting")).toEqual([]);
  await expect(phone.getByRole("heading", { name: "This request has ended" })).toBeVisible();
  await look(phone, "expired", ".nyauth");
  await phone.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(phone.locator("#login-password")).toBeVisible();
});

test("a new device must give the password to remove an older one, and cannot remove the one that allowed it", async ({ browser }) => {
  const computer = await atHome(browser, "sam", 1280);
  const phone = await open(browser, { width: 390, isRemote: true });
  await signIn(phone);
  await card(computer).getByRole("button", { name: "Allow" }).click();
  await expect(phone.locator(".content")).toBeVisible({ timeout: 30_000 });
  const row = (pattern) => phone.locator(".nymy-list li").filter({ hasText: pattern });
  // The session the test server opened for Sam is older than both devices and has no browser name.
  const older = row("Unknown"), allowing = row(/Chrome.*127\.0\.0\.x/s);
  const close = async (item) => { for (const name of ["Sign out", "Sign it out?"]) await item.getByRole("button", { name, exact: true }).click(); };
  await phone.goto(`${base}/?view=settings&section=compte`);
  await close(allowing);
  await expect(phone.getByRole("alert").filter({ hasText: "cannot sign out the device that allowed it" })).toBeVisible();
  const ask = phone.getByRole("dialog", { name: "Confirm it is you" });
  const askAgain = async () => { await phone.goto(`${base}/?view=settings&section=compte`); await close(older); await expect(ask).toBeVisible(); };
  await askAgain();
  await look(phone, "confirm", ".ny-modal-layer", askAgain);
  await ask.getByLabel("Confirm your password").fill(PASSWORD);
  await ask.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(ask).toBeHidden();
  expect((await server.sam("GET", "/api/auth/session")).status).toBe(401);
  await computer.reload();
  await expect(computer.locator(".content")).toBeVisible({ timeout: 30_000 });
});

test("turning the approval off says the risk and asks for the password", async ({ browser }) => {
  expect((await server.alex("POST", "/api/profiles/alex/password", { json: { password: PASSWORD } })).status).toBe(200);
  const page = await atHome(browser, "alex", 1280);
  const toggle = page.getByRole("switch", { name: "Approve new devices from the Internet" });
  const ask = page.getByRole("dialog", { name: "Stop approving new devices?" });
  const openSetting = async () => { await page.goto(`${base}/?view=admin&section=exterieur`); await expect(toggle).toHaveAttribute("aria-checked", "true"); };
  const askWrong = async () => {
    await openSetting();
    await toggle.click();
    await expect(ask).toContainText("without your approval");
    await ask.getByLabel("Confirm your password").fill("wrong");
    await ask.getByRole("button", { name: "Turn off" }).click();
    await expect(ask.getByRole("alert")).toBeVisible();
  };
  await openSetting();
  await look(page, "setting", ".nyadm-card:has([role=switch][aria-label='Approve new devices from the Internet'])", openSetting);
  await look(page, "turn-off", ".ny-modal-layer", askWrong);
  await ask.getByLabel("Confirm your password").fill(PASSWORD);
  await ask.getByRole("button", { name: "Turn off" }).click();
  await expect(ask).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
});

test("a visitor from the Internet cannot read the exact version, a signed-in person can", async ({ browser }) => {
  expect((await server.alex("POST", "/api/profiles/alex/password", { json: { password: PASSWORD } })).status).toBe(200);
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
