// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Settings > Stockage on an isolated server: HOME, data and TMPDIR are throwaway folders, so a cleanup never reaches real files.
let noyau;
let scratch;
const DAY = 86_400_000;
const orphanId = "33333333-3333-4333-8333-333333333333";

async function seed(file, content, ageDays) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  const time = new Date(Date.now() - ageDays * DAY);
  await fs.utimes(file, time, time);
}

test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-storage-e2e-"));
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { TMPDIR: scratch }, ports: [5342, 5343] });
  const line = `${JSON.stringify({ type: "user", sessionId: orphanId, cwd: "/work", message: { role: "user", content: "corrige la connexion" } })}\n`;
  await seed(path.join(noyau.directory, ".claude", "projects", "-work", `${orphanId}.jsonl`), line.repeat(2000), 20);
  await seed(path.join(noyau.directory, "e2e-results", "old-run", "trace.zip"), "x".repeat(40_000), 30);
  await seed(path.join(scratch, `claude-${process.getuid()}`, "-work", "stale-session", "notes.txt"), "x".repeat(4000), 20);
  for (const [version, age] of [["0.1.0", 90], ["0.2.0", 60], ["0.3.0", 1]]) await seed(path.join(noyau.directory, "mobile-builds", `noyau-${version}-android-debug.apk`), "x".repeat(20_000), age);
  // A folder's own mtime counts as activity: age it like its content.
  for (const [dir, age] of [[path.join(scratch, `claude-${process.getuid()}`, "-work", "stale-session"), 20], [path.join(noyau.directory, "e2e-results", "old-run"), 30]]) await fs.utimes(dir, new Date(Date.now() - age * DAY), new Date(Date.now() - age * DAY));
  const setupContext = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await noyau.login(setupContext);
    await noyau.api(setupContext, "PUT", "/api/storage/maintenance", { key: "orphanTranscripts", enabled: true });
  } finally { await setupContext.close(); }
});
test.afterAll(async () => {
  await noyau?.stop();
  if (scratch) await fs.rm(scratch, { recursive: true, force: true });
});

async function open(browser, viewport = { width: 1280, height: 800 }, theme = "noyau") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme }); // the profile theme wins over local storage
  await seedStorage(context, { theme });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=settings&section=stockage`);
  const section = page.locator("#reglages-stockage");
  await expect(section.locator(".storage-maint-head")).toBeVisible({ timeout: 30_000 });
  return { context, page, section };
}

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`storage: usage by category and cleanup preview, ${label}, ${theme}`, async ({ browser }) => {
      const { context, page, section } = await open(browser, viewport, theme);
      const orphan = section.locator('[data-category="orphanTranscripts"]');
      await expect(orphan).toContainText("1 à compresser");
      await expect(section.locator('[data-category="uploads"]').getByRole("switch")).toHaveAttribute("aria-checked", "false");
      await expect(section.locator('[data-category="agentMemory"]').getByRole("switch")).toHaveCount(0);
      await expect(section.locator(".storage-maint-head")).toContainText("Prochain passage");
      await expect(section.getByRole("button", { name: "Libérer de l’espace" })).toBeVisible();
      await test.info().attach("storage-settings", { body: await section.screenshot(), contentType: "image/png" });
      expect(await auditUi(page, { scope: "#reglages-stockage" })).toEqual([]);

      await section.getByRole("button", { name: "Nettoyer maintenant" }).click();
      const preview = section.getByRole("article", { name: "Aperçu du nettoyage" });
      await expect(preview).toContainText(`${orphanId}.jsonl`);
      await expect(preview).toContainText("Rien n'est encore modifié");
      expect(await auditUi(page, { scope: "#reglages-stockage" })).toEqual([]);
      await preview.getByRole("button", { name: "Annuler" }).click();
      await expect(preview).toHaveCount(0);
      await context.close();
    });
  }
}

test("storage: per-category setting, then reversible conversation cleanup", async ({ browser }) => {
  const { context, page, section } = await open(browser);
  const builds = section.locator('[data-category="mobileBuilds"]');
  await builds.getByRole("button", { name: /Délai pour Anciennes versions mobiles/ }).click();
  await page.getByRole("option", { name: "Garder les 3 dernières" }).click();
  await expect(builds).not.toContainText("à supprimer");
  expect((await noyau.api(context, "GET", "/api/storage/maintenance")).categories.find((item) => item.key === "mobileBuilds").keep).toBe(3);

  await section.getByRole("button", { name: "Nettoyer maintenant" }).click();
  const preview = section.getByRole("article", { name: "Aperçu du nettoyage" });
  await preview.getByRole("button", { name: "Lancer le nettoyage" }).click();
  await expect(section.locator(".storage-maint-head")).toContainText("Nettoyage terminé");
  const transcript = path.join(noyau.directory, ".claude", "projects", "-work", `${orphanId}.jsonl`);
  await expect(fs.stat(`${transcript}.gz`)).resolves.toBeTruthy();
  await expect(fs.stat(transcript)).rejects.toThrow();
  await expect(fs.stat(path.join(noyau.directory, "e2e-results", "old-run", "trace.zip"))).rejects.toThrow();
  await expect(fs.stat(path.join(scratch, `claude-${process.getuid()}`, "-work", "stale-session"))).rejects.toThrow();
  expect((await fs.readdir(path.join(noyau.directory, "mobile-builds"))).length).toBe(3);
  await expect(section.locator('[data-category="orphanTranscripts"]')).toContainText("1 fichier compressé");

  // Compressed, the conversation stays in "existing conversations".
  const native = await noyau.api(context, "GET", "/api/native-sessions");
  expect(JSON.stringify(native)).toContain(orphanId);
  expect(await auditUi(page, { scope: "#reglages-stockage" })).toEqual([]);
  await context.close();
});
