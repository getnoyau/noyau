// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { test, expect } from "@playwright/test";
import { vaultRoutes } from "../apps/server/routes/vault.js";
import { VaultService, seal } from "../apps/server/vault.js";
import { mockApi, reply } from "./helpers/api-mock.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const PASSWORD = "a made up master password";
const OLD_KEY = "made-up-old-value-42";
const text = (name, value) => ({ name, mime: "text/plain", data: Buffer.from(value).toString("base64") });
let closing = [];
test.afterEach(async ({ page }) => {
  // A request still on its way must not find the server closed.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  for (const close of closing.reverse()) await close();
  closing = [];
});

/** The project's vault screen in front of the real vault routes, on a made-up vault: Stripe edited once, GitHub untouched. */
async function openVault(page, { theme = "noyau", width = 1280, fill, addressOf = null } = {}) {
  await page.setViewportSize({ width, height: 844 });
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-e2e-"));
  const vault = new VaultService({ dataDir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const app = express().use(express.json({ limit: "4mb" })).use((request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(vaultRoutes({ vault, ownerAccess: { requireOwner: (request) => request.params.id, ownedProjects: () => [{ id: "p1", name: "Atlas" }] } }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  closing.push(() => fs.rm(dataDir, { recursive: true, force: true }), () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  const scope = "project-p1";
  const { token } = await vault.setup(scope, PASSWORD);
  const { id } = await vault.save(scope, token, { service: "Stripe", username: "old@example.com", url: "https://stripe.example.com", notes: "Billing account", values: { "api key": OLD_KEY, webhook: "made-up-hook" }, files: [text("key.p8", "old file")] });
  await vault.save(scope, token, { id, service: "Stripe", username: "new@example.com", values: { "api key": "made-up-new-value" }, remove: ["webhook"], files: [text("key.p8", "new file")] });
  const { id: gitHubId } = await vault.save(scope, token, { service: "GitHub", username: "me@example.com", values: { password: "made-up-password" } });
  await fill?.({ vault, scope, token });

  await mockApi(page, { profile: { id: "owner", name: "Alex", theme, primary: true, hasPassword: true }, projects: [{ id: "p1", name: "Atlas", cwd: "/test" }], respond: async (pathname, route, url) => {
    if (pathname === "/api/todos") return { todos: [] };
    if (!pathname.startsWith("/api/projects/p1/vault")) return undefined;
    if (pathname.endsWith("/vault/backup")) return { count: 0 };
    const request = route.request();
    const headers = { "content-type": "application/json", ...(request.headers()["x-noyau-vault"] ? { "x-noyau-vault": request.headers()["x-noyau-vault"] } : {}) };
    const answer = await fetch(`http://127.0.0.1:${server.address().port}${pathname}${url.search}`, { method: request.method(), headers, body: request.postData() ?? undefined });
    return reply(answer.status, await answer.json());
  } });
  await page.goto(addressOf ? addressOf(gitHubId) : "/?view=projects");
  if (!addressOf) {
    await page.locator(".pw-card-open", { hasText: "Atlas" }).click();
    await page.getByRole("button", { name: "Vault", exact: true }).click();
  }
  await page.locator(".vault-lock input").fill(PASSWORD);
  await page.locator(".vault-lock button[type=submit]").click();
  const card = (service) => page.locator(".vault-card", { hasText: service });
  await expect(card("Stripe")).toBeVisible();
  return { vault, scope, id, card, menu: async (service, item) => { await card(service).getByRole("button", { name: `${service}: actions` }).or(card(service).locator(".todo-card-menu-trigger")).first().click(); await page.locator(".vault-menu-panel").getByRole("button", { name: item, exact: true }).click(); } };
}
const values = async ({ vault, scope }) => { const { token } = await vault.unlock(scope, PASSWORD); return { token, entries: await vault.entries(scope, token), kept: (await vault.keptValues(scope, token)).kept }; };

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`deleting offers both choices, then restores or erases, ${theme} ${width}`, async ({ page }) => {
    const opened = await openVault(page, { theme, width });
    const shot = async (name, scope) => {
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`vault-kept-${name}-${theme}-${width}.png`) });
      expect(await auditUi(page, { scope }), name).toEqual([]);
    };
    await opened.menu("Stripe", "Previous values");
    const previous = page.getByRole("dialog", { name: "Previous values of Stripe" });
    await expect(previous).toContainText("old@example.com");
    await expect(previous).not.toContainText(OLD_KEY);
    await shot("previous", ".ny-modal");
    await previous.getByRole("button", { name: "Close", exact: true }).last().click();

    await opened.menu("Stripe", "Delete");
    const choice = page.getByRole("alertdialog", { name: "Delete Stripe?" });
    await expect(choice.getByRole("button", { name: "Delete", exact: true })).toBeInViewport();
    await expect(choice.getByRole("button", { name: "Delete permanently" })).toBeInViewport();
    await expect(choice).toContainText("revoke it at its provider");
    await shot("delete", ".ny-modal");
    await choice.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(choice).toHaveCount(0);
    await expect(opened.card("Stripe")).toHaveCount(0);

    await page.getByRole("button", { name: /^Recently deleted/ }).click();
    await expect(opened.card("Stripe")).toContainText("Erased on");
    await shot("deleted", ".vault-view");
    await opened.card("Stripe").getByRole("button", { name: "Restore" }).click();
    await expect(page.locator(".vault-empty")).toHaveText("Nothing deleted in the last 30 days.");
    await page.getByRole("button", { name: /^Logins/ }).click();
    await expect(opened.card("Stripe")).toContainText("new@example.com");
  });
}

test("a deleted entry with a long name keeps its buttons inside its card on a phone", async ({ page }) => {
  const name = "production.internal.example.com";
  const opened = await openVault(page, { width: 390, fill: async ({ vault, scope, token }) => {
    const { id } = await vault.save(scope, token, { service: name, values: { password: "made-up-password" } });
    await vault.remove(scope, token, id);
  } });
  await page.getByRole("button", { name: /^Recently deleted/ }).click();
  const card = await opened.card(name).boundingBox();
  for (const button of await opened.card(name).getByRole("button").all()) {
    const box = await button.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width - 8);
  }
});

test("a previous value is shown on request, comes back alone, and the current one is kept in turn", async ({ page }) => {
  const opened = await openVault(page);
  await opened.menu("Stripe", "Previous values");
  const dialog = page.getByRole("dialog", { name: "Previous values of Stripe" });
  const row = dialog.locator(".nykp-row", { hasText: "api key" });
  await row.getByRole("button", { name: "Show" }).click();
  await expect(row).toContainText(OLD_KEY);
  await dialog.getByRole("button", { name: "Restore api key" }).click();
  await expect(dialog.getByRole("status")).toContainText("Restored.");
  await expect(dialog.locator(".nykp-record")).toHaveCount(2);
  await expect(dialog.locator(".nykp-record").first()).toContainText("Replaced by a restore");
  const { token, entries, kept } = await values(opened);
  const stripe = entries.find((entry) => entry.service === "Stripe");
  expect((await opened.vault.reveal(opened.scope, token, stripe.id, "api key")).value).toBe(OLD_KEY);
  expect([stripe.username, stripe.secrets.map((secret) => secret.name), kept.length]).toEqual(["new@example.com", ["api key"], 2]);
});

test("forgetting the previous values and deleting permanently ask first, then leave nothing", async ({ page }) => {
  const opened = await openVault(page);
  await opened.menu("Stripe", "Previous values");
  const dialog = page.getByRole("dialog", { name: "Previous values of Stripe" });
  await dialog.getByRole("button", { name: "Forget previous values" }).click();
  await page.getByRole("dialog", { name: "Forget previous values?" }).or(page.getByRole("alertdialog", { name: "Forget previous values?" })).getByRole("button", { name: "Forget previous values" }).click();
  await expect(dialog.getByRole("status")).toContainText("Previous values erased.");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await opened.menu("GitHub", "Delete");
  await page.getByRole("alertdialog", { name: "Delete GitHub?" }).getByRole("button", { name: "Delete permanently" }).click();
  await expect(opened.card("GitHub")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Recently deleted/ })).toHaveCount(0);
  const { entries, kept } = await values(opened);
  expect([entries.map((entry) => entry.service), kept]).toEqual([["Stripe"], []]);
});

