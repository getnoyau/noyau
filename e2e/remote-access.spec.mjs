// SPDX-License-Identifier: AGPL-3.0-only
// "Travailler dessus": editor, SSH or clone, reachable from the agent (terminal key, thread menu) and the project header.
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

const VIEWPORTS = [["bureau", { width: 1280, height: 800 }, false], ["téléphone", { width: 390, height: 844 }, true]];

async function boot(page, theme, url) {
  await seedDemo(page, { theme, tourSeen: true });
  await page.goto(url);
}

async function checkDialog(page, { name, viewport, phone, theme, branch }) {
  const dialog = page.getByRole("dialog", { name: "Travailler dessus" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab")).toHaveCount(3);
  const fits = async () => {
    const box = await dialog.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    const small = await dialog.locator("button:visible, select:visible, input[type=text]:visible").evaluateAll((items, min) => items.map((item) => ({ label: item.getAttribute("aria-label") || item.textContent.trim(), height: item.getBoundingClientRect().height })).filter((item) => item.height < min), phone ? 40 : 32);
    expect(small).toEqual([]);
  };
  const audit = async (step) => {
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`remote-${name}-${step}-${phone ? "phone" : "desk"}-${theme}.png`) });
    expect(await auditUi(page, { scope: ".nyra", touchMin: phone ? 40 : undefined })).toEqual([]);
    await fits();
  };

  // Editor: prefilled SSH target from the server, one button to open.
  await expect(dialog.getByRole("tab", { name: "Éditeur" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("combobox", { name: "Connexion" }).selectOption("ssh");
  await expect(dialog.getByRole("textbox", { name: "Adresse SSH de la machine" })).toHaveValue(/^camille@/);
  await expect(dialog.getByRole("button", { name: /^Ouvrir dans VS Code/ })).toBeEnabled();
  await expect(dialog.getByTestId("nyra-editor-cli")).toContainText("code --remote ssh-remote+camille@");
  await audit("editeur");

  // SSH: a shell in the folder and the agent's tmux, both copyable.
  await dialog.getByRole("tab", { name: "SSH" }).click();
  await expect(dialog.getByTestId("nyra-ssh")).toContainText(/^ssh -t camille@\S+ 'cd \/home\/camille\/code\/\w+ && exec "\$SHELL" -l'$/);
  if (name === "agent") {
    await expect(dialog.getByTestId("nyra-tmux")).toContainText("tmux attach -t demo-atlas-checkout");
    await expect(dialog).toContainText("arrive directement à l'agent");
  }
  await dialog.getByRole("button", { name: "Copier : Terminal dans le dossier" }).click();
  await expect(dialog.getByRole("button", { name: "Copier : Terminal dans le dossier" })).toContainText("Copié");
  await audit("ssh");

  // Clone: a credential-free URL, the branch, and a warning for uncommitted work.
  await dialog.getByRole("tab", { name: "Cloner" }).click();
  await expect(dialog.getByTestId("nyra-clone")).toContainText(new RegExp(String.raw`^git clone https://github\.com/demo/\w+\.git && cd \w+ && git checkout ${branch}$`));
  await expect(dialog).toContainText("4 fichiers non commités");
  await audit("clone");
  return dialog;
}

for (const [label, viewport, phone] of VIEWPORTS) for (const theme of ["noyau", "light"]) {
  test(`travailler dessus depuis l'agent (${label}, ${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, locale: "fr-FR", serviceWorkers: "block" });
    await allowClipboard(context);
    const page = await context.newPage();
    await boot(page, theme, "/?demo=1&session=demo-atlas-checkout");
    await page.locator(".terminal-toolbar").waitFor();
    await page.getByRole("button", { name: phone ? "Actions du fil" : "Actions de l’agent", exact: true }).click();
    await page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: /^Travailler dessus/ }).click();
    const dialog = await checkDialog(page, { name: "agent", viewport, phone, theme, branch: "ATL-12-apple-pay" });
    // Uncommitted work: one click opens the ship dialog in the Changes panel.
    await dialog.getByRole("button", { name: "Commiter et pousser d'abord" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Commiter et publier" })).toBeVisible();
    await context.close();
  });

  test(`work on it from the project (${label}, ${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, locale: "fr-FR", serviceWorkers: "block" });
    await allowClipboard(context);
    const page = await context.newPage();
    await boot(page, theme, "/?demo=1&view=projects");
    await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
    await expect(page.locator(".pw-tabs")).toBeVisible();
    if (phone) {
      await page.getByRole("button", { name: "Plus d'actions" }).click();
      await page.getByRole("dialog", { name: /^Actions du projet/ }).getByRole("button", { name: /^Travailler dessus/ }).click();
    } else {
      await page.locator(".pw-head-actions").getByRole("button", { name: "Travailler dessus" }).click();
    }
    const dialog = await checkDialog(page, { name: "projet", viewport, phone, theme, branch: "feat/remises" });
    await expect(dialog).toContainText("Ouvre un agent du projet");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await context.close();
  });
}

test("the terminal VS Code key opens the panel (Shift+click)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page, "noyau", "/?demo=1&session=demo-atlas-checkout");
  await page.locator(".terminal-toolbar").waitFor();
  await page.getByRole("button", { name: "Afficher le terminal" }).first().click();
  const key = page.getByRole("button", { name: "Travailler dessus : éditeur, SSH ou clone" });
  await expect(key).toBeVisible();
  // On localhost a plain click opens the editor at once; Shift+click always shows the choices.
  await key.click({ modifiers: ["Shift"] });
  await expect(page.getByRole("dialog", { name: "Travailler dessus" })).toBeVisible();
});
