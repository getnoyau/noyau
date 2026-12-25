// SPDX-License-Identifier: AGPL-3.0-only
// Certified skills catalogue, project starter packs and playbook rehearsals ("Run 3 times"), in the demo.
// Each screen passes the UI audit at desktop and phone widths.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Let a dialog finish opening before the capture.
const MODAL_SETTLE_MS = 300;
const SIZES = [[1280, 860], [390, 844]];
// The first test of a run waits for the dev server to compile the app.

async function start(page, w, h, view = "") {
  await page.setViewportSize({ width: w, height: h });
  await seedStorage(page, { demo: true, lang: "en", tourSeen: true, local: { "noyau:guide": JSON.stringify({ tourDone: true, tourSeen: true }) } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/?demo=1${view ? `&view=${view}` : ""}`);
  return errors;
}

for (const [w, h] of SIZES) test(`certified catalogue ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h, "skills");
  await page.getByTestId("skills-certified-entry").click({ timeout: 60_000 });
  const view = page.getByTestId("certified-catalogue");
  await expect(view.getByTestId("certified-webapp-testing")).toBeVisible();
  await expect(view.locator(".skc-card")).toHaveCount(8);

  await view.getByRole("searchbox", { name: "Search the catalogue" }).fill("playwright");
  await expect(view.locator(".skc-card")).toHaveCount(1);
  await view.getByRole("searchbox", { name: "Search the catalogue" }).fill("");
  await view.getByRole("button", { name: "Not code", exact: true }).click();
  await expect(view.locator(".skc-card")).toHaveCount(3);
  await view.getByRole("button", { name: "All", exact: true }).click();

  const card = view.getByTestId("certified-webapp-testing");
  await card.getByRole("button", { name: "Turn on" }).click();
  await expect(card.getByRole("button", { name: "Turn off" })).toBeVisible();
  await card.locator(".skc-details summary").click();
  await expect(card.locator(".skc-details")).toContainText("runs-commands");
  await page.screenshot({ path: shotPath(`skills-catalogue-${w}.png`), fullPage: !phone });
  // The audit measures text against its frame: a line half scrolled out of the list would count as stuck to the edge.
  await view.evaluate((list) => { list.scrollTop = 0; });
  expect(await auditUi(page, { scope: ".skills-page", touchMin: phone ? 40 : 28 })).toEqual([]);

  await card.getByRole("button", { name: "Turn off" }).click();
  await expect(card.getByRole("button", { name: "Turn on" })).toBeVisible();
  expect(errors).toEqual([]);
});

