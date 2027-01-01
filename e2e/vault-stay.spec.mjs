// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { test, expect } from "@playwright/test";
import { vaultRoutes } from "../apps/server/routes/vault.js";
import { VaultService } from "../apps/server/vault.js";
import { VaultBackup } from "../apps/server/vault-transfer/backup.js";
import { VaultTransfer } from "../apps/server/vault-transfer/service.js";
import { mockApi, reply } from "./helpers/api-mock.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const PASSWORD = "a made up master password";
const PROJECTS = [{ id: "p1", name: "Atlas", password: PASSWORD }, { id: "p2", name: "Borealis", password: PASSWORD }, { id: "p3", name: "Cirrus", password: "another made up one" }, { id: "p4", name: "Private", password: PASSWORD, isApart: true }];
let closing = [];
test.afterEach(async ({ page }) => {
  // A request still on its way must not find the server closed.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  for (const close of closing.reverse()) await close();
  closing = [];
});

/** The Vault tab of Atlas in front of the real vault routes, on four made-up vaults. */
async function openTab(page, { theme = "noyau", width = 1280 } = {}) {
  await page.setViewportSize({ width, height: 844 });
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-stay-e2e-"));
  const vault = new VaultService({ dataDir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const app = express().use(express.json()).use((request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(vaultRoutes({ vault, backup: new VaultBackup({ vault }), transfer: new VaultTransfer({ vault }), ownerAccess: { requireOwner: (request) => request.params.id, ownedProjects: () => PROJECTS } }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  closing.push(() => fs.rm(dataDir, { recursive: true, force: true }), () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  for (const project of PROJECTS) {
    const { token } = await vault.setup(`project-${project.id}`, project.password);
    if (project.isApart) await vault.updateStay(`project-${project.id}`, token, { isApart: true });
    vault.lock(`project-${project.id}`);
  }

  await mockApi(page, { profile: { id: "owner", name: "Alex", theme, primary: true, hasPassword: true }, projects: PROJECTS.map(({ id, name }) => ({ id, name, cwd: "/test" })), respond: async (pathname, route, url) => {
    if (pathname === "/api/todos") return { todos: [] };
    if (!/^\/api\/projects\/p\d\/vault/.test(pathname)) return undefined;
    const request = route.request();
    const headers = { "content-type": "application/json", ...(request.headers()["x-noyau-vault"] ? { "x-noyau-vault": request.headers()["x-noyau-vault"] } : {}) };
    const answer = await fetch(`http://127.0.0.1:${server.address().port}${pathname}${url.search}`, { method: request.method(), headers, body: request.postData() ?? undefined });
    return reply(answer.status, await answer.json());
  } });
  await page.goto("/?view=projects&project=p1&tab=vault");
  return { vault };
}

test("after a reload the page says the vaults are still open, and locks them without the password", async ({ page }) => {
  const { vault } = await openTab(page);
  const lockScreen = page.locator("form.vault-lock");
  await lockScreen.getByRole("radio", { name: "Until restart" }).click();
  await lockScreen.getByPlaceholder("Master password").fill(PASSWORD);
  await lockScreen.getByRole("button", { name: "Unlock", exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Open until restart" })).toBeVisible();
  await page.reload();
  await expect(lockScreen).toContainText("Open for your agents until Noyau restarts");
  await lockScreen.getByRole("button", { name: /^Lock (now|all)$/ }).click();
  await expect(lockScreen).not.toContainText("Open for your agents");
  expect(vault.session("project-p1")).toBeNull();
});
