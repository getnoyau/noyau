// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";

const tools = [
  { id: "c1", kind: "command", name: "Bash", title: "npm test", status: "ok", exitCode: 0, at: 1700000000500, endedAt: 1700000003500, hasDiff: false },
  { id: "c2", kind: "edit", name: "Edit", title: "app.js", detail: "/w/src/app.js", status: "ok", exitCode: null, at: 1700000000600, endedAt: 1700000000700, hasDiff: true, changes: [{ path: "/w/src/app.js", added: 2, removed: 1 }] },
  { id: "c3", kind: "command", name: "Bash", title: "npm run build", status: "error", exitCode: 2, at: 1700000000700, endedAt: 1700000000900, hasDiff: false },
];
const details = {
  c2: { ...tools[1], input: "{}", output: "", diffs: [{ path: "/w/src/app.js", lines: [" const a = 1;", "-const b = 2;", "+const b = 3;", "+const c = 4;"] }] },
  c3: { ...tools[2], command: "npm run build", input: "", output: "Error: build cassé" },
};
const messages = [
  { direction: "in", kind: "founder", text: "Corrige le build", at: 1700000000000 },
  { direction: "out", kind: "reply", final: false, text: "Je regarde les tests.", at: 1700000000400 },
  { direction: "out", kind: "reply", text: "Build corrigé.", at: 1700000001000 },
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ tools, details, messages }) => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "idle";
    window.fixtureMessages = messages;
    window.fixtureExtra = { tools };
    window.fixtureToolDetails = details;
  }, { tools, details, messages });
});

test("grouped tools, detail, diff and display levels", async ({ page }) => {
  await page.goto("/e2e/agent-conversation.html");
  const group = page.locator(".tool-group");
  await expect(group).toHaveCount(1);
  await expect(group.locator(".tool-group-head")).toContainText("2 commandes · 1 fichier modifié");
  await expect(group.locator(".tool-group-head")).toContainText("1 échec");
  // A failure opens the group automatically; a click collapses it.
  await expect(group.locator(".tool-row")).toHaveCount(3);
  await group.locator(".tool-group-head").click();
  await expect(group.locator(".tool-row")).toHaveCount(0);
  await group.locator(".tool-group-head").click();
  await expect(group.locator(".tool-row.error")).toContainText("échec · code 2");
  await group.locator(".tool-row.error .tool-row-main").click();
  await expect(group.locator(".tool-output.error")).toHaveText("Error: build cassé");
  await group.getByRole("button", { name: "Voir le diff" }).click();
  await expect(group.locator(".tool-diff span.add")).toHaveCount(2);
  await page.evaluate(() => { window.openedDiffs = []; window.addEventListener("noyau:open-diff", (event) => window.openedDiffs.push(event.detail)); });
  await group.locator(".tool-diff figcaption").getByRole("button", { name: "/w/src/app.js" }).click();
  await group.getByRole("button", { name: "Ouvrir dans le panneau Git" }).click();
  const opened = await page.evaluate(() => window.openedDiffs);
  expect(opened).toHaveLength(2);
  expect(opened[0]).toMatchObject({ path: "/w/src/app.js", tab: "changes" });
  expect(typeof opened[0].sessionId).toBe("string");
  await page.screenshot({ path: shotPath("tool-activity-all.png") });

  await page.getByRole("radio", { name: "Masquer les réussis" }).click();
  await expect(page.locator(".tool-row")).toHaveCount(1);
  await expect(page.locator(".agent-chat-markdown", { hasText: "Je regarde les tests." })).toBeVisible();
  await page.getByRole("radio", { name: "Zen" }).click();
  await expect(page.locator(".tool-group")).toHaveCount(0);
  await expect(page.locator(".agent-chat-markdown", { hasText: "Je regarde les tests." })).toHaveCount(0);
  await expect(page.locator(".agent-chat-markdown", { hasText: "Build corrigé." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Zen" })).toHaveAttribute("aria-checked", "true");
});

test("Ctrl+F searches the thread, navigates and reveals what was hidden", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:conversation-level", "zen"));
  await page.goto("/e2e/agent-conversation.html");
  await expect(page.locator(".tool-group")).toHaveCount(0);
  await page.locator(".agent-chat-feed").click({ position: { x: 5, y: 200 } });
  await page.keyboard.press("Control+f");
  const field = page.getByRole("searchbox", { name: "Rechercher dans la conversation" });
  await expect(field).toBeFocused();
  await field.fill("build");
  await expect(page.locator(".thread-find-count")).toHaveText(/^1 sur \d+$/);
  await expect(page.locator(".tool-group")).toHaveCount(1);
  await expect(page.locator(".agent-chat-markdown", { hasText: "Je regarde les tests." })).toBeVisible();
  const total = Number((await page.locator(".thread-find-count").textContent()).split(" sur ")[1]);
  expect(total).toBeGreaterThanOrEqual(3);
  await field.press("Enter");
  await expect(page.locator(".thread-find-count")).toHaveText(`2 sur ${total}`);
  await field.press("Shift+Enter");
  await field.press("Shift+Enter");
  await expect(page.locator(".thread-find-count")).toHaveText(`${total} sur ${total}`);
  await page.screenshot({ path: shotPath("thread-find.png") });
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(page.locator(".tool-group")).toHaveCount(0);
});

test("a conversation search hit highlights the exact text of the matching message", async ({ page }) => {
  await page.goto("/e2e/agent-conversation.html");
  await expect(page.locator(".agent-chat-markdown", { hasText: "Build corrigé." })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-find", { detail: { sessionId: "test", query: "corrige", snippet: "Build corrigé." } })));
  const field = page.getByRole("searchbox", { name: "Rechercher dans la conversation" });
  await expect(field).toHaveValue("corrigé");
  await expect(page.locator(".thread-find-count")).toHaveText(/^\d+ sur \d+$/);
  const current = await page.evaluate(() => { const range = [...CSS.highlights.get("thread-find-current")][0]; return range.startContainer.parentElement.closest("p, div").textContent; });
  expect(current).toContain("Build corrigé.");
});

test("while working: Enter follows the mode, Ctrl+Enter does the opposite, queue actions", async ({ page }) => {
  await page.addInitScript(() => { window.fixtureStatus = "working"; localStorage.setItem("noyau:busy-send-mode", "queue"); });
  await page.goto("/e2e/agent-conversation.html");
  const field = page.getByLabel("Message à l’agent");
  await expect(page.getByText("Entrée : mettre en file · Ctrl+Entrée : envoyer tout de suite")).toBeVisible();
  await field.fill("Premier en file");
  await field.press("Enter");
  await field.fill("Second en file");
  await field.press("Enter");
  expect(await page.evaluate(() => window.sentCount || 0)).toBe(0);
  await expect(page.locator(".agent-chat-queue-actions").getByRole("button", { name: "Annuler", exact: true })).toHaveCount(2);
  await page.screenshot({ path: shotPath("queue-steer.png") });
  await field.press("Alt+ArrowUp");
  await expect(field).toHaveValue("Second en file");
  await field.fill("Urgent");
  await field.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => window.lastSent)).toBe("Urgent");
  await page.getByRole("button", { name: "Envoyer maintenant", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.lastSent)).toBe("Premier en file");
  // Since a601fbe the mode is a « Pilotage | File » segment inside the composer tools.
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  const busyMode = page.getByRole("radiogroup", { name: "Pendant que l'agent travaille" });
  await expect(busyMode.getByRole("radio", { name: /File/ })).toHaveAttribute("aria-checked", "true");
  await busyMode.getByRole("radio", { name: /Pilotage/ }).click();
  await expect(page.getByText("Entrée : envoyer tout de suite · Ctrl+Entrée : mettre en file")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("noyau:busy-send-mode"))).toBe("steer");
});

