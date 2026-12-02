// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
const profile = { id: "alex", name: "Alex", theme: "noyau", primary: false, hasPassword: true };
const common = (pathname) => {
  if (pathname === "/api/auth/session") return { authenticated: true, profile };
  if (pathname === "/api/profiles") return { profiles: [profile], activeProfileId: profile.id };
  if (pathname === "/api/sessions") return { sessions: [], quotas: {}, assistants: {} };
  if (pathname === "/api/modules") return { modules: [], proposals: [] };
  if (pathname === "/api/system/power") return { sleeping: false };
  return null;
};

// Liste reçue en lecture : ni case, ni glisser, ni édition, ni menu, ni suppression.
for (const width of [390, 1280]) test(`liste Todo en lecture seule à ${width}px`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  const folders = [{ id: "kim/voyage", name: "Voyage", ownerProfileId: "kim", ownerName: "Kim", access: "read" }];
  const todos = [{ id: "todo-1", text: "Réserver le train", folderId: "kim/voyage", status: "todo", priority: "high", createdAt: "2026-11-20T10:00:00.000Z" }];
  const writes = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(`${req.method()} ${pathname}`);
    const body = common(pathname) || (pathname === "/api/projects" ? { projects: [] } : pathname === "/api/todos" ? { todos, folders } : {});
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto("/?view=todos");
    await page.getByRole("button", { name: /Voyage/ }).first().click();
    await expect(page.locator(".todo-readonly-badge")).toHaveText("Lecture seule");
    const card = page.locator('[data-todo-id="todo-1"]');
    await expect(card).toBeVisible();
    await expect(card).toHaveClass(/is-readonly/);
    await expect(card).not.toHaveAttribute("draggable", "true");
    await expect(card.locator(".todo-tri-box")).toBeDisabled();
    await expect(card.locator(".todo-board-drag-handle, .todo-drag")).toHaveCount(0);
    await expect(card.locator(".todo-card-delete")).toHaveCount(0);
    await expect(card.locator("details")).toHaveCount(0);
    await card.locator(".todo-pill-badge.prio-high").click();
    await expect(page.getByRole("button", { name: /Renommer Voyage|Supprimer Voyage/ })).toHaveCount(0);
    await expect(page.locator("form.todo-add")).toHaveCount(0);
    expect(writes.filter((entry) => entry.includes("/api/todos"))).toEqual([]);
  } finally { await context.close(); }
});

