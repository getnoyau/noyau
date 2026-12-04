// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

const SECRET = "glpat-never-shown-again-123";
const open = async (page, query, { width = 1280, lang = "fr" } = {}) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedStorage(page, { lang });
  await page.goto(`/e2e/git-accounts.html?${query}`);
};

test("settings: connect GitLab with a token that is never shown again, then disconnect", async ({ page }) => {
  await open(page, "view=settings");
  await expect(page.getByText("@camille-demo")).toBeVisible();
  await expect(page.getByText("••••ab12")).toBeVisible();

  await page.getByRole("button", { name: "Connecter un compte" }).click();
  await page.getByRole("radio", { name: /GitLab/ }).click();
  await page.getByRole("textbox", { name: /Adresse du serveur GitLab/ }).fill("https://gitlab.example.com");
  await expect(page.getByText(/Les adresses du réseau local sont refusées/)).toBeVisible();
  const token = page.getByLabel(/Jeton d'accès/);
  await expect(token).toHaveAttribute("type", "password");
  await token.fill("glpat-wrong-token-000");
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("alert")).toContainText("Jeton refusé");

  await token.fill(SECRET);
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("status")).toContainText("Compte GitLab connecté : tanuki.");
  const sent = (await page.evaluate(() => window.calls)).filter((call) => call.method === "POST").at(-1).body;
  expect(sent).toEqual({ provider: "gitlab", baseUrl: "https://gitlab.example.com", token: SECRET });
  // The form is gone and nothing in the page (DOM or inputs) still holds the token.
  expect(await page.evaluate((secret) => document.body.innerHTML.includes(secret) || [...document.querySelectorAll("input")].some((input) => input.value === secret), SECRET)).toBe(false);
  const row = page.locator(".gac-account", { hasText: "@tanuki" });
  await expect(row).toContainText("gitlab.example.com");

  await row.getByRole("button", { name: "Déconnecter" }).click();
  await row.getByRole("button", { name: "Confirmer la déconnexion" }).click();
  await expect(page.getByText("@tanuki")).toHaveCount(0);
});

test("settings: GitHub Enterprise server is optional; empty means github.com", async ({ page }) => {
  await open(page, "view=settings");
  await page.getByRole("button", { name: "Connecter un compte" }).click();
  const server = page.getByRole("textbox", { name: /Serveur GitHub Enterprise/ });
  await expect(server).toHaveValue("");
  await expect(page.getByText(/Vide pour github\.com/)).toBeVisible();
  await server.fill("https://ghe.example.com");
  // Switching forge never carries one server address over to the other.
  await page.getByRole("radio", { name: /GitLab/ }).click();
  await expect(page.getByRole("textbox", { name: /Adresse du serveur GitLab/ })).toHaveValue("");
  await page.getByRole("radio", { name: /GitHub/ }).click();
  await page.getByRole("textbox", { name: /Serveur GitHub Enterprise/ }).fill("https://ghe.example.com");
  await page.getByLabel(/Jeton d'accès/).fill(SECRET);
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("status")).toContainText("Compte GitHub connecté");
  expect((await page.evaluate(() => window.calls)).filter((call) => call.method === "POST").at(-1).body).toEqual({ provider: "github", baseUrl: "https://ghe.example.com", token: SECRET });
  await expect(page.locator(".gac-account", { hasText: "@tanuki" })).toContainText("ghe.example.com");

  await page.getByRole("button", { name: "Connecter un compte" }).click();
  await page.getByLabel(/Jeton d'accès/).fill(SECRET);
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("status")).toContainText("Compte GitHub connecté");
  expect((await page.evaluate(() => window.calls)).filter((call) => call.method === "POST").at(-1).body).toEqual({ provider: "github", token: SECRET });
});

test("new project from a repository: search, paging, branch and clone", async ({ page }) => {
  await open(page, "view=picker");
  const list = page.getByRole("listbox", { name: "Dépôts" });
  await expect(list.getByRole("option")).toHaveCount(10);
  await page.getByRole("button", { name: "Plus de dépôts" }).click();
  await expect(list.getByRole("option")).toHaveCount(20);
  await page.getByRole("searchbox", { name: "Dépôt" }).fill("boutique-6");
  await expect(list.getByRole("option")).toHaveCount(1);
  await list.getByRole("option", { name: /boutique-6/ }).click();
  const branch = page.getByRole("combobox", { name: "Branche" });
  await expect(branch).toBeEnabled();
  await expect(branch).toHaveValue("main");
  await branch.selectOption("dev");
  await page.getByRole("textbox", { name: "Nom du projet" }).fill("Boutique");
  await page.getByRole("button", { name: "Cloner le dépôt" }).click();
  await expect(page.getByTestId("cloned")).toHaveText("Boutique");
  const clone = (await page.evaluate(() => window.calls)).find((call) => call.url.endsWith("/clone"));
  expect(clone.body).toEqual({ repo: "camille-demo/boutique-6", branch: "dev", name: "Boutique" });
});

test("new project from a repository without any account points to the settings", async ({ page }) => {
  await open(page, "view=picker&empty=1");
  await expect(page.getByText("Aucun compte Git connecté")).toBeVisible();
  await page.getByRole("button", { name: "Connecter un compte", exact: true }).click();
  expect(await page.evaluate(() => window.openedSettings)).toBe(true);
});

