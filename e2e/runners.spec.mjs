// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const shots = process.env.RUNNERS_CAPTURE;

test("runners: appairage, assistant de partage, clés copiées sans affichage, accès et journal", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  await page.goto("/e2e/runners.html");
  const atlas = page.locator(".nyr-runner", { hasText: "Atlas" });
  await expect(atlas).toContainText("En ligne");
  await expect(atlas).toContainText("Windows x64");
  await expect(page.locator(".nyr-runner", { hasText: "Orbit" })).toContainText("Hors ligne");
  await expect(page.locator("body")).not.toContainText("nrk_");

  await atlas.getByRole("button", { name: "Copier la clé" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^nrk_/);

  await atlas.getByRole("tab", { name: "Partager un logiciel" }).click();
  await expect(atlas.getByRole("option", { name: /Unity/ })).toContainText("Installé");
  await expect(atlas.getByRole("option", { name: /Blender/ })).toContainText("Partagé");
  await expect(atlas.locator(".nyr-code pre")).toContainText('LOCALAPPDATA\\noyau-runner\\noyau-runner.mjs" share mcp unity');

  await atlas.getByRole("switch", { name: "Autoriser Ollama" }).click();
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.method === "PATCH").body).toEqual({ disabled: ["ollama"] });
  await expect(atlas.getByRole("button", { name: "Copier la clé" })).toHaveCount(0);

  await atlas.getByRole("tab", { name: "Accès" }).click();
  await atlas.getByRole("combobox", { name: "Qui peut l'utiliser" }).selectOption("users");
  await atlas.getByRole("combobox", { name: "Sam" }).selectOption("write");
  expect((await page.evaluate(() => window.apiCalls)).filter((call) => call.method === "PATCH").at(-1).body).toEqual({ sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } });

  await atlas.getByRole("tab", { name: "Journal" }).click();
  await expect(atlas.locator(".nyr-audit li.denied")).toContainText("Refus");

  await page.getByRole("button", { name: "Relier une machine" }).click();
  await expect(page.getByRole("status")).toContainText("K7QM-4XPA");
  await expect(page.locator(".nyr-pairing pre")).toContainText("install.sh | sh -s -- K7QM-4XPA");
  await page.getByRole("tab", { name: "Windows (PowerShell)" }).click();
  await expect(page.locator(".nyr-pairing pre")).toContainText("install.ps1");

  await atlas.getByRole("button", { name: "Révoquer" }).click();
  await atlas.getByRole("button", { name: "Confirmer la révocation" }).click();
  await expect(page.locator(".nyr-runner", { hasText: "Atlas" })).toHaveCount(0);
});

for (const theme of ["noyau", "light"]) {
  for (const [device, viewport] of [["bureau", { width: 1280, height: 900 }], ["telephone", { width: 390, height: 844 }]]) {
    test(`runners ${device} ${theme} : tient dans l'écran`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
      await page.goto(`/e2e/runners.html?theme=${theme}`);
      const atlas = page.locator(".nyr-runner", { hasText: "Atlas" });
      await atlas.getByRole("tab", { name: "Partager un logiciel" }).click();
      await page.getByRole("button", { name: "Relier une machine" }).click();
      await expect(page.getByRole("status")).toContainText("K7QM-4XPA");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await expect(atlas.locator(".nyr-runner-title small")).toContainText("Mise à jour auto signée");
      await expect(page.locator(".nyr-runner", { hasText: "Orbit" }).locator(".nyr-runner-title small")).toContainText("Mise à jour auto désactivée");
      expect(await auditUi(page, { scope: ".nyr-runner-head" })).toEqual([]);
      if (shots) await page.screenshot({ path: `${shots}/runners-${device}-${theme}.png`, fullPage: true });
    });
  }
}
