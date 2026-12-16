// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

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
  test(`desktop workbench: stacked modules on the Overview, panes behind icons (1280px, ${theme})`, async ({ page }) => {
    await open(page, { width: 1280, theme });
    const panel = workbench(page);
    // The Overview carries the pending count and stacks what waits, the plan, the terminal and the history.
    await expect(panel.getByRole("tab", { name: "Vue d’ensemble · 2" })).toHaveAttribute("aria-selected", "true");
    const modules = panel.locator(".agent-workbench-module");
    await expect(modules).toHaveCount(4);
    await expect(panel.getByRole("button", { name: "Vous attend · 2" })).toHaveAttribute("aria-expanded", "true");
    await expect(panel.locator(".agent-workbench-pending-item")).toHaveCount(2);
    await expect(panel.locator(".agent-workbench-pending-item.is-question")).toContainText("au plus proche");
    await expect(panel.locator(".agent-workbench-pending-item.is-approval code")).toContainText("git merge --ff-only");
    await expect(panel.locator(".agent-chat-step")).toHaveCount(3);
    await expect(panel.locator(".agent-workbench-live")).toContainText("Running 12 tests");
    await expect(panel.locator(".agent-workbench-calls li").first()).toContainText("npm test -- checkout");
    await expect(panel.locator(".agent-chat-timeline-item")).not.toHaveCount(0);
    // The last open module (History) fills the column down to the bottom.
    const [stack, last] = [await panel.locator(".agent-workbench-stack").boundingBox(), await modules.last().boundingBox()];
    expect(Math.abs(stack.y + stack.height - (last.y + last.height))).toBeLessThan(2);
    await page.screenshot({ path: shotPath(`workbench-overview-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);

    // A module folds from its header, and stays folded after a reload.
    await panel.getByRole("button", { name: /^Terminal/ }).click();
    await expect(panel.locator(".agent-workbench-live")).toHaveCount(0);
    await page.reload();
    await expect(workbench(page).getByRole("button", { name: /^Terminal/ })).toHaveAttribute("aria-expanded", "false");
    // Asked for by name (old links), a module unfolds on the Overview.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "activity" } })));
    await expect(workbench(page).locator(".agent-workbench-live")).toBeVisible();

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
    await expect(rail.getByRole("button", { name: "Vue d’ensemble · 2" })).toBeVisible();
    await page.screenshot({ path: shotPath(`workbench-rail-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);
    await rail.getByRole("button", { name: "Vue d’ensemble · 2" }).click();
    await expect(panel.getByRole("tab", { name: "Vue d’ensemble · 2" })).toHaveAttribute("aria-selected", "true");
  });

  test(`nothing pending: one line, no empty column (1280px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.addInitScript(() => {
      localStorage.setItem("noyau:lang", "fr");
      window.fixtureStatus = "available";
      window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Lis le panier", at: 1700000000000 }, { direction: "out", kind: "reply", text: "Panier lu.", at: 1700000000400 }];
      window.fixtureExtra = {};
    });
    await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
    await expect(page.locator(".agent-chat-message.assistant").getByText("Panier lu.")).toBeVisible();
    const panel = workbench(page);
    const line = panel.locator(".agent-workbench-module.is-empty");
    await expect(line).toHaveText("Rien ne vous attend.");
    expect((await line.boundingBox()).height).toBeLessThanOrEqual(40);
    // No plan shared: no Plan module.
    await expect(panel.locator(".mod-plan")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);
  });

  test(`phone workbench opens as a full drawer (390px, ${theme})`, async ({ page }) => {
    await open(page, { width: 390, theme });
    await expect(page.locator(".agent-chat-timeline-drawer")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "requests" } })));
    const drawer = page.locator(".agent-chat-timeline-drawer");
    await expect(drawer.getByRole("tab", { name: "Vue d’ensemble · 2" })).toHaveAttribute("aria-selected", "true");
    await expect(drawer.locator(".agent-chat-timeline-item").first()).toBeVisible();
    await expect(drawer.locator(".agent-workbench-pending-item")).toHaveCount(2);
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`workbench-overview-390-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-chat-timeline-drawer" })).toEqual([]);
    // Answering a question closes the drawer and quotes it in the composer.
    await drawer.locator(".agent-workbench-pending-item.is-question").getByRole("button", { name: "Répondre" }).click();
    await expect(page.locator(".agent-chat-timeline-drawer")).toHaveCount(0);
  });
}

test("non-developer profile: activity instead of terminal, no raw commands", async ({ page }) => {
  await open(page, { width: 1280, theme: "noyau", persona: "builder" });
  const panel = workbench(page);
  await expect(panel.getByRole("button", { name: /^Terminal/ })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /^Activité/ })).toHaveAttribute("aria-expanded", "true");
  await expect(panel.locator(".agent-workbench-calls li").first()).toContainText("npm test");
  await expect(panel.locator(".agent-workbench-calls li").first()).not.toContainText("-- checkout");
  await expect(panel.getByRole("button", { name: "Afficher le terminal" })).toHaveCount(0);
});

for (const theme of ["noyau", "light"]) {
  test(`an open question is dismissed from the pending module and stays dismissed after a reload (${theme})`, async ({ page }) => {
    await open(page, { width: 1280, theme });
    const panel = workbench(page);
    const question = panel.locator(".agent-workbench-pending-item.is-question");
    await expect(question).toHaveCount(1);
    expect(await auditUi(page, { scope: ".agent-workbench-pending" })).toEqual([]);
    await question.getByRole("button", { name: "Ignorer cette question" }).click();
    await expect(question).toHaveCount(0);
    await expect(panel.locator(".agent-workbench-pending-item")).toHaveCount(1);
    await page.reload();
    await expect(workbench(page).locator(".agent-workbench-pending-item.is-approval")).toHaveCount(1);
    await expect(workbench(page).locator(".agent-workbench-pending-item.is-question")).toHaveCount(0);
  });
}

for (const { width, theme } of [{ width: 1280, theme: "noyau" }, { width: 1280, theme: "light" }, { width: 390, theme: "noyau" }, { width: 390, theme: "light" }]) {
  test(`the changes module shows a skeleton until Git answers (${width}px, ${theme})`, async ({ page }) => {
    await page.addInitScript(() => {
      window.fixturePrs = [];
      const held = new Promise((resolve) => { window.releaseGit = resolve; });
      window.fixtureApi = (url) => (url.endsWith("/git/state") ? held.then(() => ({ repo: true, branch: "main", onBase: true, dirty: false })) : null);
    });
    await open(page, { width, theme });
    if (width < 600) await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "diff" } })));
    const panel = workbench(page);
    await expect(panel.locator(".agent-workbench-loading")).toBeVisible();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`workbench-changes-loading-${width}-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);
    await page.evaluate(() => window.releaseGit());
    await expect(panel.locator(".agent-workbench-loading")).toHaveCount(0);
    await expect(panel.locator(".agent-workbench-branch")).toContainText("main");
  });
}
