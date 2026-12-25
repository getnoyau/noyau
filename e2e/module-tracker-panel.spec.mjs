// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Videos tracker: detail fields only in the side panel, one panel for the whole list, no archive.
test.use({ serviceWorkers: "block" });
const LINK = "https://example.com/@acme/video/1";
const FIELDS = [
  { id: "name", label: "Name", type: "text", required: true },
  { id: "status", label: "Status", type: "select", options: ["To do", "Script ready", "Posted"] },
  { id: "type", label: "Type", type: "select", options: ["Community", "Design"], allowCustom: true },
  { id: "postedAt", label: "Posted on", type: "text", detail: true },
  { id: "networks", label: "Networks", type: "select", options: ["TikTok", "Instagram"], allowCustom: true, detail: true },
  { id: "tiktok", label: "TikTok link", type: "text", detail: true },
  { id: "format", label: "Format", type: "select", options: ["Vertical", "Square"], detail: true },
  { id: "sponsored", label: "Sponsored", type: "checkbox", detail: true },
  { id: "script", label: "Script", type: "longtext" },
];
const ITEM = { type: "Design", postedAt: "", networks: "TikTok", tiktok: "", format: "Vertical", sponsored: false, script: "", createdAt: "2026-11-01", updatedAt: "2026-11-01" };

