// SPDX-License-Identifier: AGPL-3.0-only
// A phone asks a real isolated server: the request shows on every signed-in page and is answered there.
import crypto from "node:crypto";
import https from "node:https";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { hasTmux, startServer } from "../apps/server/test-support/real-server.js";
import { beginPairing, pollPairing } from "../packages/shared/wifi-pairing-phone.js";

test.skip(!hasTmux, "tmux missing");
test.setTimeout(240_000);

let server, cleanups;
test.beforeEach(async () => { cleanups = []; server = await startServer({ after: (fn) => cleanups.push(fn) }, { env: { NODE_ENV: "production" } }); });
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
const spaced = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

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

test("two signed-in pages show the same code; Allow signs the phone into that account and closes both", async ({ browser }) => {
  const desktop = await signedIn(browser, "sam", 1280);
  const mobile = await signedIn(browser, "kim", 390);
  const pairing = await ask("127.0.0.2");
  for (const page of [desktop, mobile]) {
    await expect(popup(page)).toContainText(spaced(pairing.code));
    await expect(popup(page)).toContainText("iPhone test");
    await expect(popup(page).getByRole("button", { name: "Allow", exact: true })).toBeEnabled();
    expect(await auditUi(page, { scope: ".phone-approval" })).toEqual([]);
    await page.screenshot({ path: shotPath(`real-popup-${page.viewportSize().width}.png`) });
  }
  await popup(mobile).getByRole("button", { name: "Allow", exact: true }).click();
  await expect(popup(mobile)).toBeHidden();
  await expect(popup(desktop)).toBeHidden();
  const answer = await poll("127.0.0.2", pairing);
  expect([answer.state, answer.profile.id]).toEqual(["approved", "kim"]);
  const session = await server.anyone(answer.token)("GET", "/api/auth/session");
  expect(session.data.profile.name).toBe("Kim");
});

test("a second request: another phone waits, the same phone replaces its own; Deny refuses and quiets", async ({ browser }) => {
  const page = await signedIn(browser, "sam", 390);
  const first = await ask("127.0.0.2");
  await expect(popup(page)).toContainText(spaced(first.code));
  await expect(ask("127.0.0.3")).rejects.toMatchObject({ code: "busy" });
  const again = await ask("127.0.0.2");
  await expect(popup(page)).toContainText(spaced(again.code));
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await popup(page).getByRole("button", { name: "Deny" }).click();
  await expect(popup(page)).toBeHidden();
  expect((await poll("127.0.0.2", again)).state).toBe("refused");
  await expect(ask("127.0.0.2")).rejects.toMatchObject({ status: 429 });
  await expect(ask("127.0.0.3")).rejects.toMatchObject({ code: "busy" });
});

test("the sixth request from one address in ten minutes is rate limited", async () => {
  for (let attempt = 0; attempt < 5; attempt++) await ask("127.0.0.4");
  await expect(ask("127.0.0.4")).rejects.toMatchObject({ code: "rate-limited", status: 429 });
});

test("only an administrator switches pairing off, and nothing then reaches the pages", async ({ browser }) => {
  const admin = await signedIn(browser, "alex", 1280);
  expect((await server.sam("PUT", "/api/pairing/settings", { json: { pairing: false } })).status).toBe(403);
  const pairing = await ask("127.0.0.5");
  await expect(popup(admin)).toContainText(spaced(pairing.code));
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
  await expect(popup(page)).toContainText(spaced(pairing.code));
  const { id } = (await server.sam("GET", "/api/pairing/request")).data.request;
  await expect(popup(page)).toBeHidden({ timeout: 135_000 });
  expect((await server.sam("POST", "/api/pairing/decide", { json: { pairingId: id, approve: true } })).status).toBe(404);
  expect((await poll("127.0.0.7", pairing)).state).toBe("expired");
});
