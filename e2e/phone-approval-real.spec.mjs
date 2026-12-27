// SPDX-License-Identifier: AGPL-3.0-only
// A phone asks a real isolated server: the request shows on every signed-in page and is answered there.
import crypto from "node:crypto";
import https from "node:https";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { hasTmux, startServer } from "../apps/server/test-support/real-server.js";
import { beginPairing, cancelPairing, pollPairing } from "../packages/shared/wifi-pairing-phone.js";

test.skip(!hasTmux, "tmux missing");
test.setTimeout(240_000);

let server, cleanups;
test.beforeEach(async () => { cleanups = []; server = await startServer({ after: (fn) => cleanups.push(fn) }, { env: { NODE_ENV: "production", NOYAU_TEST_PAIRING_LOOPBACK: "1" } }); });
test.afterEach(async () => { for (const cleanup of cleanups) await cleanup(); });

// The phone: the real protocol, the certificate key measured by the client. Each loopback address counts as one phone.
function phone(address) {
  return (path, json) => new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(json));
    const request = https.request({ host: "127.0.0.1", port: server.port, localAddress: address, method: "POST", path, agent: false, rejectUnauthorized: false, headers: { "content-type": "application/json", "content-length": body.length } }, (response) => {
      const der = response.socket.getPeerX509Certificate().publicKey.export({ type: "spki", format: "der" });
      const spki = crypto.createHash("sha256").update(der).digest("base64");
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => { let parsed = null; try { parsed = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* no body */ } resolve({ status: response.statusCode, body: parsed, spki }); });
    });
    request.on("error", reject);
    request.end(body);
  });
}
const ask = (address, device = "iPhone test") => beginPairing({ call: phone(address), device });
const poll = (address, pairing) => pollPairing({ call: phone(address), pairing });
const last = (pairing) => pairing.code.slice(-3);
const wrong = (pairing) => String((Number(last(pairing)) + 1) % 1000).padStart(3, "0");
const digits = (page) => popup(page).getByLabel("Type the last 3 digits shown on the phone");

async function signedIn(browser, profileId, width) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-US", viewport: { width, height: width < 500 ? 844 : 800 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const base = `https://127.0.0.1:${server.port}`;
  if (profileId === "alex") await context.request.post(`${base}/api/auth`, { data: { token: server.master } });
  else expect((await context.request.post(`${base}/api/auth`, { data: { profileId, password: "motdepasse-test-1" } })).ok()).toBe(true);
  await page.goto(base);
  await expect(page.locator(".content")).toBeVisible({ timeout: 30_000 });
  return page;
}
const popup = (page) => page.getByRole("dialog", { name: "Allow this phone?" });

test("two signed-in pages show the request without its code; typing the digits signs the phone into that account", async ({ browser }) => {
  const desktop = await signedIn(browser, "sam", 1280);
  const mobile = await signedIn(browser, "kim", 390);
  // Someone is writing: what they go on typing neither answers the phone nor changes their text.
  await desktop.evaluate(() => { const field = document.createElement("textarea"); field.id = "typing"; document.querySelector(".content").prepend(field); field.focus(); });
  const pairing = await ask("127.0.0.2");
  for (const [page, name] of [[desktop, "Sam"], [mobile, "Kim"]]) {
    await expect(popup(page)).toContainText("iPhone test");
    await expect(popup(page)).toContainText(`It will sign in as ${name}`);
    await expect(popup(page)).not.toContainText(last(pairing));
    await expect(digits(page)).toBeEnabled();
    await (page === desktop ? expect(digits(page)).not.toBeFocused() : expect(digits(page)).toBeFocused());
    expect(await auditUi(page, { scope: ".phone-approval" })).toEqual([]);
  }
  await desktop.keyboard.type("2026");
  await expect(digits(desktop)).toHaveValue("");
  await expect(popup(desktop)).toBeVisible();
  await desktop.locator("#typing").evaluate((field) => field.remove());
  for (const page of [desktop, mobile]) await page.screenshot({ path: shotPath(`real-popup-${page.viewportSize().width}.png`) });
  await digits(mobile).pressSequentially(last(pairing));
  await expect(popup(mobile)).toBeHidden();
  await expect(popup(desktop)).toBeHidden();
  const answer = await poll("127.0.0.2", pairing);
  expect([answer.state, answer.profile.id]).toEqual(["approved", "kim"]);
  const session = await server.anyone(answer.token)("GET", "/api/auth/session");
  expect(session.data.profile.name).toBe("Kim");
});

