// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Une commande très longue (outil, message, code) ne doit jamais faire défiler la conversation à l'horizontale.
const long = "cd /home/alex/projects/atlas && " + "PW_PORT=4387 npx playwright test e2e/very-long-spec-name-without-any-break-whatsoever.spec.mjs --reporter=line --grep=checkout ".repeat(4) + "/" + "x".repeat(300);
const tools = [
  { id: "c1", kind: "command", name: "Bash", title: long, status: "ok", exitCode: 0, at: 1700000000500, endedAt: 1700000003500, hasDiff: false },
  { id: "c3", kind: "command", name: "Bash", title: long, status: "error", exitCode: 2, at: 1700000000700, endedAt: 1700000000900, hasDiff: false },
];
const details = { c3: { ...tools[1], command: long, input: long, output: "Error: " + "y".repeat(400) }, c1: { ...tools[0], command: long, input: long, output: "z".repeat(500) } };
const messages = [
  { direction: "in", kind: "founder", text: "Lance " + long, at: 1700000000000 },
  { direction: "out", kind: "reply", final: false, text: "Je lance `" + long + "`", at: 1700000000400 },
  { direction: "out", kind: "reply", text: "Fait :\n\n```bash\n" + long + "\n```\n\nEt " + "w".repeat(200), at: 1700000001000 },
];
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test("commande très longue : pas de défilement horizontal de la conversation au téléphone", async ({ page }) => {
  await page.addInitScript(({ tools, details, messages }) => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixtureMessages = messages; window.fixtureExtra = { tools }; window.fixtureToolDetails = details; }, { tools, details, messages });
  await page.goto("/e2e/agent-conversation.html");
  await expect(page.locator(".tool-row")).toHaveCount(2);
  for (const row of await page.locator(".tool-row-main").all()) await row.click();
  await expect(page.locator(".tool-detail")).toHaveCount(2);
  const feed = page.locator(".agent-chat-feed");
  expect(await feed.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll(".tool-row, .tool-detail, .agent-chat-message, .agent-chat-bubble")].map((el) => el.getBoundingClientRect().right)));
  expect(right).toBeLessThanOrEqual(390);
});
