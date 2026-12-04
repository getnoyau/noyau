// SPDX-License-Identifier: AGPL-3.0-only
// Screenshots of the stuck-send banner in the demo thread: UNSTICK_CAPTURE=<dossier> UNSTICK_TAG=avant|apres.
// After: the demo has no terminal, the auto resume stays unanswered and the button appears after ~15 s.
import { test } from "@playwright/test";
const dir = process.env.UNSTICK_CAPTURE;
const tag = process.env.UNSTICK_TAG || "apres";
// The banner is time-driven: "avant" shoots before the button, "apres" once its ~15 s timer has fired.
const BEFORE_WAIT_MS = 4000;
const AFTER_WAIT_MS = Number(process.env.UNSTICK_WAIT || 17_000);
test.skip(!dir, "captures on demand");
test.setTimeout(90_000);
for (const [width, height, device] of [[1280, 800, "bureau"], [390, 844, "telephone"]]) {
  for (const theme of ["noyau", "light"]) {
    test(`capture ${device} ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => {
        localStorage.setItem("noyau:lang", "fr");
        const at = Date.now() - 399_000;
        const key = `noyau:conversations:${localStorage.getItem("noyau:profile") || "default"}`;
        localStorage.setItem(key, JSON.stringify({ "demo-lumen-blog": { messages: [], total: 0, savedAt: Date.now(), pending: [{ id: "pending-capture", direction: "in", from: "Vous", text: "Relance les tests du panier puis pousse la branche.", at: new Date(at).toISOString(), pending: true, createdAt: at, existingCount: 0, checks: 2 }] } }));
      });
      await page.goto(`/?demo=1&session=demo-lumen-blog&theme=${theme}`);
      await page.waitForTimeout(tag === "avant" ? BEFORE_WAIT_MS : AFTER_WAIT_MS);
      await page.screenshot({ path: `${dir}/envoi-bloque-${tag}-${device}-${theme}.png` });
    });
  }
}
