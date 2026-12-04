// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { openRich } from "./helpers/display-fixture.mjs";

test("typed GFM callouts and readable task lists", async ({ page }) => {
  await openRich(page);
  const warning = page.locator(".ny-callout.warning");
  await expect(warning.locator(".ny-callout-title")).toHaveText("Attention");
  await expect(warning).toContainText("La migration supprime l'ancienne table.");
  await expect(warning).not.toContainText("[!WARNING]");
  await expect(page.locator(".ny-callout.tip .ny-callout-title")).toHaveText("Astuce");
  await expect(page.locator(".ny-callout.tip code")).toHaveText("npm run build");
  await expect(page.locator(".agent-chat-markdown blockquote")).toHaveCount(0);
  await expect(page.locator(".task-list-item")).toHaveCount(2);
  const done = page.locator(".task-list-item").first();
  expect(await done.evaluate((node) => getComputedStyle(node).textDecorationLine)).toContain("line-through");
  expect(await page.locator(".contains-task-list").evaluate((node) => getComputedStyle(node).listStyleType)).toBe("none");
});

test("an ordinary quote stays a quote", async ({ page }) => {
  await openRich(page, { messages: [{ direction: "out", kind: "reply", text: "> simple citation\n> sur deux lignes", at: 1700000001000 }] });
  await expect(page.locator(".agent-chat-markdown blockquote")).toContainText("simple citation");
  await expect(page.locator(".ny-callout")).toHaveCount(0);
});

for (const [lang, expected] of [["fr", /^\d+ s$|^\d+ min \d\d$/], ["en", /^\d+s$|^\d+m \d\ds$/]]) {
  test(`« travaille depuis » timer (${lang})`, async ({ page }) => {
    await page.addInitScript(({ lang }) => {
      localStorage.setItem("noyau:lang", lang);
      window.fixtureStatus = "working";
      window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Lance les tests", at: Date.now() - 125_000 }];
    }, { lang });
    await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
    const timer = page.getByRole("timer");
    await expect(timer).toHaveText(expected);
    if (lang === "fr") await expect(timer).toHaveText(/^2 min 0\d$/);
    const first = await timer.textContent();
    await expect.poll(() => timer.textContent(), { timeout: 4000 }).not.toBe(first);
    await expect(page.locator(".ny-working-text")).toBeVisible();
    if (lang === "fr") await page.locator(".agent-chat-progress.working").screenshot({ path: shotPath("affichage-apres-travail.png") });
  });
}
