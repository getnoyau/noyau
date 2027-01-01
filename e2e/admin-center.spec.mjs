// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});

test("admin centre: invite a user, manage an account, revoke a share, read the log", async ({ page, context }) => {
  await allowClipboard(context);
  await page.goto("/e2e/admin-center.html");
  await expect(page.locator(".nyadm-user").first()).toContainText("Orbit");
  await expect(page.locator(".nyadm-user", { hasText: "Lou" }).getByText("Désactivé", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Nouvel utilisateur" }).click();
  await page.getByRole("textbox", { name: "Nom" }).fill("Kim");
  await page.getByRole("button", { name: "Créer et inviter" }).click();
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.method === "POST").body).toEqual({ name: "Kim", email: null, role: "user", password: null });
  await expect(page.getByRole("status")).toContainText("Lien d'invitation pour Kim");
  await page.getByRole("button", { name: "Copier le lien d'invitation" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/\?invite=inv-a{20}$/);
  await page.getByRole("button", { name: "J'ai copié le lien" }).click();
  await expect(page.locator("body")).not.toContainText("inv-aaaa");
  await expect(page.locator(".nyadm-user", { hasText: "Kim" }).getByText("Invitation en attente")).toBeVisible();

  const sam = page.locator(".nyadm-user", { hasText: "Sam" });
  await sam.locator("summary").click();
  await sam.getByRole("switch", { name: "Compte actif de Sam" }).click();
  await expect(sam.getByText("Désactivé", { exact: true })).toBeVisible();
  await sam.getByRole("button", { name: "Supprimer", exact: true }).click();
  await sam.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(page.locator(".nyadm-user", { hasText: "Sam" })).toHaveCount(0);

  const alex = page.locator(".nyadm-user", { hasText: "Alex" });
  await alex.locator("summary").click();
  await expect(alex.getByRole("switch")).toBeDisabled();
  await expect(alex.getByRole("button", { name: "Supprimer" })).toHaveCount(0);

  await expect(page.locator(".nyadm-share", { hasText: "Orbit / Maquettes" })).toContainText("sauf Lou");
  await expect(page.locator(".nyadm-share", { hasText: "Recettes" })).toContainText("Carnet · de Alex");
  const note = page.locator(".nyadm-share", { hasText: "Idées de voyage" });
  await expect(note).toContainText("Note · de Lou");
  await note.getByRole("button", { name: "Retirer Alex de Idées de voyage" }).click();
  await note.getByRole("button", { name: "Confirmer le retrait de Alex" }).click();
  await expect(page.locator(".nyadm-share", { hasText: "Idées de voyage" })).toHaveCount(0);
  const atlas = page.locator(".nyadm-share", { hasText: "Atlas" });
  await atlas.getByRole("button", { name: "Retirer Lou de Atlas" }).click();
  await atlas.getByRole("button", { name: "Confirmer le retrait de Lou" }).click();
  await expect(atlas.locator(".nyadm-person", { hasText: "Lou" })).toHaveCount(0);
  await expect(page.locator(".nyadm-audit")).toContainText("Alex a retiré Lou d'un partage");
  await expect(page.locator(".nyadm-audit")).toContainText("Alex a créé le compte Kim");
});

test("admin centre: approve a sign-up, reset link, limits, sessions and sign-in rules", async ({ page, context }) => {
  await allowClipboard(context);
  await page.goto("/e2e/admin-center.html");
  const calls = (pattern) => page.evaluate((source) => window.apiCalls.filter((call) => new RegExp(source).test(call.url) && call.method !== "GET"), pattern);
  const orbit = page.locator(".nyadm-user", { hasText: "Orbit" });
  await expect(page.getByText("1 inscription à valider")).toBeVisible();
  await expect(orbit.getByText("À valider", { exact: true })).toBeVisible();
  await orbit.getByRole("button", { name: "Valider" }).click();
  await expect(orbit.getByText("À valider", { exact: true })).toHaveCount(0);
  await expect(page.getByText("1 inscription à valider")).toHaveCount(0);

  const sam = page.locator(".nyadm-user", { hasText: "Sam" });
  await sam.locator("summary").click();
  await expect(sam.getByRole("button", { name: "Créer un lien", exact: true })).toHaveCount(0);
  await sam.getByRole("button", { name: "Créer un lien de réinitialisation" }).click();
  await expect(page.getByRole("status")).toContainText("Lien de réinitialisation pour Sam");
  await page.getByRole("button", { name: "Copier le lien de réinitialisation" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/\?invite=inv-c{20}$/);
  await expect(sam.getByText("Réinitialisation en cours")).toBeVisible();
  await sam.getByRole("button", { name: "Déconnecter partout" }).click();
  await sam.getByRole("button", { name: "Confirmer la déconnexion" }).click();
  await expect(sam).toContainText("Aucune session ouverte.");
  expect((await calls("/sign-out$")).map((call) => call.url)).toEqual(["/api/admin/users/sam/sign-out"]);

  if (!(await orbit.evaluate((node) => node.open))) await orbit.locator("summary").click();
  const engines = orbit.getByRole("group", { name: "Moteurs autorisés pour Orbit" });
  await engines.getByRole("button", { name: "Codex" }).click();
  await orbit.getByRole("spinbutton").fill("2");
  await orbit.getByRole("button", { name: "Enregistrer", exact: true }).click();
  expect((await calls("/users/orbit$")).at(-1).body).toEqual({ limits: { engines: ["claude", "antigravity"], maxAgents: 2 } });

  // Rights: none for a new account; agent-related rights stay greyed out while Agents is off.
  await expect(orbit.locator(".nyadm-chip.trusted")).toHaveCount(0);
  await expect(orbit.getByRole("switch", { name: "Accès complet pour Orbit" })).toBeDisabled();
  await expect(orbit.getByRole("switch", { name: "Coffre pour Orbit" })).toBeEnabled();
  await orbit.getByRole("switch", { name: "Agents pour Orbit", exact: true }).click();
  expect((await calls("/users/orbit$")).at(-1).body).toEqual({ grants: { agents: true } });
  await expect(orbit.locator(".nyadm-warn")).toContainText("peuvent lire tout ce que la machine contient");
  await expect(orbit.locator(".nyadm-chip.trusted")).toHaveText("Agents de confiance");
  await expect(orbit.getByRole("switch", { name: "Accès complet pour Orbit" })).toBeEnabled();
  await expect(orbit.getByRole("switch", { name: "Accès complet pour Orbit" })).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".nyadm-user", { hasText: "Lou" }).locator(".nyadm-chip.trusted")).toBeVisible();
  await expect(page.locator(".nyadm-user", { hasText: "Alex" }).first().locator(".nyadm-chip.trusted")).toHaveCount(0);

  const sessions = page.locator(".nyadm-sessions");
  await expect(sessions.locator("li")).toHaveCount(2);
  await expect(sessions.locator("li", { hasText: "Firefox" })).toContainText("Cette session");
  const signOut = sessions.locator("li", { hasText: "Safari" }).getByRole("button");
  await expect(signOut).toHaveText("Se déconnecter");
  await signOut.click();
  await expect(signOut).not.toHaveText("Se déconnecter");
  await signOut.click();
  await expect(sessions.locator("li")).toHaveCount(1);

  await page.getByRole("switch", { name: "Choix du profil à la connexion" }).click();
  expect((await calls("/api/admin/settings")).at(-1).body).toEqual({ picker: true });
  await expect(page.locator(".nyadm-audit")).toContainText("Alex a validé l'inscription de Orbit");
  await expect(page.locator(".nyadm-audit")).toContainText("Alex a créé un lien de réinitialisation pour Sam");
});
