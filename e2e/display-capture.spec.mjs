// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "@playwright/test";
import { openRich } from "./display-fixture.mjs";

// Captures avant / après des lots d'affichage : CAPTURE=avant ou apres.
const stage = process.env.CAPTURE || "apres";
for (const [name, opts] of [["bureau-sombre", { theme: "noyau" }], ["bureau-clair", { theme: "light" }], ["telephone", { theme: "noyau", width: 390, height: 844 }]]) {
  test(`capture ${name}`, async ({ page }) => {
    await openRich(page, opts);
    await page.locator(".agent-chat-markdown").first().waitFor();
    await page.locator("code.hljs").first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    await page.locator(".agent-chat-message.assistant").last().screenshot({ path: `.data/captures/affichage-${stage}-${name}.png` });
  });
}
