// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import fs from "node:fs";
import { onPageError } from "./helpers/page-errors.mjs";

// Allow the exit event to take effect before retrying.
const EXIT_RETRY_INTERVAL_MS = 150;

// Playbooks in the demo: catalog, detail, quiz, prerequisites, access session, manual session and plan, audited on desktop and phone.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel", timeout: 120_000 });

const RUNS = [
  { width: 1280, height: 860, tag: "desktop", theme: "noyau", lang: "fr" },
  { width: 1280, height: 860, tag: "desktop", theme: "light", lang: "fr" },
  { width: 390, height: 844, tag: "phone", theme: "noyau", lang: "fr" },
  { width: 390, height: 844, tag: "phone", theme: "light", lang: "fr" },
  { width: 1280, height: 860, tag: "desktop", theme: "noyau", lang: "en" },
  { width: 390, height: 844, tag: "phone", theme: "light", lang: "de" },
];

const STORES = { fr: "Publier sur l'App Store", en: "Ship to the App Store", de: "Im App Store veröffentlichen" };
const SECURITY = JSON.parse(fs.readFileSync(new URL("../playbooks/security-audit.json", import.meta.url), "utf8")).title;
const counter = (page) => page.locator(".pb-counter strong").innerText().then(Number);

for (const run of RUNS) {
  const phone = run.width < 760;
  test.describe(`${run.tag} · ${run.theme} · ${run.lang}`, () => {
  test.use({ viewport: { width: run.width, height: run.height }, isMobile: phone, hasTouch: phone, locale: run.lang === "fr" ? "fr-FR" : run.lang });
  test("playbooks", async ({ page }) => {
    await page.addInitScript(({ theme, lang }) => {
      localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
    }, run);
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/playbooks-${name}-${run.tag}-${run.theme}-${run.lang}.png`, fullPage: true }); };
    const audit = async (name) => { expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]); await shot(name); };

    await page.goto("/?demo=1&view=playbooks");
    await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
    await expect(page.locator(".pb-card:not(.pb-skeleton)").first()).toBeVisible();
    await expect(page.locator(".pb-card:not(.pb-skeleton)")).toHaveCount(19);
    await expect(page.locator(".pb-outline")).toHaveCount(0);
    await expect(page.locator(".pb-cover img")).toHaveCount(19);
    // Real brand glyphs, and the category filters stay on one scrolling row.
    await expect(page.locator(".pb-card .pb-mark.logo svg").first()).toBeVisible();
    const filterTops = await page.locator(".pb-filters button").evaluateAll((buttons) => new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top))).size);
    expect(filterTops, "one row of filters").toBe(1);
    if (phone) {
      const [review, view] = await Promise.all([page.locator(".pb-rv-open").boundingBox(), page.locator(".pb-view").boundingBox()]);
      expect(review.width, "To review keeps its own width").toBeLessThan(view.width / 2);
    }
    await audit("catalog");
    // Done and Ignore take a card out of the catalog for this project; the folded section brings it back.
    await page.locator(".pb-card-wrap").nth(1).hover();
    await page.locator(".pb-card-wrap").nth(1).getByTestId("pb-card-done").click();
    await page.locator(".pb-card-wrap").nth(1).hover();
    await page.locator(".pb-card-wrap").nth(1).getByTestId("pb-card-hide").click();
    await expect(page.locator(".pb-grid").first().locator(".pb-card")).toHaveCount(17);
    await page.getByTestId("pb-marked").locator(".pb-marked-toggle").click();
    await expect(page.getByTestId("pb-marked").locator(".pb-card")).toHaveCount(2);
    await audit("catalog-marked");
    for (let left = 2; left > 0; left -= 1) await page.getByTestId("pb-marked").getByTestId("pb-card-unmark").first().click();
    await expect(page.getByTestId("pb-marked")).toHaveCount(0);
    await expect(page.locator(".pb-card:not(.pb-skeleton)")).toHaveCount(19);

    await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: STORES[run.lang] }).click();
    await expect(page.locator(".pb-detail-hero h2")).toBeVisible();
    await audit("detail");
    // The reassurance note sits right under the Apply button, with no empty band.
    const [applyBox, noteBox] = await Promise.all([page.locator(".pb-apply button.primary").boundingBox(), page.locator(".pb-apply small").boundingBox()]);
    expect(noteBox.y - (applyBox.y + applyBox.height)).toBeLessThan(phone ? 16 : 48);
    expect(noteBox.height).toBeLessThan(80);

    await page.locator(".pb-apply button.primary").click();
    await expect(page.locator(".pb-quiz-card")).toBeVisible();
    await audit("quiz");
    // A narrower answer drops steps: the struck-through count shows what was saved.
    await page.locator(".pb-option").nth(1).click();
    await expect(page.locator(".pb-quiz-count s")).toBeVisible();
    await page.locator(".pb-pick-for-me").click();
    await page.locator(".pb-pick-for-me").click();
    await page.locator(".pb-quiz > footer button.primary").click();

    await expect(page.locator(".pb-prereqs")).toBeVisible();
    await expect(page.locator(".pb-checklist li.met").first()).toBeVisible();
    await audit("prerequisites");
    const before = await counter(page);
    await page.locator(".pb-prereqs > footer button.primary").click();

    await expect(page.locator(".vault-lock")).toBeVisible();
    await page.locator(".vault-lock input[type=password]").first().fill("demo demo demo");
    await page.locator(".vault-lock button[type=submit]").click();
    await expect(page.locator(".pb-access-card")).toBeVisible();
    await audit("access");
    await page.locator(".pb-access-form input[type=password]").first().fill("demo-key");
    await page.locator(".pb-access-form button[type=submit]").click();
    await expect(page.locator(".pb-result.ok")).toBeVisible();
    await expect.poll(() => counter(page)).toBe(before - 1);
    expect(await page.locator(".pb-access-form input[type=password]").first().inputValue(), "the pasted value is cleared").toBe("");

    await page.locator(".pb-tabs button").nth(2).click();
    await expect(page.locator(".pb-manual-item").first()).toBeVisible();
    await audit("manual");

    await page.locator(".pb-tabs button").nth(0).click();
    await expect(page.locator(".pb-step").first()).toBeVisible();
    await page.locator(".pb-tips summary").first().click();
    await expect(page.locator(".pb-tips[open] p").first()).toBeVisible();
    await audit("plan");

    await page.locator(".pb-back").click();
    await expect(page.locator(".pb-runcard")).toBeVisible();
    await expect(page.locator(".pb-todo")).toBeVisible();
    await audit("home");

    // "À valider" queue: preview, edit with revision, comment, approve.
    await expect(page.locator(".pb-rv-open .pb-count")).toHaveText("2");
    await page.locator(".pb-rv-open").click();
    await expect(page.locator(".pb-rv-list li")).toHaveCount(2);
    if (phone) {
      await audit("reviews-list");
      await page.locator(".pb-rv-list button").filter({ hasText: "Instagram" }).click();
      await expect(page.locator(".pb-rv-list")).toBeHidden();
    } else await page.locator(".pb-rv-list button").filter({ hasText: "Instagram" }).click();
    await expect(page.locator(".pb-rv-media img")).toBeVisible();
    await page.locator(".pb-rv-revisions summary").click();
    await audit("review");
    const text = page.locator(".pb-rv-field textarea").first();
    await text.fill("Pendant ton café, Noyau trie tes fichiers.");
    await page.locator(".pb-rv-save button.primary").click();
    await expect(page.locator(".pb-rv-revisions summary")).toContainText("2");
    await page.locator(".pb-rv-compose textarea").fill("Ajoute un appel à l'action.");
    await page.locator(".pb-rv-compose button").click();
    await expect(page.locator(".pb-rv-comments li")).toHaveCount(2);
    await page.locator(".pb-rv-actions button.primary").click();
    await expect(page.locator(".pb-filters button.active")).toContainText("1");
    if (phone) await expect(page.locator(".pb-rv-list li")).toHaveCount(1);
    else await expect(page.locator(".pb-rv-detail h3")).not.toContainText("Instagram");
    await page.locator(".pb-filters button").nth(1).click();
    await expect(page.locator(".pb-rv-list li")).toHaveCount(2);
    await audit("reviews-decided");
    await page.locator(".pb-rv > .pb-back").click();
    await expect(page.locator(".pb-rv-open .pb-count")).toHaveText("1");
    expect(errors).toEqual([]);
  });

  // Playbook ↔ skill: the detail lists the skills with their state, each skill page lists its playbooks, both ways clickable.
  test("playbooks and skills", async ({ page }) => {
    await page.addInitScript(({ theme, lang }) => {
      localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
    }, run);
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/playbooks-${name}-${run.tag}-${run.theme}-${run.lang}.png`, fullPage: true }); };
    await page.goto("/?demo=1&view=playbooks");
    await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
    await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: SECURITY[run.lang] }).click();
    const panel = page.locator(".pb-skills");
    await expect(panel.locator(".pb-skill")).toHaveCount(2);
    await expect(panel.locator(".pb-skill-state.installed")).toHaveCount(1);
    await expect(panel.locator(".pb-skill-state.builtin")).toHaveCount(1);
    await panel.scrollIntoViewIfNeeded();
    expect(await auditUi(page, { scope: ".pb-skills" }), "skills panel").toEqual([]);
    await shot("detail-skills");

    await panel.locator("button.pb-skill-name").click();
    await expect(page.locator(".skills-editor-title h2")).toHaveText("code-review");
    const used = page.locator(".skills-playbooks");
    await expect(used.locator(".skills-playbook-link")).toHaveText([SECURITY[run.lang]]);
    expect(await auditUi(page, { scope: ".skills-editor" }), "skill page").toEqual([]);
    await shot("skill-playbooks");

    await used.locator(".skills-playbook-link").click();
    await expect(page.locator(".pb-detail-hero h2")).toHaveText(SECURITY[run.lang]);
    // Coming back from a skill opened here reopens this playbook, not the catalog.
    await page.locator(".pb-skills button.pb-skill-name").click();
    await expect(page.locator(".skills-editor-title h2")).toHaveText("code-review");
    for (let tries = 0; tries < 4 && !(await page.locator(".pb-detail").isVisible()); tries += 1) {
      await page.evaluate(() => window.dispatchEvent(new Event("noyau:skills-exit")));
      await page.waitForTimeout(EXIT_RETRY_INTERVAL_MS);
    }
    await expect(page.locator(".pb-detail-hero h2")).toHaveText(SECURITY[run.lang]);
    expect(errors).toEqual([]);
  });
  });
}
