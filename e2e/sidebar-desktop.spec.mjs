// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { routeSidebarFixture, sidebarFixture } from "./helpers/sidebar-fixture.mjs";
import { auditUi } from "./ui-audit.mjs";

// Observe that opening a thread does not add a recent entry.
const NO_RECENT_ENTRY_WINDOW_MS = 400;

// Desktop agent navigator (>= 760 px). SIDEBAR_CAPTURE=<dir> also saves screenshots.
const dir = process.env.SIDEBAR_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function open(page, { theme = "noyau", width = 1280, height = 900, demo = false } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ theme, demo }) => {
    localStorage.setItem("noyau:theme", theme);
    if (demo) { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", theme); }
  }, { theme, demo });
  if (!demo) await routeSidebarFixture(page, sidebarFixture(Date.now(), { theme }));
  await page.goto("/");
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  // First start on a fresh device: the views and agents wait as skeletons until the plugin entries are known.
  await expect(page.locator(".ny-nav-skeleton")).toHaveCount(0);
  await waitForAnimations(page);
}

test.describe("captures", () => {
  test.skip(!dir, "captures only on demand");
  for (const theme of ["noyau", "light"]) {
    test(`sidebar many agents ${theme}`, async ({ page }) => {
      await open(page, { theme });
      await page.screenshot({ path: `${dir}/many-${theme}.png` });
      await page.locator(".ny-threads").evaluate((list) => { list.scrollTop = 560; });
      await waitForAnimations(page);
      await page.screenshot({ path: `${dir}/many-${theme}-scrolled.png`, clip: { x: 0, y: 0, width: 640, height: 900 } });
    });
    test(`sidebar demo ${theme}`, async ({ page }) => {
      await open(page, { theme, demo: true });
      await page.screenshot({ path: `${dir}/demo-${theme}.png` });
    });
  }
});

const nav = (page) => page.locator(".ny-sidebar .ny-agent-nav");
const lane = (page, id) => nav(page).locator(`[data-thread-lane="${id}"]`);

test("each agent appears once, attention first", async ({ page }) => {
  await open(page);
  const ids = await nav(page).locator("[data-thread-id]").evaluateAll((rows) => rows.map((row) => row.dataset.threadId));
  expect(ids.length).toBeGreaterThan(20);
  expect(new Set(ids).size).toBe(ids.length);
  await expect(lane(page, "attention").locator(".ny-lane-head b")).toHaveText("4");
  await expect(lane(page, "attention").locator(".ny-row-pill")).toHaveText(["Attend", "Attend", "Erreur", "Limite"]);
  await expect(lane(page, "pinned").locator("[data-thread-id]")).toHaveCount(2);
  await expect(page.locator('[data-thread-lane="recent"]')).toHaveCount(0);
});

test("rows, project headers and the team line are 30 px single lines", async ({ page }) => {
  await open(page);
  const heights = await nav(page).evaluate((list) => ({
    rows: [...list.querySelectorAll("button.ny-thread")].filter((row) => row.checkVisibility()).map((row) => row.getBoundingClientRect().height),
    groups: [...list.querySelectorAll("summary.ny-group-head")].map((head) => head.getBoundingClientRect().height),
    team: [...list.querySelectorAll(".sidebar-team-head")].map((head) => head.getBoundingClientRect().height),
    overflow: [...list.querySelectorAll("button.ny-thread")].filter((row) => row.checkVisibility() && row.getBoundingClientRect().right > list.getBoundingClientRect().right + 0.5).length,
  }));
  expect(new Set(heights.rows)).toEqual(new Set([30]));
  expect(new Set(heights.groups)).toEqual(new Set([30]));
  expect(heights.team).toEqual([30]);
  expect(heights.overflow).toBe(0);
  await expect(nav(page).locator(".sidebar-team-head")).toContainText("Critique");
});

test("« Pour toi » counter follows live state changes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const data = sidebarFixture();
  await routeSidebarFixture(page, data);
  await page.goto("/");
  await expect(lane(page, "attention").locator(".ny-lane-head b")).toHaveText("4");
  const widgets = data.sessions.find((session) => session.name === "Widgets iOS");
  widgets.agentStatus = { state: "available", label: "Disponible" };
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:claude-accounts-changed")));
  await expect(lane(page, "attention").locator(".ny-lane-head b")).toHaveText("3");
  await expect(lane(page, "attention").locator(`[data-thread-id="${widgets.id}"]`)).toHaveCount(0);
  await expect(nav(page).locator(`[data-thread-id="${widgets.id}"]`)).toHaveCount(1);
});

