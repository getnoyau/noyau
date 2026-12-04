// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Image-post ideas tracker: thumbnail on the line, preview and composition in the detail, full-screen viewer.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const width of [390, 1280]) test(`tracker: image post ideas with preview at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  const project = { id: "project-test", name: "Acme", profileId: "owner", canEdit: true };
  const tracker = { label: "Posts image", itemLabel: "idée de post", titleField: "title", archive: { field: "status", value: "Publié" }, fields: [
    { id: "title", label: "Titre", type: "text", required: true },
    { id: "status", label: "Statut", type: "select", options: ["Idée", "Composition prête", "Visuel prêt", "Publié"] },
    { id: "preview", label: "Aperçu", type: "image" },
    { id: "composition", label: "Composition", type: "longtext", placeholder: "Décris l'image" },
  ] };
  const module = { id: "image-posts", projectId: project.id, project: "Acme", name: "Idées de posts image", description: "Posts image", glyph: "IMG", accent: "#6aa8ff", enabled: true, state: "ready", environment: "development", links: [], tracker, canEdit: true };
  let items = [
    { id: "a", title: "Avant / après salon", status: "Visuel prêt", preview: "upload:11111111-1111-4111-8111-111111111111.png", composition: "<p>Split vertical.</p>", position: 0, createdAt: "2026-11-01", updatedAt: "2026-11-01" },
    { id: "b", title: "Citation cliente", status: "Idée", preview: "", composition: "", position: 1, createdAt: "2026-11-02", updatedAt: "2026-11-02" },
  ];
  let uploads = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.endsWith("/image/preview") && request.method() === "GET") return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/modules") body = { modules: [module], proposals: [] };
    else if (path === "/api/projects") body = { projects: [project] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    else if (path === "/api/projects/project-test/tracking") body = { waiting: [] };
    else if (path === "/api/modules/image-posts/tracker") body = { tracker, items, tags: {} };
    else if (path === "/api/modules/image-posts/tracker/items/b/image/preview") {
      uploads++;
      items = items.map((item) => item.id === "b" ? { ...item, preview: "upload:22222222-2222-4222-8222-222222222222.png", updatedAt: "2026-11-03" } : item);
      body = { item: items[1] };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Acme" }).click();
  const workspace = page.locator(".pw-workspace");
  await workspace.getByRole("button", { name: /^Modules/ }).first().click();
  const list = workspace.locator(".module-tracker");
  await expect(list.locator(".module-tracker-thumb img")).toHaveCount(1);
  await list.getByRole("button", { name: "Agrandir l'image : Avant / après salon" }).click();
  await expect(page.locator(".ny-lightbox")).toBeVisible();
  await expect(page.locator(".ny-lightbox")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ny-lightbox")).toHaveCount(0);
  await list.getByRole("button", { name: "Ajouter l'aperçu de Citation cliente" }).click();
  const detail = list.locator(".module-tracker-detail");
  await expect(detail.getByText("Glissez, collez ou importez l'image")).toBeVisible();
  await detail.locator("input[type=file]").setInputFiles({ name: "idee.png", mimeType: "image/png", buffer: PNG });
  await expect(detail.locator(".tracker-image-preview img")).toBeVisible();
  expect(uploads).toBe(1);
  await expect(detail.getByRole("textbox", { name: "Composition" })).toBeVisible();
  await page.screenshot({ path: shotPath(`tracker-image-${width}.png`) });
  // The rich-text format buttons use a serif face on purpose (B, I, U glyphs); they are styled by rich-script.
  expect(await auditUi(page, { scope: ".module-tracker", ignore: [".rs-tool"] })).toEqual([]);
});
