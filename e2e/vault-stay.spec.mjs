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
  app.use(vaultRoutes({ vault, ownerAccess: { requireOwner: (request) => request.params.id, ownedProjects: () => PROJECTS } }));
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

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`one unlock opens the vaults with the same password for the time chosen, ${theme} ${width}`, async ({ page }) => {
    const { vault } = await openTab(page, { theme, width });
    const shot = async (name, scope) => {
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`vault-stay-${name}-${theme}-${width}.png`), fullPage: name !== "settings" });
      expect(await auditUi(page, { scope }), name).toEqual([]);
    };
    const lockScreen = page.locator("form.vault-lock");
    await expect(lockScreen.getByRole("radio", { name: "15 minutes" })).toHaveAttribute("aria-checked", "true");
    await lockScreen.getByRole("radio", { name: "Until restart" }).click();
    await lockScreen.getByRole("switch", { name: "Use this for all my vaults" }).click();
    await expect(lockScreen.getByRole("switch", { name: "Also open Private" })).toHaveAttribute("aria-checked", "false");
    await lockScreen.getByPlaceholder("Master password").fill(PASSWORD);
    await shot("locked", ".vault-lock");
    await lockScreen.getByRole("button", { name: "Unlock", exact: true }).click();

    const partial = page.getByTestId("vault-other-password");
    await expect(partial).toContainText("Cirrus");
    await shot("other-password", ".vault-lock");
    await partial.getByRole("button", { name: "Continue" }).click();
    expect(PROJECTS.map(({ id }) => vault.session(`project-${id}`)?.stay || null)).toEqual(["restart", "restart", null, null]);

    await page.getByRole("button", { name: "Open until restart" }).click();
    const dialog = page.getByRole("dialog", { name: "How long it stays open" });
    await dialog.getByRole("radio", { name: "8 hours" }).click();
    await shot("settings", ".ny-modal");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: /^Locks in [78]:/ })).toBeVisible();
    await shot("open", ".vault-toolbar");

    await page.getByRole("button", { name: "Lock all" }).click();
    await expect(lockScreen).toBeVisible();
    expect(PROJECTS.map(({ id }) => vault.session(`project-${id}`))).toEqual([null, null, null, null]);
  });
}

test("a duration edited into the file is not applied unless the person picks it", async ({ page }) => {
  const { vault } = await openTab(page);
  const stored = await vault.read("project-p1");
  await vault.write("project-p1", { ...stored, stayHint: "restart" });
  await page.reload();
  const lockScreen = page.locator("form.vault-lock");
  await expect(lockScreen.getByRole("radio", { name: "Until restart" })).toHaveAttribute("aria-checked", "true");
  await lockScreen.getByPlaceholder("Master password").fill(PASSWORD);
  await lockScreen.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByTestId("vault-other-password")).toBeVisible();
  expect(vault.session("project-p1").stay).toBe("15m");
});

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

test("vaults never opened together are offered with one switch for all of them", async ({ page }) => {
  const { vault } = await openTab(page);
  for (const id of ["p2", "p3"]) {
    const { apart, ...stored } = await vault.read(`project-${id}`);
    await vault.write(`project-${id}`, stored);
  }
  await page.reload();
  const lockScreen = page.locator("form.vault-lock");
  await expect(lockScreen).toContainText("Never opened together yet");
  await lockScreen.getByRole("switch", { name: "Also open all 2" }).click();
  await expect(lockScreen.getByRole("switch", { name: "Also open Borealis" })).toHaveAttribute("aria-checked", "true");
  await expect(lockScreen.getByRole("switch", { name: "Also open Private" })).toHaveAttribute("aria-checked", "false");
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("vault-stay-first-opening.png"), fullPage: true });
  expect(await auditUi(page, { scope: ".vault-lock" })).toEqual([]);
});
