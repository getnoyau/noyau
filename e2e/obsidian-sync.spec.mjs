// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Synchro d'un coffre Obsidian en mode navigateur sur un vrai serveur isolé : le sélecteur de dossier
// renvoie un dossier de l'OPFS de Chromium, qui offre la même API (createWritable, move, removeEntry).
const SHOTS = process.env.NOYAU_SHOTS_DIR || ".data/e2e-results";
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", ports: [5361, 5362] });
});
test.afterAll(async () => { await noyau?.stop(); });

const VAULT = {
  ".obsidian/app.json": JSON.stringify({ attachmentFolderPath: "Fichiers" }),
  "Accueil.md": "---\ntags: [atlas]\ncssclasses: large\n---\n# Accueil\n\nVoir [[Projets/Plan Atlas|le plan]] et #urgent.\n",
  "Projets/Plan Atlas.md": "Étapes du lancement.\n\n![[schema.png]]\n",
  "Fichiers/schema.png": "PNGDATA",
};

async function open(browser) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
  await noyau.login(context);
  await context.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("Coffre", { create: true });
  });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/version.json`);
  return { context, page };
}

const seed = (page, files) => page.evaluate(async (entries) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("Coffre", { create: true });
  for (const [rel, text] of Object.entries(entries)) {
    const parts = rel.split("/");
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const writable = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await writable.write(text);
    await writable.close();
  }
}, files);

// Contenu du coffre : { chemin: texte }, dossiers cachés compris (.trash).
const readVault = (page) => page.evaluate(async () => {
  const out = {};
  const walk = async (dir, prefix) => {
    for await (const [name, handle] of dir.entries()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "directory") await walk(handle, rel);
      else out[rel] = await (await handle.getFile()).text();
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("Coffre", { create: true }), "");
  return out;
});

const dialog = (page) => page.getByRole("dialog", { name: "Importer et exporter" });

test("coffre sur l'ordinateur : liaison, aller-retour, renommage, suppression et conflit", async ({ browser }) => {
  const { context, page } = await open(browser);
  await seed(page, VAULT);
  const { notebook } = await noyau.api(context, "POST", "/api/notes/notebooks", { name: "Coffre perso" });
  await page.goto(`${noyau.url}/?view=notes`);
  await page.getByRole("button", { name: "Importer et exporter" }).first().click();
  const box = dialog(page);
  await box.getByRole("tab", { name: "Obsidian" }).click();
  const vaults = box.getByRole("region", { name: "Synchroniser un coffre" });
  await expect(vaults).toBeVisible();
  await vaults.getByLabel("Carnet Noyau").selectOption({ label: "Coffre perso" });
  await vaults.getByRole("button", { name: "Choisir le coffre sur cet ordinateur" }).click();
  await expect(vaults.getByRole("status")).toContainText("2 créées", { timeout: 30_000 });
  await expect(vaults.getByRole("list", { name: "Coffres reliés" })).toContainText("Coffre");
  await expect(vaults.getByRole("list", { name: "Coffres reliés" })).toContainText("Sur un ordinateur");
  await page.screenshot({ path: `${SHOTS}/obsidian-sync-desktop.png` });

  // Notes créées : liens convertis, étiquette inline, pièce jointe reprise.
  const listed = await noyau.api(context, "GET", `/api/notes?notebook=${notebook.id}`);
  const byTitle = Object.fromEntries(listed.notes.map((note) => [note.title, note]));
  expect(Object.keys(byTitle).sort()).toEqual(["Accueil", "Plan Atlas"]);
  const home = (await noyau.api(context, "GET", `/api/notes/${byTitle.Accueil.id}`)).note;
  expect(home.body).toContain(`(?note=${byTitle["Plan Atlas"].id})`);
  expect(home.tags).toEqual(expect.arrayContaining(["atlas"]));
  const plan = (await noyau.api(context, "GET", `/api/notes/${byTitle["Plan Atlas"].id}`)).note;
  expect(plan.folder).toBe("Projets");
  expect(plan.body).toMatch(/\/api\/notes\/files\/[a-f0-9]{32}\//);

  // Noyau → coffre : modification écrite en place, champ inconnu du front matter gardé, lien [[ ]] rétabli.
  await noyau.api(context, "PATCH", `/api/notes/${home.id}`, { body: `${home.body}\nAjout depuis Noyau.` });
  // Coffre → Noyau : nouveau fichier.
  await seed(page, { "Idées.md": "Une idée du coffre." });
  await vaults.getByRole("button", { name: "Synchroniser Coffre" }).click();
  await expect(vaults.getByRole("status")).toContainText("1 créée", { timeout: 30_000 });
  let files = await readVault(page);
  expect(files["Accueil.md"]).toContain("Ajout depuis Noyau.");
  expect(files["Accueil.md"]).toContain("cssclasses: large");
  expect(files["Accueil.md"]).toContain("[[Plan Atlas|le plan]]"); // chemin le plus court, comme Obsidian par défaut
  expect(files["Fichiers/schema.png"]).toBe("PNGDATA");

  // Renommage dans Noyau = renommage du fichier ; suppression = .trash du coffre.
  await noyau.api(context, "PATCH", `/api/notes/${plan.id}`, { title: "Plan Atlas v2" });
  const idea = (await noyau.api(context, "GET", `/api/notes?notebook=${notebook.id}`)).notes.find((note) => note.title === "Idées");
  await noyau.api(context, "DELETE", `/api/notes/${idea.id}`);
  await vaults.getByRole("button", { name: "Synchroniser Coffre" }).click();
  await expect(vaults.getByRole("status")).toContainText("mise à la corbeille", { timeout: 30_000 });
  files = await readVault(page);
  expect(files["Projets/Plan Atlas v2.md"]).toContain("Étapes du lancement.");
  expect(files["Projets/Plan Atlas.md"]).toBeUndefined();
  expect(files["Idées.md"]).toBeUndefined();
  expect(files[".trash/Idées.md"]).toBe("Une idée du coffre.");

  // Conflit : modifiée des deux côtés.
  const current = (await noyau.api(context, "GET", `/api/notes/${home.id}`)).note;
  await noyau.api(context, "PATCH", `/api/notes/${home.id}`, { body: `${current.body}\nVersion Noyau.` });
  await seed(page, { "Accueil.md": "# Accueil\n\nVersion coffre.\n" });
  await vaults.getByRole("button", { name: "Synchroniser Coffre" }).click();
  await expect(vaults.getByText("1 conflit : modifiée des deux côtés", { exact: false })).toBeVisible({ timeout: 30_000 });
  files = await readVault(page);
  const copy = Object.keys(files).find((rel) => /^Accueil \(conflit Noyau \d{4}-\d{2}-\d{2}\)\.md$/.test(rel));
  expect(copy).toBeTruthy();
  // Rien d'écrasé : chaque côté garde sa version, la copie datée porte celle de Noyau.
  expect(files["Accueil.md"]).toContain("Version coffre.");
  expect(files[copy]).toContain("Version Noyau.");
  expect((await noyau.api(context, "GET", `/api/notes/${home.id}`)).note.body).toContain("Version Noyau.");

  // Ouverture des Notes : synchro automatique sans geste (autorisation déjà accordée).
  await seed(page, { "Auto.md": "Créée pendant que Noyau était fermé." });
  await page.keyboard.press("Escape");
  await page.reload();
  await expect.poll(async () => (await noyau.api(context, "GET", `/api/notes?notebook=${notebook.id}`)).notes.map((note) => note.title), { timeout: 30_000 }).toContain("Auto");

  // Délier : notes et coffre intacts.
  await page.getByRole("button", { name: "Importer et exporter" }).first().click();
  await box.getByRole("tab", { name: "Obsidian" }).click();
  await vaults.getByRole("button", { name: "Délier Coffre" }).click();
  await expect(vaults.getByRole("list", { name: "Coffres reliés" })).toBeHidden();
  expect(Object.keys(await readVault(page))).toContain("Auto.md");
  await context.close();
});

test("navigateur sans accès aux dossiers : message clair vers l'import .zip", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, hasTouch: true });
  await noyau.login(context);
  await context.addInitScript(() => { delete window.showDirectoryPicker; delete Window.prototype.showDirectoryPicker; });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=notes`);
  await page.getByRole("button", { name: "Importer et exporter" }).first().click();
  const box = dialog(page);
  await box.getByRole("tab", { name: "Obsidian" }).click();
  await expect(box.getByRole("note")).toContainText("importez le coffre en .zip");
  await expect(box.getByRole("button", { name: "Choisir le coffre sur cet ordinateur" })).toHaveCount(0);
  await expect(box.getByText("Ou importer une fois")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/obsidian-sync-phone.png` });
  await context.close();
});

// Ergonomie de la carte « Synchroniser un coffre » : bureau et téléphone, sombre et clair, liaison existante et panneau administrateur ouvert.
for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`audit ${width}px ${theme}`, async ({ browser }) => {
  const phone = width < 760;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 860 }, hasTouch: phone });
  await noyau.login(context);
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme });
  if (phone) await context.addInitScript(() => { delete window.showDirectoryPicker; delete Window.prototype.showDirectoryPicker; });
  else await context.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("Coffre", { create: true }); });
  const status = await noyau.api(context, "GET", "/api/notes-sync/obsidian");
  if (!status.links.length) {
    const { notebook } = await noyau.api(context, "POST", "/api/notes/notebooks", { name: "Coffre de travail avec un nom assez long" });
    await noyau.api(context, "POST", "/api/notes-sync/obsidian/links", { mode: "browser", name: "Mon coffre Obsidian personnel", notebookId: notebook.id });
  }
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=notes`);
  await page.getByRole("button", { name: "Importer et exporter" }).first().click();
  const box = dialog(page);
  await box.getByRole("tab", { name: "Obsidian" }).click();
  const vaults = box.getByRole("region", { name: "Synchroniser un coffre" });
  await expect(vaults.getByRole("list", { name: "Coffres reliés" })).toBeVisible();
  await vaults.getByText("Coffre sur le serveur (administrateur)").click();
  await expect(vaults.getByLabel("Chemin du coffre sur le serveur")).toBeVisible();
  expect(await auditUi(page, { scope: ".nyi-vaults", touchMin: phone ? 40 : 28 })).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  await page.screenshot({ path: `${SHOTS}/obsidian-audit-${width}-${theme}.png`, fullPage: false });
  await vaults.screenshot({ path: `${SHOTS}/obsidian-card-${width}-${theme}.png` });
  await context.close();
});
