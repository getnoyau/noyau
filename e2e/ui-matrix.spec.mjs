// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DEMO_VIEWS, MATRIX_WIDTHS, SECTION_VIEWS, SECTION_WIDTHS, THEMES, newDemoPage, openDemoView } from "./helpers/demo-views.mjs";

// Viewport matrix: every main demo view (320 → 1440 px) and every Settings / Administration section (390 → 1440 px),
// dark and light, audited as a whole page with the anatomy checks on.
// Known findings live in e2e/ui-matrix-known/<view>-<theme>.json; only new ones fail.
// Refresh after fixing or accepting findings: UI_MATRIX_UPDATE=1 npx playwright test e2e/ui-matrix.spec.mjs (docs/ui-quality.md).

test.describe.configure({ mode: "parallel" });

const KNOWN_DIR = path.join(import.meta.dirname, "ui-matrix-known");
const UPDATE = process.env.UI_MATRIX_UPDATE === "1";
// Pixel figures move by a pixel between runs, the version changes at each release and the dev server port with PW_PORT;
// the finding is its kind and its element.
// The label is cut at 40 characters before this runs: drop the path after the port, whose length depends on the port's digits.
const normalize = (issue) => issue.replace(/\s\([^()]*\)$/, "").replace(/:\d{2,5}\/[^»]*/g, ":port/… ").replace(/\b\d+\.\d+\.\d+\b/g, "x.y.z");
const knownFile = (view, theme) => path.join(KNOWN_DIR, `${view}-${theme}.json`);
const readKnown = (view, theme) => { try { return JSON.parse(fs.readFileSync(knownFile(view, theme), "utf8")); } catch { return {}; } };

const CASES = [...DEMO_VIEWS.map((view) => ({ view, widths: MATRIX_WIDTHS })), ...SECTION_VIEWS.map((view) => ({ view, widths: SECTION_WIDTHS }))];

for (const { view, widths } of CASES) {
  for (const theme of THEMES) {
    test(`${view.id} (${theme}) passes the audit at every width`, async ({ browser }) => {
      test.setTimeout(240_000);
      const errors = [];
      const known = readKnown(view.id, theme);
      const found = {};
      for (const width of widths) {
        const page = await newDemoPage(browser, width);
        page.on("pageerror", (error) => errors.push(String(error)));
        await openDemoView(page, { view, width, theme, fixedClock: true });
        const issues = await auditUi(page, { anatomy: true });
        await page.context().close();
        if (UPDATE && issues.length) console.log(`${view.id} ${theme} ${width}\n  ${issues.join("\n  ")}`);
        found[width] = [...new Set(issues.map(normalize))].sort();
      }
      if (UPDATE) {
        fs.mkdirSync(KNOWN_DIR, { recursive: true });
        const kept = Object.fromEntries(Object.entries(found).filter(([, list]) => list.length));
        if (Object.keys(kept).length) fs.writeFileSync(knownFile(view.id, theme), `${JSON.stringify(kept, null, 2)}\n`);
        else fs.rmSync(knownFile(view.id, theme), { force: true });
      }
      const fresh = Object.fromEntries(Object.entries(found).map(([width, list]) => [width, list.filter((issue) => !(known[width] || []).includes(issue))]).filter(([, list]) => list.length));
      expect(errors, "page errors").toEqual([]);
      if (!UPDATE) expect(fresh, `new findings in ${view.id} (${theme}); fix them or see docs/ui-quality.md`).toEqual({});
    });
  }
}