test("chips and search filter the list", async ({ page }) => {
  await open(page);
  await page.locator(".ny-agent-chip", { hasText: "Au travail" }).click();
  await expect(lane(page, "filtered").locator("[data-thread-id]")).toHaveCount(5);
  await page.locator(".ny-agent-chip", { hasText: "Tous" }).click();
  // The magnifier sits between the "Agents" title and the sort button, and filters the list in place.
  const head = page.locator(".ny-agents-head");
  const search = head.getByRole("button", { name: "Filtrer les agents" });
  const [title, glass, sort] = await Promise.all([head.locator(":scope > span").first(), search, head.locator(".ny-sort")].map((el) => el.boundingBox()));
  expect(title.x + title.width).toBeLessThanOrEqual(glass.x);
  expect(glass.x + glass.width).toBeLessThanOrEqual(sort.x);
  await search.click();
  const input = page.locator(".ny-agents-query input");
  await expect(input).toBeFocused();
  await input.fill("Widgets");
  await expect(lane(page, "filtered").locator("[data-thread-id]")).toHaveCount(1);
  await search.click();
  await expect(input).toHaveCount(0);
  await expect(lane(page, "attention")).toBeVisible();
  expect(await auditUi(page, { scope: ".ny-agents-head" })).toEqual([]);
});

test("arrow keys walk rows, P pins the focused agent", async ({ page }) => {
  await open(page);
  const organize = page.waitForRequest((request) => request.url().includes("/api/threads/organize") && request.method() === "POST");
  const first = lane(page, "attention").locator("button.ny-thread").first();
  await first.focus();
  await page.keyboard.press("ArrowDown");
  await expect(lane(page, "attention").locator("button.ny-thread").nth(1)).toBeFocused();
  await page.keyboard.press("p");
  const body = JSON.parse((await organize).postData());
  expect(body.action.type).toBe("pin");
  expect(body.ids).toHaveLength(1);
});

test("dragging an agent onto « Épinglés » pins it", async ({ page }) => {
  await open(page);
  const organize = page.waitForRequest((request) => request.url().includes("/api/threads/organize") && request.method() === "POST");
  const row = nav(page).locator(".ny-group [data-thread-id] button.ny-thread").first();
  const id = await row.evaluate((button) => button.closest("[data-thread-id]").dataset.threadId);
  // Synthetic HTML5 drag: Playwright's mouse drag does not carry custom dataTransfer types reliably.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await row.dispatchEvent("dragstart", { dataTransfer });
  await expect(nav(page)).toHaveClass(/is-dragging/);
  await expect(lane(page, "pinned")).toHaveClass(/is-drop/);
  await lane(page, "pinned").dispatchEvent("dragover", { dataTransfer });
  await lane(page, "pinned").dispatchEvent("drop", { dataTransfer });
  const body = JSON.parse((await organize).postData());
  expect(body).toMatchObject({ ids: [id], action: { type: "pin" } });
});

test("a folded project stays folded after reload", async ({ page }) => {
  await open(page);
  const orbit = nav(page).locator("details.ny-group", { hasText: "Orbit" });
  await expect(orbit).toHaveAttribute("open", "");
  // Stored per profile (profileCacheKey), so match on the key suffix.
  const saved = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.endsWith("agents-collapsed-projects")).map((key) => localStorage.getItem(key)).join("|"));
  const before = await saved();
  await orbit.locator("summary").click();
  await expect(orbit).not.toHaveAttribute("open", "");
  // The fold is saved from the async "toggle" event: reload only once it is stored.
  await expect.poll(saved).not.toBe(before);
  await page.reload();
  await expect(nav(page).locator("details.ny-group", { hasText: "Orbit" })).not.toHaveAttribute("open", "");
});

