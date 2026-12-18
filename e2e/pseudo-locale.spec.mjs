// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { test } from "@playwright/test";
import { DEMO_VIEWS, newDemoPage, openDemoView } from "./helpers/demo-views.mjs";
import { isUntranslated } from "../scripts/untranslated-words.mjs";

// Pseudo-locale run (?lang=en-XA): catalog texts come out accented, padded and wrapped in double brackets, so plain ASCII on screen was never translated,
// and the ~35 % padding shows what a longer language breaks. Report only: UI_PSEUDO=1 npx playwright test e2e/pseudo-locale.spec.mjs
// Writes .data/pseudo-locale/untranslated.json and the contact sheet .data/pseudo-locale/sheet.png (docs/ui-quality.md).
const OUTPUT_DIR = path.join(import.meta.dirname, "../.data/pseudo-locale");
const WIDTHS = [1280, 390];

test.skip(!process.env.UI_PSEUDO, "Pseudo-locale report: set UI_PSEUDO=1");
test.describe.configure({ mode: "serial" });

// Visible text nodes and text attributes with a letter and no pseudo-locale mark. Demo data (agent names, messages) shows up too.
function plainTexts() {
  const visible = (el) => el && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const where = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/)[0]}` : ""}`;
  const found = new Map();
  const add = (text, el) => {
    const value = text.replace(/\s+/g, " ").trim();
    if (!value || !/\p{L}/u.test(value) || /[⟦⟧]/.test(value) || found.has(value)) return;
    found.set(value, where(el));
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (visible(node.parentElement)) add(node.data, node.parentElement);
  for (const el of document.querySelectorAll("[placeholder], [aria-label], [title]")) {
    if (!visible(el)) continue;
    for (const name of ["placeholder", "aria-label", "title"]) if (el.hasAttribute(name)) add(el.getAttribute(name), el);
  }
  return [...found].map(([text, element]) => ({ text, element }));
}

const report = {};
const shots = [];

for (const view of DEMO_VIEWS) {
  test(`${view.id} in en-XA`, async ({ browser }) => {
    test.setTimeout(120_000);
    for (const width of WIDTHS) {
      const page = await newDemoPage(browser, width);
      await openDemoView(page, { view, width, theme: "noyau", lang: "en-XA", fixedClock: true });
      const texts = (await page.evaluate(plainTexts)).filter(({ text }) => !isUntranslated(text));
      report[view.id] ||= {};
      report[view.id][width] = texts;
      shots.push({ label: `${view.id} · ${width}px · ${texts.length} plain`, data: (await page.screenshot()).toString("base64") });
      await page.context().close();
    }
  });
}

test.afterAll(async ({ browser }) => {
  if (!shots.length) return;
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUTPUT_DIR, "untranslated.json"), `${JSON.stringify(report, null, 2)}\n`);
  const page = await browser.newPage({ viewport: { width: 1680, height: 900 } });
  const cells = shots.map(({ label, data }) => `<figure><img src="data:image/png;base64,${data}"><figcaption>${label}</figcaption></figure>`).join("");
  await page.setContent(`<style>body{margin:16px;background:#111;color:#ddd;font:13px system-ui}main{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;align-items:start}
    figure{margin:0}img{width:100%;border:1px solid #333}figcaption{padding:4px 0}</style><main>${cells}</main>`);
  await page.screenshot({ path: path.join(OUTPUT_DIR, "sheet.png"), fullPage: true });
  await page.close();
});