// Dossier de Fichiers reçu en lecture : aperçu et téléchargement seulement.
test("dossier de Fichiers en lecture seule", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const base = "/api/projects/project-atlas-abc123/files";
  const listing = { scope: "folders", access: null, folders: ["Plans", "Maquettes"], folderAccess: { Plans: "read", Maquettes: "write" }, files: [
    { name: "plan.pdf", size: 1024, updatedAt: "2026-11-22T10:00:00.000Z", extension: ".pdf", folder: "Plans" },
    { name: "ecran.png", size: 2048, updatedAt: "2026-11-22T09:00:00.000Z", extension: ".png", folder: "Maquettes" },
  ] };
  await page.route("**/api/**", async (route) => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    const body = common(pathname) || (pathname === "/api/projects" ? { projects: [{ id: "project-atlas-abc123", name: "Atlas", rootPath: "/project" }] } : pathname === base ? listing : {});
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  await page.locator(".mobile-home-projects").getByRole("button", { name: /Atlas/ }).click();
  await page.getByRole("navigation", { name: "Sections de Atlas" }).getByRole("button", { name: "Fichiers" }).click();
  const list = page.locator(".project-files-list");
  await expect(page.getByRole("menuitem", { name: "Nouveau dossier" })).toHaveCount(0);
  await list.locator(".project-folder-item", { hasText: "Plans" }).locator(".project-file-name").click();
  const readOnly = list.locator(".project-file-item", { hasText: "plan.pdf" });
  await expect(readOnly).toBeVisible();
  await expect(readOnly).not.toHaveAttribute("draggable", "true");
  await expect(readOnly.getByLabel("Ranger dans un dossier")).toHaveCount(0);
  await expect(readOnly.getByRole("button", { name: /Supprimer|corbeille/ })).toHaveCount(0);
  // Au téléphone, toucher la ligne ouvre l'aperçu ; reste le téléchargement.
  await expect(readOnly.getByRole("button", { name: "Télécharger plan.pdf" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ajouter des fichiers" })).toHaveCount(0);
  await expect(page.locator(".project-files .todo-readonly-badge")).toHaveText("Lecture seule");
  await expect(page.getByRole("button", { name: "Coller image du presse-papiers" })).toHaveCount(0);
  await page.locator(".project-folder-back").click();
  await list.locator(".project-folder-item", { hasText: "Maquettes" }).locator(".project-file-name").click();
  const writable = list.locator(".project-file-item", { hasText: "ecran.png" });
  await expect(writable.getByRole("button", { name: /^(Supprimer|Mettre) ecran\.png/ })).toBeVisible();
  await expect(writable.getByLabel("Ranger dans un dossier")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ajouter des fichiers" })).toBeVisible();
});

// Projet reçu en lecture : pas de « Nouvel agent », ni d'ajout au budget, ni de composer de discussion (le serveur répond 403).
for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`projet partagé en lecture seule à ${width}px, thème ${theme}`, async ({ browser }) => {
  const { auditUi } = await import("./ui-audit.mjs");
  const context = await browser.newContext({ viewport: { width, height: 820 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  const me = { ...profile, theme };
  const project = { id: "project-orbit-abc123", name: "Orbit", profileId: "kim", canEdit: false, access: "read", shared: true, owner: { id: "kim", name: "Kim" }, rootPath: null,
    budget: { items: [{ id: "b1", name: "Hébergement", amount: 12, cadence: "monthly", kind: "subscription", category: "SaaS / API", billingDay: 5, active: true }] } };
  const writes = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(`${req.method()} ${pathname}`);
    const body = pathname === "/api/auth/session" ? { authenticated: true, profile: me } : pathname === "/api/profiles" ? { profiles: [me], activeProfileId: me.id }
      : common(pathname) || (pathname === "/api/projects" ? { projects: [project] } : pathname.endsWith("/chat") ? { messages: [], pending: false } : {});
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto("/?view=projects");
    if (width === 390) await page.getByRole("button", { name: "Ouvrir Orbit" }).click();
    else await page.locator("main").getByText("Orbit", { exact: true }).first().click();
    const tab = (name) => width === 390 ? page.getByRole("navigation", { name: "Sections de Orbit" }).getByRole("button", { name }) : page.locator("main button").filter({ hasText: new RegExp(`^${name}`) }).first();
    if (width === 1280) {
      await expect(page.locator(".pw-head-tool").first()).toBeVisible();
      await expect(page.locator(".pw-overview-actions, .pw-share")).toHaveCount(0);
    }
    await tab("Budget").click();
    await expect(page.locator(".project-budget-item", { hasText: "Hébergement" })).toBeVisible();
    await expect(page.locator(".project-budget-add-btn, .project-budget-quick-add, .project-budget-edit-btn")).toHaveCount(0);
    await expect(page.locator(".budget-toggle-btn").first()).toBeDisabled();
    expect(await auditUi(page, { scope: ".project-budget-item" })).toEqual([]);
    await tab("Discussion").click();
    await expect(page.locator(".project-chat-readonly")).toBeVisible();
    await expect(page.locator(".project-chat-compose")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".project-chat" })).toEqual([]);
    await page.screenshot({ path: `.data/e2e-results/recette-projet-lecture-${width}-${theme}.png` });
    expect(writes.filter((entry) => entry.includes("/api/projects") || entry.includes("/api/sessions"))).toEqual([]);
  } finally { await context.close(); }
});

for (const width of [1280, 390]) test(`projet partagé en écriture à ${width}px : agents et budget modifiables, partage réservé au propriétaire`, async ({ browser }) => {
  const { auditUi } = await import("./ui-audit.mjs");
  const context = await browser.newContext({ viewport: { width, height: 820 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  const project = { id: "project-orbit-abc123", name: "Orbit", profileId: "kim", canEdit: false, access: "write", shared: true, owner: { id: "kim", name: "Kim" }, rootPath: null,
    budget: { items: [{ id: "b1", name: "Hébergement", amount: 12, cadence: "monthly", kind: "subscription", category: "SaaS / API", billingDay: 5, active: true }] } };
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const body = pathname === "/api/auth/session" ? { authenticated: true, profile } : pathname === "/api/profiles" ? { profiles: [profile], activeProfileId: profile.id }
      : common(pathname) || (pathname === "/api/projects" ? { projects: [project] } : pathname.endsWith("/chat") ? { messages: [], pending: false } : {});
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto("/?view=projects");
    if (width === 390) await page.getByRole("button", { name: "Ouvrir Orbit" }).click();
    else await page.locator("main").getByText("Orbit", { exact: true }).first().click();
    const tab = (name) => width === 390 ? page.getByRole("navigation", { name: "Sections de Orbit" }).getByRole("button", { name }) : page.locator("main button").filter({ hasText: new RegExp(`^${name}`) }).first();
    if (width === 1280) {
      await expect(page.locator(".pw-overview-actions")).toBeVisible();
      await expect(page.locator(".pw-share, .project-delete")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".pw-overview-actions" })).toEqual([]);
    }
    await tab("Budget").click();
    await expect(page.locator(".project-budget-actions")).toBeVisible();
    await expect(page.locator(".budget-toggle-btn").first()).toBeEnabled();
    expect(await auditUi(page, { scope: ".project-budget-item" })).toEqual([]);
    await page.screenshot({ path: `.data/e2e-results/recette-projet-ecriture-${width}.png` });
  } finally { await context.close(); }
});