// The catalogue opens on the scope the user came from, global skills included.
for (const [w, h] of SIZES) test(`certified catalogue turns a skill on in the global skills ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h, "skills");
  const globalRow = page.locator(".skills-scope", { hasText: "Global" }).first();
  await globalRow.click({ timeout: 60_000 });
  await expect(page.locator(".skills-list-head h2")).toHaveText("Global");
  await page.getByTestId("skills-browse-certified").click();
  const view = page.getByTestId("certified-catalogue");
  const target = view.getByTestId("certified-target");
  await expect(target).toHaveValue("global");
  await expect(target.locator("option:checked")).toHaveText("Global skills");
  await expect(view.locator(".skc-target")).toContainText("Turn on in");
  const card = view.getByTestId("certified-brief-writer");
  await card.getByRole("button", { name: "Turn on" }).click();
  await expect(card.getByRole("button", { name: "Turn off" })).toBeVisible();
  const toast = page.getByText("Brief writer is on in Global skills.");
  await expect(toast).toBeVisible();
  const dock = page.locator(".workspace-dock");
  if (phone) {
    const [toastBox, dockBox] = [await toast.boundingBox(), await dock.boundingBox()];
    expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(dockBox.y);
  }
  await page.screenshot({ path: shotPath(`skills-catalogue-global-${w}.png`) });
  await view.evaluate((list) => { list.scrollTop = 0; });
  expect(await auditUi(page, { scope: ".skills-page", touchMin: phone ? 40 : 28 })).toEqual([]);

  if (phone) await view.getByRole("button", { name: "Back to scopes" }).click();
  await page.locator(".skills-scope", { hasText: "Global" }).first().click();
  await expect(page.locator(".skills-item", { hasText: "brief-writer" })).toBeVisible();
  await page.screenshot({ path: shotPath(`skills-global-after-${w}.png`) });
  await expect(page.getByTestId("skills-browse-certified")).toBeVisible();
  expect(await auditUi(page, { scope: ".skills-page", touchMin: phone ? 40 : 28 })).toEqual([]);
  expect(errors).toEqual([]);
});

for (const [w, h] of SIZES) test(`starter pack at project creation ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h);
  const modal = page.locator(".project-modal");
  // The app listens for the event only once it has booted: send it again until the dialog shows.
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: "project" } })));
    await expect(modal).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  const section = modal.getByTestId("project-starter-pack-section");
  await section.locator("summary").click();
  const fields = section.getByTestId("starter-pack");
  await expect(fields.getByRole("radio", { name: "No pack" })).toBeChecked();
  await fields.getByRole("radio", { name: "Not code" }).check();
  await expect(fields.getByRole("checkbox", { name: /Brief writer/ })).toBeChecked();
  await expect(fields).toContainText("Permissions: Safe");
  await fields.getByRole("radio", { name: "Web app" }).check();
  await expect(fields.getByRole("checkbox", { name: /Web app testing/ })).toBeChecked();
  await fields.getByRole("checkbox", { name: /Skill creator/ }).uncheck();
  await expect(fields.getByRole("checkbox", { name: /Second AI review/ })).toBeChecked();
  await expect(fields.getByRole("checkbox", { name: /Review rules for AI reviewers/ })).toBeChecked();

  await modal.getByTestId("project-guardrails-section").locator("summary").click();
  await expect(modal.getByTestId("project-guardrails").getByRole("radio", { name: /^Auto/ })).toBeChecked();
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`starter-pack-create-${w}.png`), fullPage: true });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 28 })).toEqual([]);

  await modal.getByRole("textbox", { name: "Name", exact: true }).fill("Pack demo");
  await modal.getByRole("button", { name: "Create project" }).click();
  await expect(modal).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const [w, h] of SIZES) test(`starter pack in project settings ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h, "projects");
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click({ timeout: 60_000 });
  const head = page.locator(".pw-head");
  if (phone) {
    await head.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("dialog", { name: "Project actions for Atlas" }).getByRole("button", { name: "Edit", exact: true }).click();
  } else await head.getByRole("button", { name: "Edit", exact: true }).click();
  const modal = page.locator(".project-modal");
  const settings = modal.getByTestId("project-starter-pack-settings");
  await settings.locator("summary").click();
  await expect(settings).toContainText("Found node: looks like a Web app project.");
  const fields = settings.getByTestId("starter-pack");
  await expect(fields.getByRole("radio", { name: "Web app" })).toBeChecked();
  await expect(fields).toContainText("Found in the folder: tests, build, npm run lint.");
  await fields.getByRole("checkbox", { name: /Review rules for AI reviewers/ }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`starter-pack-settings-${w}.png`), fullPage: true });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 28 })).toEqual([]);
  await settings.getByTestId("starter-pack-apply").click();
  await expect(settings.getByRole("status")).toHaveText("Pack applied.");
  await expect(fields.locator(".spk-tag").first()).toHaveText("Already on");
  await expect(fields.getByRole("checkbox", { name: /Review rules for AI reviewers/ })).toBeDisabled();
  await expect(fields).toContainText("The project already has a REVIEW.md: it stays as it is.");
  expect(errors).toEqual([]);
});

for (const [w, h] of SIZES) test(`bug-pattern pass in project settings ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h, "projects");
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click({ timeout: 60_000 });
  const head = page.locator(".pw-head");
  if (phone) {
    await head.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("dialog", { name: "Project actions for Atlas" }).getByRole("button", { name: "Edit", exact: true }).click();
  } else await head.getByRole("button", { name: "Edit", exact: true }).click();
  const modal = page.locator(".project-modal");
  const settings = modal.getByTestId("project-bug-patterns-settings");
  await settings.locator("summary").click();
  const panel = settings.getByTestId("bug-patterns");
  await expect(panel.getByRole("status")).toHaveText("No pass yet.");
  // Checked once the server answers: click, then wait for it.
  const every = panel.getByRole("checkbox", { name: /Every 14 days/ });
  await every.click();
  await expect(every).toBeChecked();
  await expect(panel).toContainText("Next pass:");
  await panel.getByTestId("bug-patterns-run").click();
  await expect(panel.getByRole("status")).toContainText("in Bug patterns.");
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`bug-patterns-${w}.png`) });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 28 })).toEqual([]);
  expect(errors).toEqual([]);
});

for (const [w, h] of SIZES) test(`strict sandbox in project settings ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h, "projects");
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click({ timeout: 60_000 });
  const head = page.locator(".pw-head");
  if (phone) {
    await head.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("dialog", { name: "Project actions for Atlas" }).getByRole("button", { name: "Edit", exact: true }).click();
  } else await head.getByRole("button", { name: "Edit", exact: true }).click();
  const modal = page.locator(".project-modal");
  const strict = modal.getByRole("switch", { name: "Strict sandbox" });
  // Only for isolated agents: the switch waits for that choice.
  await expect(strict).toBeDisabled();
  await modal.getByRole("button", { name: "Agent isolation" }).click();
  await page.getByRole("option", { name: "Isolated", exact: true }).click();
  await strict.click();
  await expect(strict).toBeChecked();
  const hosts = modal.getByRole("textbox", { name: /Extra allowed hosts/ });
  await hosts.fill("https://API.example.com/v1, *.example.org");
  await modal.getByRole("button", { name: "Save hosts" }).click();
  await expect(hosts).toHaveValue("api.example.com, *.example.org");
  await modal.locator(".project-strict-hosts").scrollIntoViewIfNeeded();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`strict-sandbox-${w}.png`) });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 28 })).toEqual([]);
  expect(errors).toEqual([]);
});

for (const [w, h] of SIZES) test(`playbook rehearsal ${w}`, async ({ page }) => {
  test.setTimeout(180_000);
  const phone = w < 760;
  const errors = await start(page, w, h, "playbooks");
  // A real card: the placeholders shown while the catalogue loads are cards too, and a click on one does nothing.
  await page.locator(".pb-card:not(.pb-skeleton)").first().click({ timeout: 60_000 });
  const panel = page.locator(".pb-rehearsal");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Run 3 times" }).click();
  await expect(panel.locator(".pb-rh-score")).toHaveText("2 of 3 rehearsals succeeded", { timeout: 30_000 });
  await expect(panel.locator(".pb-rh-badge")).toHaveText("Not constant over 3 runs");
  await panel.getByText("Rehearsal 2 failed: see what went wrong").click();
  await expect(panel.locator(".pb-rh-checks")).toContainText("founder approval skipped on publish");
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: shotPath(`playbook-rehearsal-${w}.png`), fullPage: true });
  expect(await auditUi(page, { scope: ".pb-view", touchMin: phone ? 40 : 28 })).toEqual([]);
  expect(errors).toEqual([]);
});
