// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { openRich } from "./helpers/display-fixture.mjs";

const reply = [
  "La variance vaut $\\sigma^2 = \\frac{1}{n}\\sum_{i=1}^{n}(x_i - \\bar{x})^2$ sur l'échantillon.",
  "",
  "$$",
  "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
  "$$",
  "",
  "Le forfait coûte $5 et l'option $10 par mois.",
  "",
  "Formule cassée : $\\frac{1}{$ reste lisible.",
  "",
  "```bash",
  "echo $HOME $PATH",
  "```",
].join("\n");
const messages = [
  { direction: "in", kind: "founder", text: "Explique la variance", at: 1700000000000 },
  { direction: "out", kind: "reply", text: reply, at: 1700000001000 },
];

for (const [name, theme, width, height] of [["bureau-sombre", "noyau", 1280, 900], ["bureau-clair", "light", 1280, 900], ["telephone", "noyau", 390, 844]]) {
  test(`formules KaTeX rendues (${name})`, async ({ page }) => {
    await openRich(page, { theme, width, height, messages });
    const message = page.locator(".agent-chat-markdown").filter({ hasText: "variance vaut" }).first();
    await expect(message.locator(".katex").first()).toBeVisible({ timeout: 15000 });
    await expect(message.locator(".katex-display")).toHaveCount(1);
    await expect(message.locator(".katex-display annotation")).toContainText("\\int_0^1");
    // Amounts and code stay plain text.
    await expect(message).toContainText("coûte $5 et l'option $10 par mois");
    await expect(message.locator("pre")).toContainText("echo $HOME $PATH");
    await expect(message.locator(".katex-error")).toHaveCount(1);
    const display = await message.locator(".katex-display").boundingBox();
    expect(display.width).toBeLessThanOrEqual(width);
    await message.scrollIntoViewIfNeeded();
    await message.screenshot({ path: shotPath(`affichage-apres-katex-${name}.png`) });
  });
}

test("KaTeX is not loaded without a formula", async ({ page }) => {
  const requested = [];
  page.on("request", (request) => { if (/katex|rehype-katex|remark-math/.test(request.url())) requested.push(request.url()); });
  await openRich(page, { theme: "noyau", width: 1280, height: 900, messages: [{ direction: "out", kind: "reply", text: "Total : $20 pour **deux** licences.", at: 1700000001000 }] });
  await expect(page.locator(".agent-chat-markdown").first()).toContainText("Total : $20 pour deux licences.");
  // Allow time for an unwanted math dependency request.
  const NO_MATH_REQUEST_WINDOW_MS = 500;
  await page.waitForTimeout(NO_MATH_REQUEST_WINDOW_MS);
  expect(requested).toEqual([]);
});
