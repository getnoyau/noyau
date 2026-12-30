// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Two views of a module tracker. With an image field: rows with their fields, and detail fields only in a side panel.
// Written content without images (scripts): a narrow list and the item always open beside it (second half of this file).
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel" });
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
const WITH_COVER = [...FIELDS, { id: "cover", label: "Cover", type: "image" }];
const ITEM = { type: "Design", postedAt: "", networks: "TikTok", tiktok: "", format: "Vertical", sponsored: false, script: "", createdAt: "2026-11-01", updatedAt: "2026-11-01" };

async function visit(page) {
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Acme" }).click();
  await page.locator(".pw-workspace").getByRole("button", { name: /^Modules/ }).first().click();
}
async function openTracker(page, { width, theme = "noyau", lang = "en", fields = WITH_COVER, archive = null, height = 900, tweak = (items) => items, serve = null, ready = ".module-tracker-item" }) {
  await page.setViewportSize({ width, height });
  await seedStorage(page, { lang, theme });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const project = { id: "project-test", name: "Acme", profileId: "owner", canEdit: true };
  const tracker = { label: "Videos", itemLabel: "video", titleField: "name", archive, view: "list", fields };
  const module = { id: "videos", projectId: project.id, project: "Acme", name: "Videos & scripts", description: "Videos", glyph: "VID", accent: "#6aa8ff", enabled: true, state: "ready", environment: "development", links: [], tracker, canEdit: true };
  let items = tweak([
    { ...ITEM, id: "a", name: "Welcome aboard", status: "Posted", postedAt: "2026-12-01", tiktok: LINK, script: "<p>Hello and welcome.</p>", archivedAt: "2026-12-01T10:00:00.000Z", position: 0 },
    { ...ITEM, id: "b", name: "Behind the scenes", status: "Script ready", script: "<p>Second script.</p>", archivedAt: null, position: 1 },
    ...Array.from({ length: 14 }, (_, index) => ({ ...ITEM, id: `c${index}`, name: `Idea ${index + 1}`, status: "To do", archivedAt: null, position: index + 2 })),
  ]);
  const patches = [], orders = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let body = {};
    // `serve` answers first: a refusal, or an answer held back by the test.
    if (await serve?.({ route, request, path })) return;
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/modules") body = { modules: [module], proposals: [] };
    else if (path === "/api/projects") body = { projects: [project] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    else if (path === "/api/modules/videos/tracker") body = { tracker, items, tags: {} };
    else if (path === "/api/modules/videos/tracker/items") { body = { item: { ...ITEM, ...request.postDataJSON(), status: "To do", id: "new", archivedAt: null, position: items.length } }; items = [...items, body.item]; }
    else if (path === "/api/modules/videos/tracker/order") { orders.push(request.postDataJSON().ids); body = { ordered: items.length }; }
    else if (path.startsWith("/api/modules/videos/tracker/items/") && request.method() === "DELETE") { const id = path.split("/").at(-1); items = items.filter((item) => item.id !== id); body = { removed: id }; }
    else if (path.startsWith("/api/modules/videos/tracker/items/") && request.method() === "PATCH") {
      const id = path.split("/").at(-1), values = request.postDataJSON();
      patches.push({ id, ...values });
      items = items.map((item) => item.id === id ? { ...item, ...values } : item);
      body = { item: items.find((item) => item.id === id) };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await visit(page);
  const list = page.locator(".module-tracker");
  await expect(list.locator(ready).first()).toBeVisible();
  return { orders, list, panel: list.locator(".module-tracker-panel"), row: (id) => list.locator(`.module-tracker-item[data-id="${id}"]`), patches, errors };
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
  const { list, row, panel } = await openTracker(page, { width: 1280, fields: WITH_COVER.filter((field) => !field.detail), archive: { field: "status", value: "Posted" } });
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

// Split view.
const PARAGRAPH = "Open on the empty street at dawn, then cut to the workshop as the lights come on one by one.";
const LONG = Array.from({ length: 40 }, (_, index) => `<p>${index + 1}. ${PARAGRAPH}</p>`).join("");
const LONG_NAME = "Why the workshop opens before sunrise, and what the first visitors of the day always ask";
const LINKS = { postedAt: "2026-12-01", networks: "TikTok", tiktok: "https://www.tiktok.com/@acme/video/1", script: LONG };
async function openSplit(page, options) {
  const opened = await openTracker(page, { fields: FIELDS, ready: ".tracker-side-row", ...options, tweak: options.tweak || ((items) => items.map((item) => item.id === "a" ? { ...item, ...LINKS } : item.id === "c4" ? { ...item, name: LONG_NAME } : item)) });
  const { list } = opened;
  const side = list.locator(".tracker-side"), doc = list.locator(".tracker-doc");
  return { ...opened, side, doc, line: (id) => side.locator(`[data-id="${id}"] .tracker-side-item`), script: doc.getByRole("textbox", { name: "Script" }), current: side.locator('[aria-current="true"]') };
}

for (const width of [390, 820, 1024, 1280, 1920]) for (const theme of ["noyau", "light"]) test(`tracker split: look at ${width}px, ${theme}`, async ({ page }) => {
  const { doc, side, line, script, errors } = await openSplit(page, { width, theme });
  const sheet = width < 1024;
  if (sheet) {
    await expect(doc).toHaveCount(0);
    await page.screenshot({ path: shotPath(`tracker-split-list-${width}-${theme}.png`) });
    expect(await audit(page)).toEqual([]);
    await line("a").click();
  }
  await expect(script).toContainText("Open on the empty street");
  await page.screenshot({ path: shotPath(`tracker-split-${width}-${theme}.png`) });
  expect(await audit(page)).toEqual([]);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const box = await doc.boundingBox(), list = await side.boundingBox();
  if (sheet) expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 0, width, 900]);
  else {
    expect(list.width).toBeGreaterThan(260);
    expect(list.width).toBeLessThan(300);
    expect(box.x).toBeGreaterThan(list.x + list.width);
    if (width >= 1280) expect(box.width).toBeGreaterThan(list.width * 1.8);
  }
  // Secondary facts: small, two lines at most.
  const facts = doc.locator(".tracker-doc-facts");
  expect((await facts.boundingBox()).height).toBeLessThan(48);
  // The whole text is laid out, without a scroll box of its own.
  expect(await script.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  await doc.getByRole("button", { name: "Edit" }).click();
  await expect(doc.getByRole("textbox", { name: "TikTok link" })).toBeVisible();
  await page.screenshot({ path: shotPath(`tracker-split-edit-${width}-${theme}.png`) });
  expect(await audit(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("tracker split: the list scrolls alone and stays in view while a long text is read", async ({ page }) => {
  const { side, script, line, doc } = await openSplit(page, { width: 1280, height: 700 });
  await script.getByText("40. Open").scrollIntoViewIfNeeded();
  await expect(line("a")).toBeInViewport({ ratio: 0.98 });
  await expectUncovered(line("a"));
  await page.screenshot({ path: shotPath("tracker-split-scrolled.png") });
  const scroll = side.locator(".tracker-side-scroll");
  expect(await scroll.evaluate((node) => node.scrollHeight > node.clientHeight + 40)).toBe(true);
  // Another item starts at its title, below the page top bar.
  await line("b").click();
  await expect(script).toHaveText("Second script.");
  await expectUncovered(doc.getByRole("heading", { name: "Behind the scenes" }));
});

test("tracker split: first item on arrival, then the chosen one, arrows, filter and search", async ({ page }) => {
  const { list, doc, side, current, script, line } = await openSplit(page, { width: 1280 });
  await expect(current).toContainText("Welcome aboard");
  await expect(doc.getByRole("heading")).toHaveText("Welcome aboard");
  await current.focus();
  await page.keyboard.press("ArrowUp");
  await expect(current).toContainText("Welcome aboard");
  await page.keyboard.press("ArrowDown");
  await expect(script).toHaveText("Second script.");
  await expect(line("b")).toBeFocused();
  for (let index = 0; index < 14; index += 1) await page.keyboard.press("ArrowDown");
  await expect(current).toContainText("Idea 14");
  await expect(current).toBeInViewport({ ratio: 0.98 });
  await list.locator(".module-tracker-filters button", { hasText: "Script ready" }).click();
  await expect(current).toContainText("Behind the scenes");
  await list.locator(".module-tracker-filters button", { hasText: "All" }).click();
  await expect(current).toContainText("Idea 14");
  const search = side.getByRole("searchbox");
  await search.fill("empty street");
  await expect(side.locator("[data-id]")).toHaveCount(1);
  await expect(doc.getByRole("heading")).toHaveText("Welcome aboard");
  await search.fill("nothing like this");
  await expect(side.getByText("No results")).toBeVisible();
  await expect(doc).toHaveCount(0);
  await page.screenshot({ path: shotPath("tracker-split-no-result.png") });
  expect(await audit(page)).toEqual([]);
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(current).toContainText("Idea 14");
  // The choice is found again on the next visit.
  await visit(page);
  await expect(current).toContainText("Idea 14");
  await expect(current).toBeInViewport({ ratio: 0.98 });
});

test("tracker split: facts are short links and filled fields; the rest shows while editing", async ({ page }) => {
  const { doc, patches } = await openSplit(page, { width: 1280 });
  const facts = doc.locator(".tracker-doc-facts");
  const link = facts.getByRole("link", { name: "Open TikTok link in a new tab" });
  await expect(link).toHaveText("TikTok");
  await expect(link).toHaveAttribute("href", LINKS.tiktok);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(facts).toContainText("Posted on Dec 1, 2026");
  await expect(facts).not.toContainText("Sponsored");
  await doc.getByRole("button", { name: "Edit" }).click();
  await expect(doc.getByText("Sponsored", { exact: true })).toBeVisible();
  const field = doc.getByRole("textbox", { name: "TikTok link" });
  await field.fill("");
  await doc.getByRole("button", { name: "Done" }).click();
  await expect(link).toHaveCount(0);
  await expect.poll(() => patches).toEqual([{ id: "a", tiktok: "" }]);
});

test("tracker split: the edited item stays when it leaves the filter; add, delete and reorder", async ({ page }) => {
  const { list, doc, current, line, side, orders, patches } = await openSplit(page, { width: 1280 });
  await list.locator(".module-tracker-filters button", { hasText: "To do" }).click();
  await expect(current).toContainText("Idea 1");
  await line("c1").click();
  await doc.locator(".module-tracker-cell.status select").selectOption("Script ready");
  await expect(current).toContainText("Idea 2");
  await expect(current).toContainText("Script ready");
  await expect.poll(() => patches).toEqual([{ id: "c1", status: "Script ready" }]);
  await line("c2").click();
  await expect(line("c1")).toHaveCount(0);
  await list.locator(".module-tracker-filters button", { hasText: "All" }).click();
  // Deleting selects the next row, or the previous one at the end.
  const remove = async () => { await doc.getByRole("button", { name: "Delete" }).click(); await page.getByRole("alertdialog").or(page.locator(".ny-modal")).getByRole("button", { name: "Delete" }).click(); };
  await remove();
  await expect(current).toContainText("Idea 4");
  await line("c13").click();
  await remove();
  await expect(current).toContainText("Idea 13");
  await list.getByRole("button", { name: /Add: video/ }).click();
  await list.locator(".module-tracker-form input").first().fill("Fresh idea");
  await list.getByRole("button", { name: "Create" }).click();
  await expect(current).toContainText("Fresh idea");
  await expect(current).toBeInViewport({ ratio: 0.98 });
  await line("a").click();
  await line("b").hover();
  const handle = side.locator('[data-id="b"] .module-tracker-handle'), top = await line("a").boundingBox(), from = await handle.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, top.y + 4, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => orders.at(-1)?.slice(0, 2)).toEqual(["b", "a"]);
  await expect(current).toContainText("Welcome aboard");
});

test("tracker split: text typed just before another item opens is saved on its own item, even answered late", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { script, line, patches, doc } = await openSplit(page, { width: 1280, serve: async ({ request, path }) => {
    if (request.method() === "PATCH" && path.endsWith("/b")) await held;
    return false;
  } });
  await line("b").click();
  await script.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Added line.");
  // No pause and no focus change first: the item goes away while the save is still waiting.
  await page.evaluate(() => document.querySelector('.tracker-side [data-id="c0"] .tracker-side-item').click());
  await expect(doc.getByRole("heading")).toHaveText("Idea 1");
  await script.click();
  await page.keyboard.type("Text of idea one");
  release();
  await expect.poll(() => patches.map(({ id, script: text }) => [id, text?.replace(/<[^>]+>/g, "").replaceAll("&nbsp;", " ")])).toEqual([["b", "Second script. Added line."], ["c0", "Text of idea one"]]);
  await expect(doc.getByRole("heading")).toHaveText("Idea 1");
  await expect(script).toHaveText("Text of idea one");
  await line("b").click();
  await expect(script).toHaveText("Second script. Added line.");
});

test("tracker split: text the server refuses is kept, shown as not saved, and sent again", async ({ page }) => {
  let down = true;
  const { list, side, script, line, patches } = await openSplit(page, { width: 1280, serve: async ({ route, request }) => {
    if (request.method() !== "PATCH" || !down) return false;
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Server unavailable" }) });
    return true;
  } });
  await line("b").click();
  await script.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Typed while offline");
  await line("c0").click();
  await expect(list.getByRole("alert")).toContainText("Some text could not be saved");
  await expect(side.locator('[data-id="b"]')).toContainText("Not saved");
  await page.screenshot({ path: shotPath("tracker-split-not-saved.png") });
  expect(await audit(page)).toEqual([]);
  await line("b").click();
  await expect(script).toHaveText("Typed while offline");
  down = false;
  await list.getByRole("button", { name: "Retry" }).click();
  await expect(list.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => patches).toMatchObject([{ id: "b", script: expect.stringContaining("Typed while offline") }]);
});

test("tracker split: on a phone the item is a screen of its own, Back and Escape return to the list", async ({ page }) => {
  const { doc, script, line, patches } = await openSplit(page, { width: 390 });
  await line("b").click();
  await script.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" More.");
  await doc.getByRole("button", { name: "Back" }).click();
  await expect(doc).toHaveCount(0);
  await expect.poll(() => patches.length).toBe(1);
  await expect(line("b")).toBeFocused();
  await line("a").click();
  await script.getByText("40. Open").scrollIntoViewIfNeeded();
  await expectUncovered(doc.getByRole("button", { name: "Back" }));
  await page.keyboard.press("Escape");
  await expect(doc).toHaveCount(0);
  await line("a").click();
  await expect(doc).toBeVisible();
  await page.goBack();
  await expect(doc).toHaveCount(0);
  await expect(line("a")).toBeVisible();
  await line("c4").click();
  await expect(doc.getByRole("heading")).toHaveText(LONG_NAME);
  await page.screenshot({ path: shotPath("tracker-split-long-title-390.png") });
  expect(await audit(page)).toEqual([]);
});

for (const width of [390, 1280]) test(`tracker split: loading, error and empty at ${width}px`, async ({ page }) => {
  let state = "loading", release;
  const held = new Promise((resolve) => { release = resolve; });
  const { list } = await openSplit(page, { width, tweak: () => [], ready: ".nysk", serve: async ({ route, path }) => {
    if (path !== "/api/modules/videos/tracker") return false;
    if (state === "loading") { await held; state = "error"; }
    if (state !== "error") return false;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Tracker unavailable" }) });
    return true;
  } });
  await page.screenshot({ path: shotPath(`tracker-split-loading-${width}.png`) });
  expect(await audit(page)).toEqual([]);
  release();
  await expect(list.getByRole("alert")).toBeVisible();
  await page.screenshot({ path: shotPath(`tracker-split-error-${width}.png`) });
  expect(await audit(page)).toEqual([]);
  state = "ok";
  await list.getByRole("button", { name: "Retry" }).click();
  await expect(list.getByText("No video yet")).toBeVisible();
  await page.screenshot({ path: shotPath(`tracker-split-empty-${width}.png`) });
  expect(await audit(page)).toEqual([]);
});

test("tracker split: with an archive, archived items open from their section", async ({ page }) => {
  const { side, line, doc, current } = await openSplit(page, { width: 1280, archive: { field: "status", value: "Posted" } });
  await expect(current).toContainText("Behind the scenes");
  await side.locator("summary").click();
  await line("a").click();
  await expect(doc.getByText(/^Archived on/)).toBeVisible();
  await expect(line("a")).toBeInViewport({ ratio: 0.98 });
});
