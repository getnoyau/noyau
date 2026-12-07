// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

const prompt = { question: "Bash command git merge --ff-only fix/token-race Do you want to proceed?", steps: [], multi: false, fingerprint: "fp-merge", options: [
  { index: 1, label: "Yes", description: "", checked: null, freeText: false },
  { index: 2, label: "No", description: "", checked: null, freeText: false },
] };
const tools = [
  { id: "w1", kind: "read", name: "Read", title: "checkout.js", status: "ok", at: 1700000000500, endedAt: 1700000000600 },
  { id: "w2", kind: "command", name: "Bash", title: "npm test", command: "npm test -- checkout", status: "running", at: 1700000000700 },
];
const planSteps = { done: 1, total: 3, steps: [{ title: "Lire le panier", status: "done" }, { title: "Corriger l’arrondi", status: "in_progress" }, { title: "Lancer les tests", status: "pending" }] };
const messages = [
  { direction: "in", kind: "founder", text: "Corrige l’arrondi du panier", at: 1700000000000 },
  { direction: "out", kind: "reply", text: "Je corrige l’arrondi.\n\nOn arrondit au centime supérieur ou au plus proche ?", at: 1700000000400 },
];

async function open(page, { width, theme, persona = "developer" }) {
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(({ prompt, tools, planSteps, messages, persona }) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:appearance", JSON.stringify({ persona }));
    window.fixtureStatus = "working";
    window.fixtureMessages = messages;
    window.fixtureExtra = { tools, panePrompt: prompt, planSteps, activity: "PASS checkout.test.js\nRunning 12 tests…" };
  }, { prompt, tools, planSteps, messages, persona });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  await expect(page.getByText("Je corrige l’arrondi.")).toBeVisible();
  await expect(page.locator(".ny-loading")).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
}

const workbench = (page) => page.locator(".agent-workbench");

for (const theme of ["noyau", "light"]) {
  test(`desktop workbench: pending first, every pane audited (1280px, ${theme})`, async ({ page }) => {
    await open(page, { width: 1280, theme });
    const panel = workbench(page);
    // What waits for the founder comes first: the approval and the open question.
    const pending = panel.getByRole("tab", { name: "Vous attend · 2" });
    await expect(pending).toHaveAttribute("aria-selected", "true");
    await expect(panel.locator(".agent-workbench-pending-item")).toHaveCount(2);
    await expect(panel.locator(".agent-workbench-pending-item.is-question")).toContainText("au plus proche");
    await expect(panel.locator(".agent-workbench-pending-item.is-approval code")).toContainText("git merge --ff-only");
    await page.screenshot({ path: shotPath(`workbench-pending-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);

    await panel.getByRole("tab", { name: /^Plan/ }).click();
    await expect(panel.locator(".agent-chat-step")).toHaveCount(3);
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);

    await panel.getByRole("tab", { name: "Terminal" }).click();
    await expect(panel.locator(".agent-workbench-live")).toContainText("Running 12 tests");
    await expect(panel.locator(".agent-workbench-calls li")).toHaveCount(2);
    await expect(panel.locator(".agent-workbench-calls li").first()).toContainText("npm test -- checkout");
    await page.screenshot({ path: shotPath(`workbench-activity-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);

    await panel.getByRole("tab", { name: "Historique" }).click();
    await expect(panel.locator(".agent-chat-timeline-item")).not.toHaveCount(0);
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);

    // Resizable from the keyboard, remembered across reloads.
    const handle = panel.getByRole("separator", { name: "Redimensionner le panneau latéral" });
    const before = Number(await handle.getAttribute("aria-valuenow"));
    await handle.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", String(before + 16));
    expect(await page.evaluate(() => localStorage.getItem("noyau:workbench-width"))).toBe(String(before + 16));

    // Folded: a rail of icons that keeps the pending count in sight.
    await panel.getByRole("button", { name: "Masquer le panneau latéral" }).click();
    const rail = page.locator(".agent-workbench-rail");
    await expect(rail.getByRole("button", { name: "Vous attend · 2" })).toBeVisible();
    await page.screenshot({ path: shotPath(`workbench-rail-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);
    await rail.getByRole("button", { name: /^Plan/ }).click();
    await expect(panel.getByRole("tab", { name: /^Plan/ })).toHaveAttribute("aria-selected", "true");
  });

  test(`phone workbench opens as a full drawer (390px, ${theme})`, async ({ page }) => {
    await open(page, { width: 390, theme });
    await expect(page.locator(".agent-chat-timeline-drawer")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "requests" } })));
    const drawer = page.locator(".agent-chat-timeline-drawer");
    await expect(drawer.getByRole("tab", { name: "Historique" })).toHaveAttribute("aria-selected", "true");
    await drawer.getByRole("tab", { name: "Vous attend · 2" }).click();
    await expect(drawer.locator(".agent-workbench-pending-item")).toHaveCount(2);
    await page.screenshot({ path: shotPath(`workbench-pending-390-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-chat-timeline-drawer" })).toEqual([]);
    // Answering a question closes the drawer and quotes it in the composer.
    await drawer.locator(".agent-workbench-pending-item.is-question").getByRole("button", { name: "Répondre" }).click();
    await expect(page.locator(".agent-chat-timeline-drawer")).toHaveCount(0);
  });
}

test("non-developer profile: activity instead of terminal, no raw commands", async ({ page }) => {
  await open(page, { width: 1280, theme: "noyau", persona: "builder" });
  const panel = workbench(page);
  await expect(panel.getByRole("tab", { name: "Terminal" })).toHaveCount(0);
  await panel.getByRole("tab", { name: "Activité" }).click();
  await expect(panel.locator(".agent-workbench-calls li").first()).toContainText("npm test");
  await expect(panel.locator(".agent-workbench-calls li").first()).not.toContainText("-- checkout");
  await expect(panel.getByRole("button", { name: "Afficher le terminal" })).toHaveCount(0);
});