test("wrong digits refuse the request and pause new ones until Connect a phone is opened", async ({ browser }) => {
  const page = await signedIn(browser, "sam", 390);
  const first = await ask("127.0.0.2");
  await expect(digits(page)).toBeEnabled();
  await digits(page).pressSequentially(wrong(first));
  const notice = page.getByRole("dialog", { name: "Request refused" });
  await expect(notice).toContainText("Connect a phone");
  expect(await auditUi(page, { scope: ".phone-approval" })).toEqual([]);
  await page.screenshot({ path: shotPath("real-refused-390.png") });
  expect((await poll("127.0.0.2", first)).state).toBe("refused");
  await expect(ask("127.0.0.3")).rejects.toMatchObject({ code: "paused" });
  expect((await server.sam("POST", "/api/pairing/resume")).status).toBe(200);
  await ask("127.0.0.3");
});

test("a second request waits; Not my phone refuses and blocks that address", async ({ browser }) => {
  const page = await signedIn(browser, "sam", 1280);
  const first = await ask("127.0.0.2");
  await expect(popup(page)).toBeVisible();
  for (const address of ["127.0.0.3", "127.0.0.2"]) await expect(ask(address)).rejects.toMatchObject({ code: "busy" });
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await popup(page).getByRole("button", { name: "Not my phone" }).click();
  await expect(popup(page)).toBeHidden();
  expect((await poll("127.0.0.2", first)).state).toBe("refused");
  await expect(ask("127.0.0.3")).rejects.toMatchObject({ code: "paused" });
  await server.sam("POST", "/api/pairing/resume");
  await expect(ask("127.0.0.2")).rejects.toMatchObject({ status: 429 });
});

test("reveal, cancel, new request: refused", async () => {
  const pairing = await ask("127.0.0.2");
  expect((await cancelPairing({ call: phone("127.0.0.2"), pairing })).paused).toBe(true);
  await expect(ask("127.0.0.3")).rejects.toMatchObject({ code: "paused" });
});

// A wide screen mounts every Settings section, hidden: only seeing "Connect a phone" lifts the pause.
test("Settings opened on another section leaves the pause; showing Connect a phone lifts it", async ({ browser }) => {
  const page = await signedIn(browser, "sam", 1280);
  const pairing = await ask("127.0.0.2");
  await cancelPairing({ call: phone("127.0.0.2"), pairing });
  const paused = async () => (await server.sam("GET", "/api/pairing/request")).data.paused;
  const base = `https://127.0.0.1:${server.port}`;
  await page.goto(`${base}/?view=settings&section=chrome`);
  await expect(page.getByTestId("connect-phone")).toBeAttached();
  await expect(page.getByTestId("connect-phone")).toBeHidden();
  // Longer than the block takes to load its status and, if it wrongly did, to lift the pause.
  await page.waitForTimeout(1500);
  expect(await paused()).toBe(true);
  await page.goto(`${base}/?view=settings&section=compte`);
  await expect(page.getByTestId("connect-phone")).toBeAttached();
  await page.getByTestId("connect-phone").scrollIntoViewIfNeeded();
  await expect.poll(paused).toBe(false);
});

test("the sixth request from one address in ten minutes is rate limited", async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const pairing = await ask("127.0.0.4");
    await cancelPairing({ call: phone("127.0.0.4"), pairing });
    await server.sam("POST", "/api/pairing/resume");
  }
  await expect(ask("127.0.0.4")).rejects.toMatchObject({ code: "rate-limited", status: 429 });
});

test("only an administrator switches pairing off, and nothing then reaches the pages", async ({ browser }) => {
  const admin = await signedIn(browser, "alex", 1280);
  expect((await server.sam("PUT", "/api/pairing/settings", { json: { pairing: false } })).status).toBe(403);
  const pairing = await ask("127.0.0.5");
  await expect(popup(admin)).toBeVisible();
  expect((await server.alex("PUT", "/api/pairing/settings", { json: { pairing: false } })).status).toBe(200);
  await expect(popup(admin)).toBeHidden();
  await expect(ask("127.0.0.6")).rejects.toMatchObject({ code: "pairing-disabled" });
  expect((await poll("127.0.0.5", pairing)).state).not.toBe("approved");
});

// Two real minutes: run with VERIFY_EXPIRY=1, the rule itself is covered by wifi-pairing.test.js.
test("an unanswered request expires: the popup leaves and it can no longer be allowed", async ({ browser }) => {
  test.skip(!process.env.VERIFY_EXPIRY, "waits for the two-minute expiry");
  const page = await signedIn(browser, "sam", 1280);
  const pairing = await ask("127.0.0.7");
  await expect(popup(page)).toBeVisible();
  const { id } = (await server.sam("GET", "/api/pairing/request")).data.request;
  await expect(popup(page)).toBeHidden({ timeout: 135_000 });
  expect((await server.sam("POST", "/api/pairing/decide", { json: { pairingId: id, approve: true, digits: last(pairing) } })).status).toBe(404);
  await expect(ask("127.0.0.8")).rejects.toMatchObject({ code: "paused" });
  expect((await poll("127.0.0.7", pairing)).state).toBe("expired");
});
