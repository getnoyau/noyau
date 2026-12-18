// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Administration follows the Settings anatomy (docs/ui-norms.md): H2 + description, cards with rows,
// no wrapped button, no card alone on the last row of a multi-column grid.
test.use({ serviceWorkers: "block", locale: "en-US" });

const SECTIONS = (process.env.ADMIN_SECTIONS || "apercu,comptes,stockage,securite,journal,modules,google,mise-a-jour").split(",");
const WIDTHS = (process.env.ADMIN_WIDTHS || "390,768,1024,1280,1440").split(",").map(Number);
const THEMES = (process.env.ADMIN_THEMES || "dark,light").split(",");
const SHOTS = process.env.ADMIN_SHOTS || "";

const prepare = (page, theme) => page.addInitScript((value) => {
  localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:demo", "1");
  localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
}, theme === "light" ? "light" : "noyau");

// Buttons whose label runs on more than one line, and grid items left alone on a partly filled last row.
const layoutIssues = (page, scope) => page.evaluate((selector) => {
  const root = document.querySelector(selector);
  if (!root) return ["scope missing"];
  const issues = [];
  const label = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${(el.textContent || "").trim().slice(0, 40)}"`;
  // A label broken over lines: one text node of a button whose boxes sit on several lines.
  for (const button of root.querySelectorAll("button, a.nyp-button, [role=button]")) {
    if (!button.getBoundingClientRect().width || button.closest("[hidden], [data-audit-multiline]")) continue;
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    const texts = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.trim()) texts.push(node);
    // A card-like button (title + description) may wrap its description; a plain label may not.
    if (texts.length > 1) continue;
    for (const node of texts) {
      const range = document.createRange(); range.selectNodeContents(node);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 1 && r.height > 6).map((r) => Math.round(r.top / 6)));
      if (tops.size > 1) { issues.push(`wrapped button ${label(button)}`); break; }
    }
  }
  for (const grid of root.querySelectorAll("*")) {
    const style = getComputedStyle(grid);
    if (style.display !== "grid" || !grid.getBoundingClientRect().width) continue;
    const surface = (el) => { const st = getComputedStyle(el); return parseFloat(st.borderTopWidth) > 0 && parseFloat(st.borderLeftWidth) > 0 && st.borderTopStyle !== "none" && el.getBoundingClientRect().height >= 48; };
    const items = [...grid.children].filter((child) => child.getBoundingClientRect().height > 0 && getComputedStyle(child).position !== "absolute");
    if (!items.every(surface)) continue;
    const columns = style.gridTemplateColumns.split(" ").filter(Boolean).length;
    if (columns < 2 || items.length < 2) continue;
    const rows = new Map();
    for (const item of items) { const top = Math.round(item.getBoundingClientRect().top); rows.set(top, [...(rows.get(top) || []), item]); }
    const last = [...rows.entries()].sort((a, b) => a[0] - b[0]).at(-1)[1];
    if (rows.size > 1 && last.length === 1 && last[0].getBoundingClientRect().width < grid.getBoundingClientRect().width * 0.75) issues.push(`card alone on last row ${label(last[0])}`);
  }
  return issues;
}, scope);

// Firefox aborts a load (NS_BINDING_ABORTED, NS_ERROR_FAILURE) when the previous page of the same URL still rewrites its address.
const open = async (page, url) => {
  for (let attempt = 0; ; attempt += 1) {
    try { return await page.goto(url, { waitUntil: "domcontentloaded" }); } catch (failure) {
      if (attempt >= 2 || !/NS_BINDING_ABORTED|NS_ERROR_FAILURE|interrupted by another navigation/.test(failure.message)) throw failure;
    }
  }
};

for (const id of SECTIONS) {
  test(`admin section ${id} follows the anatomy`, async ({ page }) => {
    test.setTimeout(120_000);
    const found = [];
    for (const theme of THEMES) {
      await prepare(page, theme);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await open(page, `/?demo=1&view=admin&section=${id}`);
        const scope = `#reglages-${id}`;
        await expect(page.locator(scope)).toBeVisible();
        await page.waitForTimeout(400);
        await expect(page.locator(`${scope} [aria-busy=true]`)).toHaveCount(0, { timeout: 5000 }).catch(() => {});
        if (SHOTS) await page.locator(scope).screenshot({ path: `${SHOTS}/${id}-${width}-${theme}.png` });
        const audit = await auditUi(page, { scope });
        const layout = await layoutIssues(page, scope);
        for (const issue of [...audit.map((entry) => `${entry}`), ...layout]) found.push(`${width} ${theme}: ${issue}`);
      }
    }
    expect(found).toEqual([]);
  });
}
