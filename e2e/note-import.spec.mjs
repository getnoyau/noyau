// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

const calls = (page) => page.evaluate(() => window.apiCalls);
const item = (page, title) => page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: title }) });
const dialog = (page) => page.getByRole("dialog", { name: "Importer et exporter" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.removeItem("noyau:notes-mode"); });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("import Markdown files into a notebook, re-import reports conflicts, origin badge shown", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await expect(item(page, "Plan de lancement Atlas")).toBeVisible();
  await page.getByRole("button", { name: "Importer et exporter" }).click();
  const box = dialog(page);
  await expect(box.getByRole("tab", { name: "Markdown" })).toHaveAttribute("aria-selected", "true");
  await expect(box.getByRole("button", { name: "Importer", exact: true })).toBeDisabled();
  const files = [{ name: "Journal.md", mimeType: "text/markdown", buffer: Buffer.from("# Lundi\nBêta ouverte.") }, { name: "Recettes.md", mimeType: "text/markdown", buffer: Buffer.from("- Pain") }];
  await box.getByLabel("Fichiers à importer").setInputFiles(files);
  await expect(box.getByText("2 fichiers prêts")).toBeVisible();
  await box.getByLabel("Carnet de destination").selectOption({ label: "Équipe" });
  await box.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(box.getByRole("status")).toContainText("2 créées");
  const sent = (await calls(page)).find((call) => call.url === "/api/notes-sync/import");
  expect(sent.body).toEqual({ format: "markdown", notebookId: "nb-team", files: ["Journal.md", "Recettes.md"] });
  await expect(item(page, "Journal").locator(".nyn-item-origin")).toHaveText("Markdown");

  await box.getByLabel("Fichiers à importer").setInputFiles(files);
  await box.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(box.getByRole("status")).toContainText("2 inchangées");
  await expect(box.getByText("1 conflit", { exact: false })).toBeVisible();
  await expect(box.getByText("Journal", { exact: true })).toBeVisible();

  await box.getByRole("tab", { name: "Obsidian" }).click();
  await expect(box.getByText("Choisir le dossier du coffre")).toBeVisible();
  await box.getByLabel("Fichiers à importer").setInputFiles("e2e/fixtures/Coffre");
  await box.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(box.getByRole("status")).toContainText(/créées?/);
  const vault = (await calls(page)).filter((call) => call.url === "/api/notes-sync/import").at(-1).body;
  expect(vault.format).toBe("obsidian");
  expect(vault.files).toContain("Coffre/Réunions/Point Orbit.md");
  await expect(item(page, "Point Orbit").locator(".nyn-item-origin")).toHaveText("Obsidian");

  await box.getByRole("tab", { name: "Evernote" }).click();
  await box.getByLabel("Fichiers à importer").setInputFiles([{ name: "vide.enex", mimeType: "application/xml", buffer: Buffer.from("<en-export/>") }]);
  await box.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(box.getByRole("alert")).toHaveText("Aucun fichier Markdown (.md) trouvé.");

  await box.getByRole("tab", { name: "Exporter" }).click();
  await box.getByLabel("Que faut-il exporter ?").selectOption({ label: "Atlas" });
  await expect(box.getByRole("link", { name: "Télécharger le .zip" })).toHaveAttribute("href", "/api/notes-sync/export?notebook=nb-atlas");
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
});

test("OneNote: configure the app, connect, link a section, sync and toggle options", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await page.getByRole("button", { name: "Importer et exporter" }).click();
  const box = dialog(page);
  await box.getByRole("tab", { name: "OneNote" }).click();
  await expect(box.getByText("https://noyau.exemple/api/oauth/onenote/callback")).toBeVisible();
  await box.getByLabel("ID d'application (client)").fill("pas-un-guid");
  await box.getByRole("button", { name: "Enregistrer" }).click();
  await expect(box.getByRole("alert")).toContainText("GUID");
  await box.getByLabel("ID d'application (client)").fill("11111111-2222-3333-4444-555555555555");
  await box.getByRole("button", { name: "Enregistrer" }).click();
  await box.getByRole("button", { name: "Se connecter à Microsoft" }).click();
  await expect.poll(() => page.evaluate(() => window.oneNoteConnect)).toBe(true);

  // Retour de Microsoft : la page revient avec ?onenote=connected et rouvre l'onglet.
  await page.goto("/e2e/notes.html?onenote=connected");
  await expect(box.getByRole("tab", { name: "OneNote" })).toHaveAttribute("aria-selected", "true");
  expect(new URL(page.url()).search).toBe("");
});