async function openTracker(page, { width, theme = "noyau", lang = "en", fields = FIELDS, archive = null, height = 900 }) {
  await page.setViewportSize({ width, height });
  await seedStorage(page, { lang, theme });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const project = { id: "project-test", name: "Acme", profileId: "owner", canEdit: true };
  const tracker = { label: "Videos", itemLabel: "video", titleField: "name", archive, view: "list", fields };
  const module = { id: "videos", projectId: project.id, project: "Acme", name: "Videos & scripts", description: "Videos", glyph: "VID", accent: "#6aa8ff", enabled: true, state: "ready", environment: "development", links: [], tracker, canEdit: true };
  let items = [
    { ...ITEM, id: "a", name: "Welcome aboard", status: "Posted", postedAt: "2026-12-01", tiktok: LINK, script: "<p>Hello and welcome.</p>", archivedAt: "2026-12-01T10:00:00.000Z", position: 0 },
    { ...ITEM, id: "b", name: "Behind the scenes", status: "Script ready", script: "<p>Second script.</p>", archivedAt: null, position: 1 },
    ...Array.from({ length: 14 }, (_, index) => ({ ...ITEM, id: `c${index}`, name: `Idea ${index + 1}`, status: "To do", archivedAt: null, position: index + 2 })),
  ];
  const patches = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/modules") body = { modules: [module], proposals: [] };
    else if (path === "/api/projects") body = { projects: [project] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    else if (path === "/api/modules/videos/tracker") body = { tracker, items, tags: {} };
    else if (path.startsWith("/api/modules/videos/tracker/items/") && request.method() === "PATCH") {
      const id = path.split("/").at(-1), values = request.postDataJSON();
      patches.push({ id, ...values });
      items = items.map((item) => item.id === id ? { ...item, ...values } : item);
      body = { item: items.find((item) => item.id === id) };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Acme" }).click();
  await page.locator(".pw-workspace").getByRole("button", { name: /^Modules/ }).first().click();
  const list = page.locator(".module-tracker");
  await expect(list.locator(".module-tracker-item").first()).toBeVisible();
  return { list, panel: list.locator(".module-tracker-panel"), row: (id) => list.locator(`.module-tracker-item[data-id="${id}"]`), patches, errors };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// In the viewport is not enough: the page top bar can cover it.
const expectUncovered = (button) => expect.poll(() => button.evaluate((node) => {
  const { left, right, top, bottom } = node.getBoundingClientRect();
  return [top + 2, bottom - 2].every((y) => node.contains(document.elementFromPoint((left + right) / 2, y)));
})).toBe(true);
const audit = (page) => auditUi(page, { scope: ".module-tracker", ignore: [".rs-tool"] }); // B, I, U keep a serif face on purpose.

for (const width of [390, 1024, 1280]) for (const theme of ["noyau", "light"]) test(`tracker panel: look at ${width}px, ${theme}`, async ({ page }) => {
  const { list, panel, row, errors } = await openTracker(page, { width, theme });
  await page.screenshot({ path: shotPath(`tracker-panel-closed-${width}-${theme}.png`) });
  expect(await audit(page)).toEqual([]);
  await row("a").getByRole("button", { name: "More details" }).click();
  await expect(panel.getByRole("textbox", { name: "Script" })).toBeVisible();
  await page.screenshot({ path: shotPath(`tracker-panel-open-${width}-${theme}.png`) });
  expect(await audit(page)).toEqual([]);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const box = await panel.boundingBox();
  if (width === 390) expect([Math.round(box.x), Math.round(box.width)]).toEqual([0, 390]);
  else if (width === 1024) expect([Math.round(box.x + box.width), Math.round(box.width)]).toEqual([1024, 638]); // 560 px at the 1.14 zoom of a module body.
  else {
    const main = await list.locator(".module-tracker-main").boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(main.x + main.width);
  }
  const remove = panel.getByRole("button", { name: "Delete", exact: true });
  await remove.scrollIntoViewIfNeeded();
  await expect(remove).toBeInViewport({ ratio: 1 });
  await expectUncovered(panel.getByRole("button", { name: "Close", exact: true }));
  await page.screenshot({ path: shotPath(`tracker-panel-end-${width}-${theme}.png`) });
  expect(errors).toEqual([]);
});

test("tracker panel: detail fields stay out of the row and of the creation form", async ({ page }) => {
  const { list, row, panel } = await openTracker(page, { width: 1280 });
  await expect(row("a").locator(".module-tracker-cell")).toHaveCount(2);
  await list.getByRole("button", { name: /Add: video/ }).click();
  const form = list.locator(".module-tracker-form");
  await expect(form.getByText("Status")).toBeVisible();
  for (const label of ["Posted on", "Networks", "TikTok link", "Format", "Sponsored"]) await expect(list.getByText(label, { exact: true })).toHaveCount(0);
  await row("a").getByRole("button", { name: "More details" }).click();
  for (const label of ["Posted on", "Networks", "TikTok link", "Format", "Sponsored"]) await expect(panel.getByText(label, { exact: true })).toBeVisible();
});

test("tracker panel: opens, switches, closes by the row, the button and Escape", async ({ page }) => {
  const { row, panel, patches } = await openTracker(page, { width: 1280 });
  await row("a").getByRole("button", { name: "More details" }).click();
  await expect(panel).toHaveCount(1);
  await expect(panel.getByRole("textbox", { name: "Rename" })).toHaveValue("Welcome aboard");
  await row("b").locator(".module-tracker-title").click();
  await expect(panel).toHaveCount(1);
  await expect(panel.getByRole("textbox", { name: "Rename" })).toHaveValue("Behind the scenes");
  await expect(panel.getByRole("textbox", { name: "Script" })).toHaveText("Second script.");
  await expect(row("a").getByRole("button", { name: "More details" })).toBeVisible();
  await row("b").getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await row("b").locator(".module-tracker-title").click();
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel).toHaveCount(0);
  // Escape saves what is being typed, then closes; a tag menu open in the panel closes first.
  await row("b").locator(".module-tracker-title").click();
  await panel.getByRole("button", { name: "TikTok", exact: true }).click();
  await expect(panel.locator(".tracker-tag-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.locator(".tracker-tag-menu")).toHaveCount(0);
  await expect(panel).toHaveCount(1);
  await panel.getByRole("textbox", { name: "Posted on" }).fill("2026-12-24");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect.poll(() => patches).toEqual([{ id: "b", postedAt: "2026-12-24" }]);
  await expect(row("b").locator(".module-tracker-title")).toBeFocused();
});

test("tracker panel: a link value gets a button that opens a new tab", async ({ page }) => {
  const { row, panel, patches } = await openTracker(page, { width: 1280 });
  await row("a").getByRole("button", { name: "More details" }).click();
  const link = panel.getByRole("link", { name: "Open TikTok link in a new tab" });
  await expect(link).toHaveAttribute("href", LINK);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(panel.getByRole("link")).toHaveCount(1);
  const field = panel.getByRole("textbox", { name: "TikTok link" });
  await field.fill("javascript:alert(1)");
  await field.press("Enter");
  await expect(link).toHaveCount(0);
  await field.fill("http://example.com/other");
  await field.press("Enter");
  await expect(link).toHaveAttribute("href", "http://example.com/other");
  expect(patches.map((patch) => patch.tiktok)).toEqual(["javascript:alert(1)", "http://example.com/other"]);
});

test("tracker panel: the panel stays in view while the list scrolls", async ({ page }) => {
  const { row, panel } = await openTracker(page, { width: 1280, height: 700 });
  await row("a").getByRole("button", { name: "More details" }).click();
  await row("c13").scrollIntoViewIfNeeded();
  await expectUncovered(panel.getByRole("button", { name: "Close", exact: true }));
  await page.screenshot({ path: shotPath("tracker-panel-scrolled.png") });
});

test("tracker: without an archive, items archived before are active again", async ({ page }) => {
  const { list, row, panel } = await openTracker(page, { width: 1280 });
  await expect(row("a")).toBeVisible();
  await expect(list.locator(".module-tracker-archive")).toHaveCount(0);
  await expect(list.locator(".module-tracker-filters button").first()).toHaveText("All16");
  await expect(list.locator(".module-tracker-filters button", { hasText: "Posted" })).toHaveText("Posted1");
  await expect(row("a").locator(".module-tracker-handle")).toBeVisible();
  await row("a").locator(".module-tracker-title").click();
  await expect(panel.getByText(/^Archived on/)).toHaveCount(0);
});

test("tracker: with an archive and no detail field, the archive and the button wording are kept", async ({ page }) => {
  const { list, row, panel } = await openTracker(page, { width: 1280, fields: FIELDS.filter((field) => !field.detail), archive: { field: "status", value: "Posted" } });
  await expect(list.locator(".module-tracker-archive summary")).toHaveText("Archive 1");
  await expect(row("b").getByRole("button", { name: "Read script" })).toBeVisible();
  await expect(row("c0").getByRole("button", { name: "＋ Write script" })).toBeVisible();
  await list.locator(".module-tracker-archive summary").click();
  await row("a").locator(".module-tracker-title").click();
  await expect(panel.getByText(/^Archived on/)).toBeVisible();
  await expect(row("a").getByRole("button", { name: "Close script" })).toBeVisible();
});

test("tracker panel: French wording", async ({ page }) => {
  const { row, panel } = await openTracker(page, { width: 390, lang: "fr" });
  await row("a").getByRole("button", { name: "Plus de détails" }).click();
  await expect(panel.getByRole("button", { name: "Fermer", exact: true })).toBeVisible();
  await page.screenshot({ path: shotPath("tracker-panel-open-390-fr.png") });
});