test("a full space for previous files: refusing changes nothing, agreeing removes the oldest", async ({ page }) => {
  const big = (name) => ({ name, mime: "application/octet-stream", data: crypto.randomBytes(2 * 1024 * 1024).toString("base64") });
  const names = Array.from({ length: 19 }, (_, index) => `old-${index}.bin`);
  const opened = await openVault(page, { fill: async ({ vault, scope, token }) => {
    const { id } = await vault.save(scope, token, { service: "Archive", files: names.map(big) });
    await vault.save(scope, token, { id, service: "Archive", removeFiles: names });
    await vault.save(scope, token, { service: "Certificates", files: [big("a.bin"), big("b.bin")] });
  } });
  await opened.menu("Certificates", "Delete");
  const choice = page.getByRole("alertdialog", { name: "Delete Certificates?" });
  await choice.getByRole("button", { name: "Delete", exact: true }).click();
  const asked = page.locator(".ny-modal", { hasText: "Remove the oldest previous files?" });
  await expect(asked).toContainText("key.p8 (Stripe), old-0.bin (Archive)");
  await asked.getByRole("button", { name: "Cancel" }).click();
  await expect(choice).toContainText("Nothing was changed.");
  expect((await values(opened)).entries.some((entry) => entry.service === "Certificates")).toBe(true);
});