test("the last row clears the faded bottom edge", async ({ page }) => {
  await open(page, { height: 760 });
  const gap = await nav(page).evaluate((list) => {
    list.scrollTop = list.scrollHeight;
    const rows = [...list.querySelectorAll("button.ny-thread, summary")].filter((row) => row.checkVisibility());
    return list.getBoundingClientRect().bottom - rows.at(-1).getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(32);
});

for (const theme of ["noyau", "light"]) {
  test(`ui audit 1280 ${theme}`, async ({ page }) => {
    await open(page, { theme });
    expect(await auditUi(page, { scope: ".ny-sidebar" })).toEqual([]);
  });
}

test.describe("english", () => {
  test.use({ locale: "en-US" });
  test("ui audit 1280 with search open, longer labels", async ({ page }) => {
    await open(page);
    await expect(page.locator(".ny-agents-head")).toContainText("Agents");
    await expect(lane(page, "attention").locator(".ny-lane-head")).toContainText("For you");
    expect(await auditUi(page, { scope: ".ny-sidebar" })).toEqual([]);
    if (dir) await page.screenshot({ path: `${dir}/many-en-search.png`, clip: { x: 0, y: 0, width: 640, height: 900 } });
  });
});

test("a clicked row keeps its time; a project logo fills its 16 px mark", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("noyau:theme", "noyau"));
  const data = sidebarFixture(Date.now(), { theme: "noyau" });
  data.projects[0].logoUrl = "/e2e-logo.svg";
  await routeSidebarFixture(page, data);
  await page.route("**/e2e-logo.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#3b82f6"/></svg>' }));
  await page.goto("/");
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  const row = nav(page).locator(".ny-thread-row").filter({ has: page.locator(".ny-thread-time") }).first();
  await row.locator(".ny-thread").click();
  await page.mouse.move(900, 600);
  await expect(row.locator(".ny-thread-time")).toHaveCSS("opacity", "1");
  const logo = nav(page).locator(".ny-row-project .project-logo img").first();
  await expect(logo).toBeVisible();
  const box = await logo.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(15);
  if (dir) await page.screenshot({ path: `${dir}/logo-time.png`, clip: { x: 0, y: 0, width: 320, height: 900 } });
});

test("a hovered project keeps its agent count and status beside its actions", async ({ page }) => {
  await open(page);
  const group = page.locator(".ny-agent-nav .sidebar-agent-group:has(> .sidebar-map-actions)").first();
  const head = group.locator("> .sidebar-group-summary");
  await head.hover();
  const meta = head.locator(".sidebar-group-meta");
  await expect(meta).toBeVisible();
  // The meta slides left of the actions on hover (margin-right transition, b2b2a06b).
  await waitForAnimations(page);
  await expect(head.locator(".sidebar-group-count")).toBeVisible();
  const [m, a] = await Promise.all([meta.boundingBox(), group.locator("> .sidebar-map-actions").boundingBox()]);
  expect(m.x + m.width).toBeLessThanOrEqual(a.x + 1);
  expect(await meta.evaluate((node) => getComputedStyle(node).visibility)).toBe("visible");
  if (dir) await head.screenshot({ path: `${dir}/group-hover.png` });
});

test("opening an agent does not make it recent; only real activity does", async ({ page }) => {
  await open(page);
  const recent = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("agents-last-interacted")).flatMap((key) => Object.keys(JSON.parse(localStorage.getItem(key) || "{}"))));
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
  await palette.getByRole("textbox").fill("Onboarding iOS");
  await palette.getByRole("option", { name: /Onboarding iOS/ }).first().click();
  await expect(palette).toBeHidden();
  await page.locator(".ny-agent-nav .ny-thread-row", { hasText: "Accessibilité" }).first().click();
  await page.waitForTimeout(NO_RECENT_ENTRY_WINDOW_MS);
  expect(await recent()).toEqual([]);
  const row = page.locator(".ny-agent-nav .ny-thread-row", { hasText: "Onboarding iOS" }).first();
  await expect(row.locator(".ny-thread-time")).not.toHaveText(/maintenant/);
});

for (const theme of ["noyau", "light"]) {
  test(`Playbooks has its own entry in the sidebar and opens the Playbooks view (${theme})`, async ({ page }) => {
    await open(page, { theme });
    const entry = page.locator('.ny-sidebar [data-nav-id="playbooks"]').first();
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAccessibleName(/^Playbooks/);
    expect(await auditUi(page, { scope: ".ny-sidebar nav" })).toEqual([]);
    await entry.click();
    await expect(entry).toHaveAttribute("aria-current", "page");
  });
}
