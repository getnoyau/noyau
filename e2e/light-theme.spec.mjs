// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";

// Batch C rendering in light theme: tools, separators, rewind, suggestion, PR, stash.
const tools = [
  { id: "c1", kind: "command", name: "Bash", title: "npm test", status: "ok", exitCode: 0, at: 1700000000500, endedAt: 1700000003500, hasDiff: false },
  { id: "c2", kind: "edit", name: "Edit", title: "app.js", detail: "/w/src/app.js", status: "ok", exitCode: null, at: 1700000000600, endedAt: 1700000000700, hasDiff: true, changes: [{ path: "/w/src/app.js", added: 2, removed: 1 }] },
  { id: "c3", kind: "command", name: "Bash", title: "npm run build", status: "error", exitCode: 2, at: 1700000000700, endedAt: 1700000000900, hasDiff: false },
];
const details = {
  c2: { ...tools[1], input: "{}", output: "", diffs: [{ path: "/w/src/app.js", lines: [" const a = 1;", "-const b = 2;", "+const b = 3;", "+const c = 4;"] }] },
  c3: { ...tools[2], command: "npm run build", input: "", output: "Error: build cassé" },
};

for (const theme of ["light", "noyau"]) {
  test(`thread and composer in ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.addInitScript(({ tools, details }) => {
      localStorage.setItem("noyau:lang", "fr");
      window.fixtureStatus = "idle";
      window.fixtureMessages = [
        { direction: "in", kind: "founder", text: "Corrige le build", at: 1700000000000 },
        { direction: "out", kind: "reply", final: false, text: "Je regarde les tests.", at: 1700000000400 },
        { direction: "out", kind: "reply", text: "Build corrigé. Veux-tu que j'ouvre la PR ?", at: 1700000001000 },
        { direction: "in", kind: "founder", text: "/compact", at: 1700000002000 },
      ];
      window.fixtureExtra = { tools, contextEvents: [{ kind: "compact", manual: true, command: "/compact", at: 1700000002000 }] };
      window.fixtureToolDetails = details;
      window.fixtureNextPrompt = [{ answerAt: 1700000001000, suggestion: "Oui, vas-y.", source: "heuristic" }];
      window.fixturePrs = [{ number: 42, title: "Corriger le build", state: "OPEN", author: "alex", head: "fix/build", base: "main", checks: { state: "passed" } }];
    }, { tools, details });
    await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator(".tool-group")).toHaveCount(1);
    await page.locator(".tool-diff-btn").first().click().catch(() => {});
    await expect(page.locator(".agent-chat-next-prompt")).toBeVisible();
    const box = page.getByRole("textbox").last();
    await box.click();
    await box.pressSequentially("Relis #4");
    await expect(page.getByRole("listbox", { name: "Pull requests" })).toBeVisible();
    if (theme === "light") {
      const [background, color] = await page.locator(".agent-tag-autocomplete").evaluate((node) => [getComputedStyle(node).backgroundColor, getComputedStyle(node.querySelector("strong")).color]);
      const light = (css) => { const [r, g, b] = css.match(/\d+/g).map(Number); return (r + g + b) / 3; };
      expect(light(background)).toBeGreaterThan(200);
      expect(light(color)).toBeLessThan(90);
    }
    await page.screenshot({ path: shotPath(`lot-c-${theme}-thread.png`) });
    await box.press("Enter");
    await expect(page.locator(".agent-chat-chip.pr")).toBeVisible();
    const founder = page.locator(".agent-chat-message").filter({ hasText: "Corrige le build" }).first();
    await founder.hover();
    await founder.getByRole("button", { name: "Modifier à partir d’ici" }).click();
    await expect(page.locator(".agent-chat-rewinding")).toBeVisible();
    await page.screenshot({ path: shotPath(`lot-c-${theme}-rewind.png`) });
  });
}
