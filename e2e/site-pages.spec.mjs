// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { auditUi } from "./ui-audit.mjs";
// Audit of every page of the built site: SITE_DIR=<build folder> SITE_URL=<static server of that folder>.
const root = process.env.SITE_DIR;
test.skip(!root || !process.env.SITE_URL, "SITE_DIR ou SITE_URL absent");
const walk = (dir, base = "/") => readdirSync(dir).flatMap((name) => { const full = join(dir, name); if (statSync(full).isDirectory()) return name === "demo" || name === "assets" ? [] : walk(full, base + name + "/"); return name === "index.html" ? [base] : []; });
test("every site page, phone and desktop, without ergonomics alerts or horizontal scrolling", async ({ page }) => {
  test.setTimeout(900000);
  const problems = [];
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const url of walk(root)) {
      await page.goto(process.env.SITE_URL + url);
      const found = await auditUi(page, { scope: "body", ignore: [".sr"] });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (found.length || wide) problems.push({ url, width, found, wide });
    }
  }
  expect(problems).toEqual([]);
});
