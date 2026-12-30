// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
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

test("appearance: choices preview live and are saved only on Apply", async ({ page }) => {
  await page.goto("/e2e/admin-center.html");
  const patches = () => page.evaluate(() => window.apiCalls.filter((call) => call.url === "/api/profiles/alex"));
  await page.getByRole("radio", { name: "Accent #f472b6" }).click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--green").trim())).toBe("#f472b6");
  await page.getByRole("radio", { name: "Compacte" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await page.getByRole("radio", { name: "Château" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "moving-castle");
  const bar = page.locator(".nyap-draft");
  await expect(bar).toContainText("Pas encore enregistré");
  expect(await patches()).toEqual([]);
  // Cancel restores the saved appearance, sending nothing.
  await bar.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "noyau");
  await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable");
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--green"))).toBe("");
  await expect(bar).toHaveCount(0);
  expect(await patches()).toEqual([]);
  await page.getByRole("radio", { name: "Compacte" }).click();
  await page.getByRole("switch", { name: "Suivre l'appareil" }).click();
  await page.getByRole("radio", { name: "Large", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-thread-width", "wide");
  await page.getByRole("radio", { name: "Grand", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-thread-text", "large");
  await page.getByRole("button", { name: "Profil" }).click();
  await page.getByRole("option", { name: "Créateur & fondateur" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-persona", "builder");
  await bar.getByRole("button", { name: "Appliquer" }).click();
  await expect(bar).toHaveCount(0);
  const sent = await patches();
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ theme: "noyau", appearance: { mode: "system", accent: null, density: "compact", font: "default", threadWidth: "wide", threadText: "large", persona: "builder" } });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:appearance")).density)).toBe("compact");
});

test("appearance: copy another account's theme, previewed before applying", async ({ page }) => {
  await page.goto("/e2e/admin-center.html");
  await page.getByRole("button", { name: "Copier le thème d'un compte" }).click();
  await expect(page.getByRole("option", { name: /^Kim/ })).toHaveCount(0);
  await page.getByRole("option", { name: "Sam · Thème clair" }).click();
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(html).toHaveAttribute("data-density", "spacious");
  await expect(html).toHaveAttribute("data-font", "serif");
  await expect(page.getByRole("radio", { name: "Thème clair" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".nyap-draft strong")).toHaveText("Aperçu du thème de Sam");
  await page.locator(".nyap-draft").getByRole("button", { name: "Appliquer" }).click();
  const sent = (await page.evaluate(() => window.apiCalls)).filter((call) => call.url === "/api/profiles/alex");
  expect(sent.map((call) => call.body)).toEqual([{ theme: "light", appearance: { mode: "theme", accent: "#60a5fa", density: "spacious", font: "serif", threadWidth: "comfort", threadText: "default", persona: "developer" } }]);
  expect(await page.evaluate(() => localStorage.getItem("noyau:theme"))).toBe("light");
});

test("system mode follows a light device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/e2e/admin-center.html?theme=moving-castle");
  await page.getByRole("switch", { name: "Suivre l'appareil" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "moving-castle");
});

test("mobile: the admin centre fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/admin-center.html");
  await page.getByRole("button", { name: "Nouvel utilisateur" }).click();
  await page.locator(".nyadm-user", { hasText: "Sam" }).locator("summary").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`without bwrap (${width} px, ${theme}): clear alert and member reactivation explicitly confirmed`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/admin-center.html?sandbox=0&theme=${theme}`);
    const alert = page.locator(".nyadm-unisolated");
    await expect(alert).toContainText("Multi-utilisateurs non isolé");
    await expect(alert).toContainText("sudo apt install bubblewrap");
    expect(await auditUi(page, { scope: ".nyadm-unisolated" })).toEqual([]);

    const lou = page.locator(".nyadm-user", { hasText: "Lou" });
    await lou.locator("summary").click();
    await lou.getByRole("switch", { name: "Compte actif de Lou" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Activer sans isolation" });
    await expect(confirm).toContainText("Sans bwrap, Lou agirait sur la machine");
    await expect(lou.getByText("Désactivé", { exact: true })).toBeVisible();
    expect(await auditUi(page, { scope: ".nyadm-unsafe" })).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`sans-bwrap-${width}-${theme}.png`), fullPage: false });

    await confirm.getByRole("button", { name: "Annuler" }).click();
    await expect(confirm).toHaveCount(0);
    await lou.getByRole("switch", { name: "Compte actif de Lou" }).click();
    await confirm.getByRole("button", { name: "Activer sans isolation" }).click();
    await expect(lou.getByText("Désactivé", { exact: true })).toHaveCount(0);
    const patches = await page.evaluate(() => window.apiCalls.filter((call) => call.method === "PATCH").map((call) => call.body));
    expect(patches).toEqual([{ disabled: false }, { disabled: false }, { disabled: false, confirmUnsandboxed: true }]);
  });
}

test("with sandbox: no isolation alert", async ({ page }) => {
  await page.goto("/e2e/admin-center.html?sandbox=1");
  await expect(page.locator(".nyadm-user").first()).toBeVisible();
  await expect(page.locator(".nyadm-unisolated")).toHaveCount(0);
});

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`members' engine access: shared subscription by default, Console key, per-member choice ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/admin-center.html?theme=${theme}`);
    const touchMin = width < 760 ? 40 : 36;
    const puts = async () => (await page.evaluate(() => window.apiCalls)).filter((call) => call.url === "/api/admin/settings" && call.method === "PUT").map((call) => call.body);
    const card = page.locator(".nyadm-access");
    const mode = card.getByRole("button", { name: /Accès des membres aux moteurs$/ });
    const warning = card.locator(".nyadm-access-mode .nyadm-terms");
    // The default, recommended like auto-switch, under a warning that never goes away.
    await expect(mode).toContainText("Abonnement partagé (recommandé)");
    await expect(warning).toContainText("conditions d'utilisation d'Anthropic");
    await expect(warning).toContainText("lisibles depuis la sandbox d'un membre");
    await expect(warning).toContainText("tu peux le désactiver à tout moment");
    // The visible switch is small; its pseudo-element provides the 44px touch target.
    expect(await auditUi(page, { scope: ".nyadm-access", touchMin, ignore: [".ny-switch"] })).toEqual([]);

    // Test-only value in the Console key format.
    await card.getByLabel("Clé API Console", { exact: true }).fill(`sk-ant-api03-${"t".repeat(36)}wxyz`);
    await card.getByRole("button", { name: "Enregistrer" }).click();
    await expect(card.locator(".nyadm-apikey .nyadm-chip")).toHaveText("Clé …wxyz");
    await expect(card.getByLabel("Clé API Console", { exact: true })).toHaveValue("");
    await mode.click();
    await expect(page.getByRole("option", { name: "Clé API Console (recommandé)" })).toHaveCount(0);
    await page.getByRole("option", { name: "Clé API Console", exact: true }).click();
    expect((await puts()).at(-1)).toEqual({ memberAccess: "apiKey" });
    await expect(card).toContainText("la clé et tes abonnements restent hors de la sandbox");
    await expect(warning).toBeVisible();
    expect(await auditUi(page, { scope: ".nyadm-access", touchMin, ignore: [".ny-switch"] })).toEqual([]);

    // Turning sharing back on takes one click: no blocking confirmation.
    await mode.click();
    await page.getByRole("option", { name: "Abonnement partagé (recommandé)" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect((await puts()).at(-1)).toEqual({ memberAccess: "subscription" });
    await expect(warning).toBeVisible();
    expect(await auditUi(page, { scope: ".nyadm-access", touchMin, ignore: [".ny-switch"] })).toEqual([]);
    await card.screenshot({ path: test.info().outputPath(`access-${width}-${theme}.png`) });

    const lou = page.locator(".nyadm-user", { hasText: "Lou" });
    await lou.locator("summary").click();
    const own = lou.getByRole("button", { name: /Accès aux moteurs de Lou$/ });
    await expect(own).toContainText("Réglage de l'instance : Abonnement partagé");
    await own.click();
    await page.getByRole("option", { name: "Clé API Console", exact: true }).click();
    expect((await puts()).at(-1)).toEqual({ memberAccessOverride: { profileId: "lou", mode: "apiKey" } });
    await expect(own).toContainText("Clé API Console");
    const row = lou.locator("article", { hasText: "Accès aux moteurs" });
    await expect(row.locator(".nyadm-terms")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".nyadm-user[open]", touchMin, ignore: [".ny-switch"] })).toEqual([]);
    await row.screenshot({ path: test.info().outputPath(`member-${width}-${theme}.png`) });
    await expect(page.locator(".nyadm-user", { hasText: "Sam" }).getByRole("button", { name: /Accès aux moteurs de Sam$/ })).toHaveCount(0);
  });
}

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`appearance: profile choice passes the UI audit (${width} px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedStorage(page, { demo: true, theme, demoTheme: theme, tourSeen: true });
    await page.goto("/?demo=1&view=settings&section=apparence", { timeout: 60_000 });
    const row = page.locator(".nyap-persona");
    await row.scrollIntoViewIfNeeded({ timeout: 30_000 });
    expect(await auditUi(page, { scope: ".ny-theme-picker ~ article" })).toEqual([]);
    await row.screenshot({ path: test.info().outputPath(`persona-${width}-${theme}.png`) });
  });
}

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`SSO identities to link: linked or dismissed by an administrator (${width} px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/admin-center.html?sso=1&theme=${theme}`);
    const list = page.locator(".nyadm-oidc-links");
    await list.scrollIntoViewIfNeeded();
    await expect(list.getByText("Identité : b7f0")).toBeVisible();
    await waitForAnimations(page);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sso-links-${width}-${theme}.png` });
    expect(await auditUi(page, { scope: ".nyadm-oidc-links" })).toEqual([]);
    await list.getByRole("button", { name: "Lier à Sam" }).click();
    await expect(list.getByText("Sam Example")).toHaveCount(0);
    await list.locator("article button").first().click();
    await expect(list).toHaveCount(0);
    const calls = await page.evaluate(() => window.apiCalls.filter((call) => call.method === "POST").map((call) => call.url));
    expect(calls).toEqual(["/api/admin/oidc/link-requests/r-sam/link", "/api/admin/oidc/link-requests/r-lou/dismiss"]);
  });
}