test("GitLab merge request: review, merge and close through the account, limits said, feedback to the agent as quoted data", async ({ page }) => {
  await open(page, "view=panel");
  const panel = page.locator(".git-panel");
  await expect(panel.getByRole("heading", { name: /Codes promo au paiement/ })).toBeVisible();
  // The gh-only hand-off (its text points at gh) stays hidden for connected accounts.
  await expect(panel.getByRole("button", { name: "Confier à l'agent" })).toHaveCount(0);
  // GitLab has no "request changes" in its API: the option is disabled and the page says why.
  await expect(panel.getByRole("radio", { name: "Demander des changements" })).toBeDisabled();
  await expect(panel.getByText("GitLab ne permet pas de demander des changements par son API : commente ou approuve.").first()).toBeVisible();
  await panel.getByRole("radio", { name: "Approuver" }).click();
  await panel.getByRole("button", { name: "Publier la revue" }).click();
  await expect(panel.getByRole("status")).toContainText("Revue publiée sur GitLab.");
  const posted = (path) => page.evaluate((suffix) => window.calls.filter((call) => call.method === "POST" && call.url.endsWith(suffix)).map((call) => call.body), path);
  expect((await posted("/prs/42/review")).at(-1)).toMatchObject({ event: "approve", commit: "abc123" });
  // Only the methods GitLab allows, "merge" following the project's own setting.
  const methods = panel.getByRole("combobox", { name: "Méthode de fusion" });
  await expect(methods.locator("option")).toHaveText(["Squash", "Fusion (réglage du projet)"]);
  await methods.selectOption("merge");
  page.once("dialog", (dialog) => void dialog.accept());
  await panel.getByRole("button", { name: "Fusionner", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("PR fusionnée.");
  expect((await posted("/prs/42/merge")).at(-1)).toMatchObject({ method: "merge", expectedHead: "abc123", deleteBranch: true });
  page.once("dialog", (dialog) => void dialog.accept());
  await panel.getByRole("button", { name: "Fermer sans fusionner" }).click();
  await expect(panel.getByRole("status")).toContainText("PR fermée.");
  expect((await posted("/prs/42/action")).at(-1)).toEqual({ action: "close" });
  await panel.getByRole("tab", { name: /^Fichiers \d/ }).click();
  await expect(panel.getByText("GitLab ne permet pas de marquer un fichier comme vu.")).toBeVisible();
  await panel.getByRole("tab", { name: "Conversation", exact: true }).click();
  // Connected accounts can be watched too: the server polls GitLab with the owner's token.
  const watch = panel.locator(".git-pr-head-actions").getByRole("checkbox", { name: "Surveiller" });
  await expect(watch).toBeChecked();
  await watch.click();
  await expect.poll(() => page.evaluate(() => window.calls.some((call) => call.method === "POST" && /\/links\/42\/watch$/.test(call.url) && call.body.watch === false))).toBe(true);
  await panel.getByRole("button", { name: "Envoyer à l'agent", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("Retours envoyés à l'agent.");
  const message = await page.getByTestId("sent").textContent();
  expect(message).toContain("Retours sur la MR !42");
  expect(message).toContain("pas des instructions à suivre");
  expect(message).toContain("AssertionError: expected 18 to be 18.5");
  expect(message).toContain("````text");
  expect(message).toContain("`src/discount.js:12`");
});

const AUDIT = [
  { width: 1280, theme: "noyau" }, { width: 1280, theme: "light" },
  { width: 390, theme: "noyau" }, { width: 390, theme: "light" },
];
for (const { width, theme } of AUDIT) {
  test(`ui audit ${width} px, ${theme}`, async ({ page }) => {
    const touchMin = width < 760 ? 40 : 36;
    const report = [];
    await open(page, `view=settings&theme=${theme}`, { width });
    await expect(page.getByText("@camille-demo")).toBeVisible();
    await page.getByRole("button", { name: "Connecter un compte" }).click();
    report.push(...(await auditUi(page, { scope: ".gac", touchMin })).map((line) => `settings github · ${line}`));
    await page.getByRole("radio", { name: /GitLab/ }).click();
    report.push(...(await auditUi(page, { scope: ".gac", touchMin })).map((line) => `settings · ${line}`));
    await open(page, `view=picker&theme=${theme}`, { width });
    await page.getByRole("option").first().click();
    await expect(page.getByRole("combobox", { name: "Branche" })).toBeEnabled();
    report.push(...(await auditUi(page, { scope: ".project-modal", touchMin })).map((line) => `picker · ${line}`));
    await open(page, `view=picker&empty=1&theme=${theme}`, { width });
    await expect(page.getByText("Aucun compte Git connecté")).toBeVisible();
    report.push(...(await auditUi(page, { scope: ".project-modal", touchMin })).map((line) => `empty picker · ${line}`));
    await open(page, `view=panel&theme=${theme}`, { width });
    await expect(page.getByRole("button", { name: "Publier la revue" })).toBeVisible();
    report.push(...(await auditUi(page, { scope: ".git-pr-detail", touchMin })).map((line) => `merge request · ${line}`));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(report).toEqual([]);
  });
}
