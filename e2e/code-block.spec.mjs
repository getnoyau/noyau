// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { openRich } from "./helpers/display-fixture.mjs";

test("code block: highlighting, file name, line numbers, wrapping, copy", async ({ page }) => {
  await openRich(page);
  const block = page.locator(".agent-chat-copy-block.code").first();
  await expect(block.locator(".agent-chat-code-label")).toContainText("src/app.js");
  await expect(block.locator(".agent-chat-code-label small")).toHaveText("JavaScript");
  await expect(block.locator(".hljs-keyword").first()).toHaveText("export");
  const [keyword, plain] = await block.evaluate((node) => [getComputedStyle(node.querySelector(".hljs-keyword")).color, getComputedStyle(node.querySelector("pre code")).color]);
  expect(keyword).not.toBe(plain);
  await expect(block.locator(".agent-chat-code-gutter span")).toHaveCount(4);
  const shell = page.locator(".agent-chat-copy-block.code").nth(1);
  await expect(shell.locator(".agent-chat-code-label")).toContainText("Shell");
  await expect(shell.locator(".agent-chat-code-gutter")).toHaveCount(0);
  await block.getByRole("button", { name: "Retour à la ligne" }).click();
  await expect(block).toHaveClass(/wrap/);
  await expect(block.locator(".agent-chat-code-gutter")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("noyau:code-wrap"))).toBe("1");
  await allowClipboard(page.context());
  await block.getByRole("button", { name: "Copier" }).click();
  await expect(block.getByRole("button", { name: "Copié" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("items.reduce((sum, item) => sum + item.amount, 0);");
});

test("code block on a phone: no page overflow", async ({ page }) => {
  await openRich(page, { width: 375, height: 812, messages: [{ direction: "out", kind: "reply", text: "```ts\nconst veryLongIdentifierName = someFunction(argumentNumberOne, argumentNumberTwo, argumentNumberThree);\n```", at: 1700000001000 }] });
  await expect(page.locator("code.hljs")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const body = page.locator(".agent-chat-code-body");
  expect(await body.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
});