test("skills $ menu and removable context chips", async ({ page }) => {
  await page.addInitScript(() => { window.fixtureSkills = [{ name: "deploy", description: "Met en ligne le projet", token: "$deploy", scope: "user" }, { name: "review", description: "Relit le code", token: "$review", scope: "project" }]; });
  await page.goto("/e2e/agent-conversation.html");
  const field = page.getByLabel("Message à l’agent");
  await field.click();
  await field.pressSequentially("Lance $dep");
  const menu = page.getByRole("listbox", { name: "Compétences de l’agent" });
  await expect(menu.getByRole("option")).toHaveCount(1);
  await expect(menu).toContainText("Met en ligne le projet");
  await field.press("Enter");
  await expect(field).toHaveValue("Lance $deploy ");
  await page.getByRole("button", { name: "Citer ce message" }).last().click();
  const chips = page.getByLabel("Contexte joint au message");
  await expect(chips.getByText("$deploy")).toBeVisible();
  await expect(chips.getByText("Citation de Agent")).toBeVisible();
  await page.screenshot({ path: shotPath("skills-chips.png") });
  await chips.getByRole("button", { name: "Retirer la citation" }).click();
  await expect(field).toHaveValue("Lance $deploy ");
  await chips.getByRole("button", { name: "Retirer $deploy" }).click();
  await expect(field).toHaveValue("Lance ");
  expect(await page.evaluate(() => window.sentCount || 0)).toBe(0);
});

test("permission card: isolated command, tones and number keys", async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureStatus = "waiting";
    window.fixtureExtra = { ...window.fixtureExtra, panePrompt: { question: "Bash command rm -rf build Supprime le dossier de build Do you want to proceed?", steps: [], multi: false, fingerprint: "fp1", options: [
      { index: 1, label: "Yes", description: "", selected: true, checked: null, freeText: false },
      { index: 2, label: "Yes, and don't ask again for rm commands", description: "", selected: false, checked: null, freeText: false },
      { index: 3, label: "No, and tell Claude what to do differently", description: "", selected: false, checked: null, freeText: false },
    ] } };
  });
  await page.goto("/e2e/agent-conversation.html");
  const card = page.getByRole("region", { name: "Autorisation demandée" });
  await expect(card.locator(".pane-prompt-title")).toHaveText("Do you want to proceed?");
  await expect(card.locator(".pane-prompt-context")).toHaveText("Bash command rm -rf build Supprime le dossier de build");
  await expect(card.locator("button.tone-accept")).toHaveCount(1);
  await expect(card.locator("button.tone-reject")).toHaveCount(1);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: shotPath("approval-card.png") });
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("3");
  await expect.poll(() => page.evaluate(() => window.promptAnswer?.option)).toBe(3);
});

for (const [label, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]]) {
  test(`canvas ${label}: agent reply without a surface, bounded user message`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/e2e/agent-conversation.html");
    const reply = page.locator(".agent-chat-message.assistant .agent-chat-bubble").last();
    await expect(reply).toHaveText("Build corrigé.");
    const style = await reply.evaluate((node) => { const css = getComputedStyle(node); return { background: css.backgroundColor, border: css.borderTopWidth, padding: css.paddingLeft }; });
    expect(style).toEqual({ background: "rgba(0, 0, 0, 0)", border: "0px", padding: "0px" });
    const user = page.locator(".agent-chat-message.user").first();
    const ratio = await user.evaluate((node) => node.getBoundingClientRect().width / node.parentElement.getBoundingClientRect().width);
    expect(ratio).toBeLessThanOrEqual(0.9);
    await page.screenshot({ path: shotPath(`canvas-${label}.png`) });
  });
}