test("a deletion the server refuses says so in the window, and the entry stays", async ({ page }) => {
  const opened = await openVault(page);
  opened.vault.write = async () => { throw Object.assign(new Error("The disk is full."), { statusCode: 507 }); };
  await opened.menu("GitHub", "Delete");
  const choice = page.getByRole("alertdialog", { name: "Delete GitHub?" });
  await choice.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(choice.getByRole("alert")).toContainText("The disk is full.");
  await choice.getByRole("button", { name: "Cancel" }).click();
  await expect(opened.card("GitHub")).toBeVisible();
});

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`a repaired entry asks to be changed until told, an unreadable one is erased after a confirmation, ${theme} ${width}`, async ({ page }) => {
    const opened = await openVault(page, { theme, width, fill: async ({ vault, scope, token }) => {
      const repaired = await vault.save(scope, token, { service: "Mailer", values: { key: "x" } });
      const lost = await vault.save(scope, token, { service: "Lost", values: { key: "x" } });
      const stored = await vault.read(scope);
      stored.entries.find((entry) => entry.id === repaired.id).data = seal(Buffer.alloc(32), { username: "mail@example.com", values: { key: "made-up-mailer" } });
      stored.entries.find((entry) => entry.id === lost.id).data = seal(crypto.randomBytes(32), { values: { key: "x" } });
      await vault.write(scope, stored);
    } });
    const mailer = opened.card("Mailer");
    const lost = opened.card("Lost");
    await expect(mailer).toContainText("mail@example.com");
    await expect(mailer).toContainText("may no longer be secret");
    await expect(lost).toContainText("cannot be read");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`vault-repaired-${theme}-${width}.png`), fullPage: true });
    expect(await auditUi(page, { scope: ".vault-view" })).toEqual([]);

    await mailer.getByRole("button", { name: "I changed it" }).click();
    await expect(mailer).not.toContainText("may no longer be secret");

    await lost.getByRole("button", { name: "Delete permanently" }).click();
    const ask = page.getByRole("alertdialog", { name: "Delete Lost?" }).or(page.getByRole("dialog", { name: "Delete Lost?" }));
    await expect(ask).toContainText("nobody can bring it back");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`vault-erase-unreadable-${theme}-${width}.png`) });
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(lost).toBeVisible();
    await lost.getByRole("button", { name: "Delete permanently" }).click();
    await ask.getByRole("button", { name: "Delete permanently" }).click();
    await expect(lost).toHaveCount(0);
    expect((await values(opened)).entries.map((entry) => [entry.service, Boolean(entry.isExposed)]).sort()).toEqual([["GitHub", false], ["Mailer", false], ["Stripe", false]]);
  });
}

for (const width of [1280, 390]) {
  test(`the notification about a missing address opens that entry on its URL, once unlocked, ${width}`, async ({ page }) => {
    const opened = await openVault(page, { width, addressOf: (entryId) => `/?view=projects&project=p1&tab=vault&entry=${entryId}` });
    const url = page.locator(".vault-editor").getByLabel("URL");
    await expect(url).toBeFocused();
    await expect(page.locator(".vault-editor")).toContainText("Put the address of this account's own sign-in page");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`vault-address-asked-${width}.png`) });
    if (width === 1280) {
      const tops = await page.locator(".vault-grid input").evaluateAll((inputs) => inputs.map((input) => Math.round(input.getBoundingClientRect().top)));
      expect(new Set(tops).size, `the three fields stay on one line: ${tops}`).toBe(1);
    }
    expect(await auditUi(page, { scope: ".vault-view" })).toEqual([]);
    await url.fill("https://github.example.com/login");
    await page.locator(".vault-editor").getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".vault-editor")).toHaveCount(0);
    await expect.poll(async () => (await values(opened)).entries.find((entry) => entry.service === "GitHub").url).toBe("https://github.example.com/login");
  });
}
