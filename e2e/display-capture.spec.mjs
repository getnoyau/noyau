// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "@playwright/test";
import { openRich } from "./helpers/display-fixture.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Before / after screenshots of display batches: CAPTURE=avant or apres, SHOT_DIR=<folder> keeps them.
const stage = process.env.CAPTURE || "apres";
for (const [name, opts] of [["bureau-sombre", { theme: "noyau" }], ["bureau-clair", { theme: "light" }], ["telephone", { theme: "noyau", width: 390, height: 844 }]]) {
  test(`capture ${name}`, async ({ page }) => {
    await openRich(page, opts);
    await page.locator(".agent-chat-markdown").first().waitFor();
    await page.locator("code.hljs").first().waitFor({ timeout: 8000 }).catch(() => {});
    await waitForAnimations(page);
    await page.locator(".agent-chat-message.assistant").last().screenshot({ path: shotPath(`affichage-${stage}-${name}.png`, process.env.SHOT_DIR) });
  });
}
