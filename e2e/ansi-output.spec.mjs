// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";

const E = "\x1b";
const output = [
  `${E}]0;vitest${E}\\${E}[1m${E}[46m RUN ${E}[49m${E}[22m ${E}[36mv1.6.0${E}[39m`,
  "",
  ` ${E}[32m✓${E}[39m src/total.test.js ${E}[2m(3 tests)${E}[22m`,
  ` ${E}[31m✗${E}[39m src/build.test.js ${E}[2m>${E}[22m ${E}[1mrejette un total négatif${E}[22m`,
  `   ${E}[31mAssertionError: expected ${E}[32m-3${E}[31m to be ${E}[38;5;208mpositive${E}[39m`,
  "Téléchargement 10%\rTéléchargement 55%\rTéléchargement 100%",
  `${E}[1m Tests ${E}[22m ${E}[1m${E}[31m1 failed${E}[39m${E}[22m | ${E}[1m${E}[32m3 passed${E}[39m${E}[22m`,
].join("\n");
const tools = [{ id: "a1", kind: "command", name: "Bash", title: "npx vitest run", status: "error", exitCode: 1, at: 1700000000500, endedAt: 1700000003500, hasDiff: false }];
const details = { a1: { ...tools[0], command: "npx vitest run", input: "", output } };
const messages = [
  { direction: "in", kind: "founder", text: "Lance les tests", at: 1700000000000 },
  { direction: "out", kind: "reply", text: "Un test échoue.", at: 1700000004000 },
];

for (const [name, theme, width, height] of [["bureau-sombre", "noyau", 1280, 900], ["bureau-clair", "light", 1280, 900], ["telephone", "noyau", 390, 844]]) {
  test(`colored command output (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(({ tools, details, messages }) => {
      localStorage.setItem("noyau:lang", "fr");
      window.fixtureStatus = "idle";
      window.fixtureMessages = messages;
      window.fixtureExtra = { tools };
      window.fixtureToolDetails = details;
    }, { tools, details, messages });
    await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
    const row = page.locator(".tool-row.error");
    await row.locator(".tool-row-main").click();
    const out = page.locator(".tool-output");
    await expect(out).toContainText("✓ src/total.test.js (3 tests)");
    const text = await out.textContent();
    expect(text).not.toContain("\x1b");
    expect(text).not.toContain("vitest\\");
    expect(text).toContain("Téléchargement 100%");
    expect(text).not.toContain("Téléchargement 10%");
    const check = out.locator("span.ny-ansi-fg-2", { hasText: "✓" });
    await expect(check).toHaveCount(1);
    await expect(out.locator("span.ny-ansi-fg-1", { hasText: "✗" })).toHaveCount(1);
    await expect(out.locator("span.ny-ansi-bold", { hasText: "rejette un total négatif" })).toHaveCount(1);
    expect(await out.locator("span", { hasText: "positive" }).evaluate((node) => node.style.color)).toBe("rgb(255, 135, 0)");
    const green = await check.evaluate((node) => getComputedStyle(node).color);
    expect(green).toBe(theme === "light" ? "rgb(21, 128, 61)" : "rgb(74, 222, 128)");
    await row.locator("xpath=ancestor::*[contains(@class,'tool-group')][1]").screenshot({ path: shotPath(`affichage-apres-ansi-${name}.png`) });
  });
}