test("OneNote error return shows the message; linked section syncs and reports conflicts", async ({ page }) => {
  await page.goto("/e2e/notes.html?onenote=error&message=Demande%20de%20connexion%20expir%C3%A9e");
  const box = dialog(page);
  await expect(box.getByRole("alert")).toHaveText("Demande de connexion expirée");
  await page.evaluate(() => Object.assign(window.oneNote, { configured: true, clientId: "11111111-2222-3333-4444-555555555555", connected: true, account: { name: "Alex", email: "alex@example.org" }, connectedAt: Date.now() - 120000 }));
  await box.getByRole("tab", { name: "Markdown" }).click();
  await box.getByRole("tab", { name: "OneNote" }).click();
  await expect(box.getByText("alex@example.org", { exact: false })).toBeVisible();
  await box.getByLabel("Section OneNote").selectOption({ label: "Réunions" });
  await box.getByLabel("Carnet Noyau").selectOption({ label: "Atlas" });
  await box.getByRole("button", { name: "Relier et synchroniser" }).click();
  await expect(box.getByRole("status")).toContainText("3 créées");
  await expect(box.getByRole("list", { name: "Sections reliées" })).toContainText("Travail › Réunions");
  await expect(box.getByRole("list", { name: "Sections reliées" })).toContainText("vers Atlas");
  await expect(item(page, "Point hebdo Orbit").locator(".nyn-item-origin")).toHaveText("OneNote");
  await expect(box.getByLabel("Section OneNote").locator("option", { hasText: "Réunions" })).toHaveAttribute("disabled", "");

  await box.getByRole("button", { name: "Synchroniser Réunions" }).click();
  await expect(box.getByRole("status")).toContainText("2 inchangées");
  await expect(box.getByText("1 conflit au dernier passage", { exact: false })).toBeVisible();

  await box.getByRole("list", { name: "Sections reliées" }).getByText("Envoyer vers OneNote").click();
  await expect(box.getByRole("switch", { name: /Envoyer vers OneNote/ })).toBeChecked();
  await expect.poll(async () => (await calls(page)).filter((call) => call.method === "PATCH" && call.url.includes("/onenote/links/")).map((call) => call.body)).toEqual([{ push: true }]);
  await box.getByRole("button", { name: "Délier Réunions" }).click();
  await expect(box.getByRole("list", { name: "Sections reliées" })).toBeHidden();
});

test("phone: dialog is a bottom sheet with scrollable source tabs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/notes.html");
  await page.getByRole("button", { name: "Importer et exporter" }).click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  // The panel slides in; measure once the entrance animation has settled.
  await expect.poll(async () => { const rect = await box.boundingBox(); return [Math.round(rect.y + rect.height), rect.width]; }).toEqual([844, 390]);
  await box.getByRole("tab", { name: "Exporter" }).click();
  await expect(box.getByRole("link", { name: "Télécharger le .zip" })).toBeVisible();
});

const mockup = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f6bed"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs><rect width="640" height="360" fill="#f4f5f8"/><rect x="24" y="24" width="592" height="44" rx="10" fill="#fff"/><rect x="40" y="40" width="120" height="12" rx="6" fill="#c9cdd6"/><rect x="24" y="88" width="380" height="248" rx="14" fill="url(#g)"/><rect x="48" y="120" width="220" height="18" rx="9" fill="#fff" opacity=".9"/><rect x="48" y="150" width="160" height="12" rx="6" fill="#fff" opacity=".6"/><rect x="424" y="88" width="192" height="116" rx="14" fill="#fff"/><rect x="424" y="220" width="192" height="116" rx="14" fill="#fff"/><circle cx="460" cy="128" r="16" fill="#e3e7f5"/><circle cx="460" cy="260" r="16" fill="#e3e7f5"/></svg>`;

