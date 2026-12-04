// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
const me = { id: "kim", name: "Kim", theme: "noyau", primary: true, hasPassword: true };
const profiles = [me, { id: "alex", name: "Alex" }, { id: "sam", name: "Sam" }];

// Whole project shared from its header, with the same dialog as folders.
for (const width of [390, 1280]) test(`share a whole project at ${width}px`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 820 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page);
  let project = { id: "project-atlas-abc123", name: "Atlas", canEdit: true, shared: false, sharing: { mode: "private", users: [] }, owner: { id: "kim", name: "Kim" } };
  const patches = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (req.method() === "PATCH" && pathname === `/api/projects/${project.id}`) {
      const body = req.postDataJSON();
      patches.push(body);
      project = { ...project, sharing: body.sharing, shared: body.sharing.mode !== "private" };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ project }) });
    }
    const body = pathname === "/api/auth/session" ? { authenticated: true, profile: me }
      : pathname === "/api/profiles" ? { profiles, activeProfileId: "kim" }
        : pathname === "/api/sessions" ? { sessions: [], quotas: {}, assistants: {} }
          : pathname === "/api/modules" ? { modules: [], proposals: [] }
            : pathname === "/api/system/power" ? { sleeping: false }
              : pathname === "/api/projects" ? { projects: [project] }
                : pathname === "/api/todos" ? { todos: [], folders: [] } : {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto(width < 760 ? "/" : "/?view=projects");
    if (width < 760) { await page.locator('.ny-pill-bar [data-tab="space"]').click(); await page.locator('.ny-space [data-tile="projects"]').click(); await page.locator('.project-card').filter({ hasText: 'Atlas' }).locator('button:not([aria-label^="Déplacer"])').first().click(); }
    else await page.locator(".project-card").filter({ hasText: "Atlas" }).locator('button:not([aria-label^="Déplacer"])').first().click();
    // On phone, Partager lives in the header "•••" menu.
    if (width < 760) {
      await page.getByRole("button", { name: "Plus d'actions" }).click();
      await page.locator(".ny-tmenu").getByRole("button", { name: "Partager" }).click();
    } else await page.getByRole("button", { name: "Partager le projet Atlas" }).click();
    const dialog = page.getByRole("dialog", { name: "Partager « Atlas »" });
    await expect(dialog).toContainText("Projet entier");
    await dialog.getByRole("radio", { name: /Personnes précises/ }).click();
    await dialog.getByRole("checkbox", { name: "Alex" }).check();
    if (width < 760) await expect(page.getByRole("navigation", { name: "Navigation principale" })).not.toBeInViewport();
    await dialog.getByRole("button", { name: "Enregistrer" }).click();
    await expect(dialog).toHaveCount(0);
    expect(patches).toEqual([{ sharing: { mode: "users", users: [{ id: "alex", access: "read" }] } }]);
    if (width < 760) {
      await page.getByRole("button", { name: "Plus d'actions" }).click();
      await expect(page.locator(".ny-tmenu").getByRole("button", { name: /^Partagé/ })).toBeVisible();
    } else await expect(page.getByRole("button", { name: "Partager le projet Atlas" })).toContainText("Partagé");
    await page.screenshot({ path: test.info().outputPath(`project-share-${width}.png`) });
  } finally { await context.close(); }
});
