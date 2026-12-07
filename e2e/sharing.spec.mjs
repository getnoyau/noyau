// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});

test("shared with me: group by type, open project, file list and folder", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/sharing.html");
  await expect(page.getByRole("tab", { name: /Avec moi/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Projets" })).toContainText("De Sam · modification");
  await page.getByRole("region", { name: "Projets" }).getByRole("button", { name: "Ouvrir" }).click();
  await page.getByRole("region", { name: "Listes Todo" }).getByRole("button", { name: "Ouvrir" }).click();
  expect(await page.evaluate(() => window.__opened)).toEqual([["project", "project-orbit"], ["todo", "f1"]]);
  const files = page.getByRole("region", { name: "Dossiers de Fichiers" });
  await expect(files).toContainText("De Kim · lecture");
  await files.getByRole("button", { name: "Ouvrir" }).click();
  await expect(page.getByText("Fichiers de Atlas / Plans")).toBeVisible();
  await files.getByRole("button", { name: "Fermer" }).click();
  await expect(page.getByText("Fichiers de Atlas / Plans")).toHaveCount(0);
});

test("shared by me: remove a person in two steps", async ({ page }) => {
  await page.goto("/e2e/sharing.html");
  await page.getByRole("tab", { name: /Par moi/ }).click();
  await page.getByRole("button", { name: "Retirer Kim de Voyage" }).click();
  await page.getByRole("button", { name: "Confirmer le retrait de Kim" }).click();
  await expect(page.getByRole("button", { name: "Retirer Kim de Voyage" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retirer Sam de Voyage" })).toBeVisible();
  await page.getByRole("button", { name: "Retirer Tout le monde de Orbit / Maquettes" }).click();
  await page.getByRole("button", { name: "Confirmer le retrait de Tout le monde" }).click();
  await expect(page.getByRole("region", { name: "Dossiers de Fichiers" })).toHaveCount(0);
  const calls = await page.evaluate(() => window.__calls.filter((call) => call.method === "DELETE").map((call) => call.body.userId));
  expect(calls).toEqual(["kim", "*"]);
});

test("share dialog: specific people, rights, disabled accounts excluded", async ({ page }) => {
  await page.goto("/e2e/sharing.html");
  await page.locator("#open-dialog").click();
  const dialog = page.getByRole("dialog", { name: "Partager « Voyage »" });
  await expect(dialog.getByRole("radio", { name: /Personnes précises/ })).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByText("Lou")).toHaveCount(0);
  await expect(dialog.getByText("Alex")).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "Kim" }).check();
  await dialog.getByRole("radiogroup", { name: "Droits de Kim" }).getByRole("radio", { name: "Modification" }).click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toHaveCount(0);
  const put = await page.evaluate(() => window.__calls.find((call) => call.method === "PUT").body);
  expect(put).toEqual({ sharing: { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "write" }] } });
  await page.locator("#open-dialog").click();
  await page.getByRole("radio", { name: /Tous les utilisateurs/ }).click();
  await page.getByRole("radiogroup", { name: "Droits de tous les utilisateurs" }).getByRole("radio", { name: "Lecture" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("phone: full-width tabs, nothing overflows", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/sharing.html?theme=light");
  await page.getByRole("tab", { name: /Par moi/ }).click();
  await expect(page.getByRole("button", { name: "Retirer Sam de Voyage" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.locator("#open-dialog").click();
  const box = await page.getByRole("dialog").boundingBox();
  expect(box.width).toBeGreaterThan(380);
});

test("hide a received share, in two steps", async ({ page }) => {
  await page.goto("/e2e/sharing.html");
  const todo = page.getByRole("region", { name: "Listes Todo" });
  await todo.getByRole("button", { name: "Ne plus voir Courses" }).click();
  await expect(todo.getByRole("button", { name: "Confirmer : ne plus voir Courses" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(todo.getByRole("button", { name: "Ne plus voir Courses" })).toBeVisible();
  await todo.getByRole("button", { name: "Ne plus voir Courses" }).click();
  await todo.getByRole("button", { name: "Confirmer : ne plus voir Courses" }).click();
  await expect(page.getByRole("region", { name: "Listes Todo" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Avec moi/ })).toContainText("2");
  expect(await page.evaluate(() => window.__calls.filter((call) => call.url === "/api/shares/leave").map((call) => call.body))).toEqual([{ kind: "todo-folder", key: "todo:sam/f1" }]);
});

test("notification link: opens the shared item directly", async ({ page }) => {
  await page.goto("/e2e/sharing.html?share=" + encodeURIComponent("files:project-atlas/Plans"));
  await expect(page.getByText("Fichiers de Atlas / Plans")).toBeVisible();
  await expect(page).toHaveURL(/view=shared$/);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-share", { detail: { key: "todo:sam/f1" } })));
  await expect.poll(() => page.evaluate(() => window.__opened)).toEqual([["todo", "f1"]]);
});

for (const width of [1440, 390]) {
  test(`edit a personal share and its rights (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/e2e/sharing.html');
    await page.getByRole('tab', { name: /Par moi/ }).click();
    const section = page.getByRole('region', { name: 'Listes Todo' });
    await section.getByRole('button', { name: 'Modifier' }).click();
    const dialog = page.getByRole('dialog', { name: 'Partager « Voyage »' });
    await dialog.getByRole('checkbox', { name: 'Sam' }).uncheck();
    await dialog.getByRole('checkbox', { name: 'Noa' }).check();
    await dialog.getByRole('radiogroup', { name: 'Droits de Kim' }).getByRole('radio', { name: 'Modification' }).click();
    await dialog.getByRole('checkbox', { name: 'Alex' }).count().then((n) => expect(n).toBe(0));
    await page.screenshot({ path: test.info().outputPath(`partage-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(section.getByRole('button', { name: 'Retirer Sam de Voyage' })).toHaveCount(0);
    await expect(section.getByRole('button', { name: 'Retirer Kim de Voyage' })).toBeVisible();
    expect(await page.evaluate(() => window.__calls.find((call) => call.method === 'PUT').body)).toEqual({ sharing: { mode: 'users', users: [{ id: 'kim', access: 'write' }, { id: 'noa', access: 'read' }] } });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}


test("create a share from the personal page", async ({ page }) => {
  await page.goto("/e2e/sharing.html");
  await page.getByRole("tab", { name: /Par moi/ }).click();
  await page.getByRole("button", { name: "Partager un élément" }).click();
  // Each choice shows its icon, its name, then its kind.
  const choice = page.locator(".nysw-picker").getByRole("button").filter({ has: page.locator(".nysw-picker-label", { hasText: /^Idées$/ }) });
  await expect(choice.locator(".nysw-picker-kind")).toHaveText("Listes Todo");
  await choice.click();
  const dialog = page.getByRole("dialog", { name: "Partager « Idées »" });
  await dialog.getByRole("radio", { name: /Personnes précises/ }).click();
  await dialog.getByRole("checkbox", { name: "Sam" }).check();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  expect(await page.evaluate(() => window.__calls.find((call) => call.method === "PUT"))).toMatchObject({ url: "/api/todos/folders/f10/sharing", body: { sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } } });
});