test("imported images and attachments render in the preview, open in a lightbox, missing ones are flagged", async ({ page }) => {
  const requested = [];
  await page.route("**/api/notes/files/**", (route) => {
    const url = new URL(route.request().url());
    requested.push({ path: decodeURIComponent(url.pathname), profile: route.request().headers()["x-noyau-profile"] || "" });
    if (url.pathname.includes("c".repeat(32))) return route.fulfill({ status: 404, contentType: "application/json", body: "{\"error\":\"Fichier introuvable.\"}" });
    if (url.pathname.endsWith(".pdf")) return route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4" });
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body: mockup });
  });
  await page.goto("/e2e/notes.html?files=1");
  await item(page, "Croquis Orbit").click();
  await page.getByRole("tab", { name: "Aperçu" }).click();
  const preview = page.locator(".nyn-markdown");
  // La vraie balise <img>, pas l'emplacement de chargement qui porte le même nom (role="img").
  const image = preview.locator('img[alt="Maquette Orbit"]');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((node) => node.naturalWidth)).toBeGreaterThan(0);
  await expect(preview.getByText("Image indisponible · Ancien schéma")).toBeVisible();
  await expect(preview.getByRole("button", { name: /Devis Orbit\.pdf/ })).toBeVisible();
  // L'éditeur visuel affiche déjà ces images : on vérifie l'ensemble des fichiers lus, pas leur nombre.
  expect([...new Set(requested.map((entry) => entry.path))].sort()).toEqual([`/api/notes/files/${"a".repeat(32)}/maquette.png`, `/api/notes/files/${"c".repeat(32)}/schema.png`]);

  await preview.getByRole("button", { name: "Agrandir l'image" }).click();
  const lightbox = page.getByRole("dialog", { name: "Maquette Orbit" });
  await expect(lightbox).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lightbox).toBeHidden();
});

test("editor attaches files: toolbar picker, pasted capture and dropped PDF become links, preview shows the image", async ({ page }) => {
  const sent = [];
  await page.route("**/api/notes/files**", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = request.postDataBuffer()?.toString("latin1") || "";
      const name = /filename="([^"]+)"/.exec(body)?.[1] || "fichier";
      sent.push({ name, noteId: /name="noteId"\r\n\r\n([^\r]+)/.exec(body)?.[1], profile: request.headers()["x-noyau-profile"] || "" });
      const id = String(sent.length).repeat(32);
      const image = /\.(png|svg|jpg)$/.test(name);
      const label = name.replace(/\.[a-z0-9]+$/, "");
      await new Promise((resolve) => setTimeout(resolve, 250));
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id, name, markdown: `${image ? "!" : ""}[${label}](/api/notes/files/${id}/${encodeURIComponent(name)})`, image }) });
    }
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body: mockup });
  });
  await page.goto("/e2e/notes.html");
  await item(page, "Idées en vrac").click();
  await page.getByRole("tab", { name: "Markdown" }).click();
  const area = page.getByRole("textbox", { name: "Contenu" });
  await area.click();
  await area.press("End");

  await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: "maquette.svg", mimeType: "image/svg+xml", buffer: Buffer.from(mockup) });
  await expect(page.getByRole("progressbar", { name: "Envoi de maquette.svg" })).toBeVisible();
  await expect(area).toHaveValue(/!\[Envoi de maquette\.svg…\]\(\)/);
  await expect(area).toHaveValue(new RegExp(`!\\[maquette\\]\\(/api/notes/files/${"1".repeat(32)}/maquette\\.svg\\)`));
  await expect(page.getByRole("progressbar")).toHaveCount(0);

  await area.evaluate((node, svg) => {
    const data = new DataTransfer();
    data.items.add(new File([svg], "image.png", { type: "image/png" }));
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, mockup);
  await expect(area).toHaveValue(/!\[capture-\d{4}-\d{2}-\d{2}-\d{6}\]\(\/api\/notes\/files\/2{32}\/capture-[\d-]+\.png\)/);

  await page.locator(".nyn-write").evaluate((node) => {
    const data = new DataTransfer();
    data.items.add(new File(["%PDF-1.4"], "Devis Orbit.pdf", { type: "application/pdf" }));
    node.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }));
    node.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(area).toHaveValue(new RegExp(`\\[Devis Orbit\\]\\(/api/notes/files/${"3".repeat(32)}/Devis%20Orbit\\.pdf\\)`));
  await expect(page.locator(".nyn-drop-hint")).toHaveCount(0);
  expect(sent.map((entry) => entry.name)).toEqual(["maquette.svg", expect.stringMatching(/^capture-.*\.png$/), "Devis Orbit.pdf"]);
  expect(new Set(sent.map((entry) => entry.noteId)).size).toBe(1);

  await page.getByRole("tab", { name: "Aperçu" }).click();
  const preview = page.locator(".nyn-markdown");
  await expect(preview.getByRole("img", { name: "maquette" })).toBeVisible();
  await expect(preview.getByRole("button", { name: /Devis Orbit/ })).toBeVisible();
});
