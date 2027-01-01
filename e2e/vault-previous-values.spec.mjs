// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { test, expect } from "@playwright/test";
import { vaultRoutes } from "../apps/server/routes/vault.js";
import { VaultService } from "../apps/server/vault.js";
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

for (const theme of ["noyau"]) for (const width of [1280]) {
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

test("removing one value of an entry keeps the others", async ({ page }) => {
  const opened = await openVault(page, { fill: ({ vault, scope, token }) => vault.save(scope, token, { service: "Mailer", values: { "api key": "made-up-key", webhook: "made-up-hook", password: "made-up-password" } }) });
  await opened.card("Mailer").getByRole("button", { name: "Edit", exact: true }).click();
  const rows = page.locator(".vault-editor-secret");
  const nameOf = (index) => rows.nth(index).locator("input").first();
  await expect(rows).toHaveCount(3);
  await expect(nameOf(1)).toHaveValue("webhook");
  await rows.nth(1).getByTitle("Remove").click();
  await expect(rows).toHaveCount(2);
  await expect(nameOf(0)).toHaveValue("api key");
  await expect(nameOf(1)).toHaveValue("password");
  await page.locator(".vault-editor").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".vault-editor")).toHaveCount(0);
  const { token, entries } = await values(opened);
  const mailer = entries.find((entry) => entry.service === "Mailer");
  expect(mailer.secrets.map((secret) => secret.name)).toEqual(["api key", "password"]);
  for (const [name, value] of [["api key", "made-up-key"], ["password", "made-up-password"]]) expect((await opened.vault.reveal(opened.scope, token, mailer.id, name)).value).toBe(value);
});
