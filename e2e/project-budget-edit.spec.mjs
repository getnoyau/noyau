// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const width of [390, 1280]) test(`edit a project budget line at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  let project = { id: "project-test", name: "Projet test", profileId: "owner", canEdit: true, budget: { items: [
    { id: "item-one", name: "Service test", amount: 20, cadence: "monthly", kind: "subscription", category: "IA", billingDay: 10, notes: "Ancienne note", active: false, createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "item-two", name: "Autre service", amount: 5, cadence: "monthly", kind: "recurring", category: "Cloud", billingDay: null, notes: "", active: true, createdAt: "2026-01-02T00:00:00.000Z" },
  ] } };
  let patches = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/modules") body = { modules: [], proposals: [] };
    else if (path === "/api/projects") body = { projects: [project] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    else if (path === "/api/projects/project-test/tracking") body = { waiting: [] };
    else if (path === "/api/projects/project-test/budget/items/item-one" && request.method() === "PATCH") {
      const patch = request.postDataJSON(); patches++;
      project = { ...project, budget: { items: project.budget.items.map((item) => item.id === "item-one" ? { ...item, ...patch } : item) } };
      body = { budget: project.budget };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Projet test" }).click();
  const workspace = page.locator(".pw-workspace");
  await workspace.getByRole("button", { name: "Budget", exact: true }).click();
  // Phone: edit and delete live in the row's "•••" menu; desktop keeps them in the row.
  const editItem = async (name) => {
    if (width !== 390) return workspace.getByRole("button", { name: `Modifier ${name}` }).click();
    const more = workspace.getByRole("button", { name: `Actions pour ${name}` });
    const box = await more.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(40);
    expect(box.height).toBeGreaterThanOrEqual(40);
    await more.click();
    await page.locator(".ny-tmenu-row").first().click();
  };
  await editItem("Service test");
  const form = workspace.locator(".project-budget-form");
  await expect(form.getByLabel("Nom", { exact: true })).toHaveValue("Service test");
  await expect(form.getByLabel("Montant (€)")).toHaveValue("20");
  await expect(form.getByLabel("Jour de prélèvement")).toHaveValue("10");
  await form.getByLabel("Nom", { exact: true }).fill("Service modifié");
  await form.getByLabel("Montant (€)").fill("24.5");
  await form.getByLabel("Cadence").selectOption("yearly");
  await form.getByLabel("Type").selectOption("recurring");
  await expect(form.getByLabel("Catégorie")).toHaveValue("IA");
  await form.getByLabel("Jour de prélèvement").fill("");
  await form.getByLabel("Notes (optionnel)").fill("Nouvelle note");
  await form.getByRole("button", { name: "Enregistrer la dépense" }).click();
  await expect(workspace.locator(".project-budget-item").filter({ hasText: "Service modifié" })).toContainText("Nouvelle note");
  expect(patches).toBe(1);
  expect(project.budget.items[0]).toMatchObject({ id: "item-one", amount: 24.5, cadence: "yearly", kind: "recurring", category: "IA", billingDay: null, active: false, createdAt: "2026-01-01T00:00:00.000Z" });
  expect(project.budget.items[1].name).toBe("Autre service");
  await editItem("Service modifié");
  await form.getByLabel("Nom", { exact: true }).fill("Annulé");
  await form.getByRole("button", { name: "Annuler" }).click();
  await expect(workspace.getByText("Service modifié", { exact: true })).toBeVisible();
  expect(patches).toBe(1);
  if (width === 1280) {
    project = { ...project, canEdit: false };
    await page.reload();
    await page.locator(".pw-card-open", { hasText: "Projet test" }).click();
    const readonly = page.locator(".pw-workspace");
    await readonly.getByRole("button", { name: "Budget", exact: true }).click();
    await expect(readonly.getByText("Service modifié", { exact: true })).toBeVisible();
    await expect(readonly.getByRole("button", { name: "Modifier Service modifié" })).toHaveCount(0);
  }
});
