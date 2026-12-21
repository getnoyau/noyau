// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const tracker = { label: "Videos", itemLabel: "video", titleField: "title", view: "gallery", coverField: "cover", videoField: "video", descriptionField: "description", archive: null, fields: [
  { id: "title", label: "Title", type: "text", required: true },
  { id: "status", label: "Status", type: "select", options: ["Ready", "Published"] },
  { id: "description", label: "Description", type: "longtext" },
  { id: "cover", label: "Cover", type: "image" },
  { id: "video", label: "Video", type: "video" },
] };

for (const theme of ["noyau", "light"]) for (const width of [390, 1280]) test(`gallery add, edit, manual fields and delete, ${theme} at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const project = { id: "project-test", name: "Test project", profileId: "owner", canEdit: true };
  let n = 3;
  let items = [
    { id: "i1", key: "welcome", title: "Welcome aboard", status: "Ready", description: "Agent text", cover: "upload:x.png", video: "upload:x.mp4", manual: [], position: 0, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T10:00:00Z" },
    { id: "i2", key: "slow", title: "Slow down", status: "Published", description: "", cover: "", video: "", manual: [], position: 1, createdAt: "2026-12-20T10:00:01Z", updatedAt: "2026-12-20T10:00:01Z" },
  ];
  const uploads = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (/\/image\/cover$/.test(path) && method === "GET") return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (/\/video\/video$/.test(path) && method === "GET") return route.fulfill({ status: 200, contentType: "video/mp4", body: "" });
    const base = "/api/modules/mod-video/tracker";
    if (path === base) return json({ tracker, items, tags: {} });
    if (path === `${base}/items` && method === "POST") { const item = { id: `i${n++}`, manual: [], position: n, status: "Ready", description: "", cover: "", video: "", ...request.postDataJSON(), createdAt: "2026-12-20T11:00:00Z", updatedAt: "2026-12-20T11:00:00Z" }; items = [...items, item]; return json({ item }); }
    const media = /\/items\/(i\d+)\/(image|video)\/(cover|video)$/.exec(path);
    if (media && method === "POST") { uploads.push(`${media[2]}:${media[1]}`); items = items.map((item) => item.id === media[1] ? { ...item, [media[3]]: `upload:y.${media[2] === "image" ? "png" : "mp4"}`, updatedAt: "2026-12-20T12:00:00Z" } : item); return json({ item: items.find((item) => item.id === media[1]) }); }
    const one = /\/items\/(i\d+)$/.exec(path);
    if (one && method === "PATCH") {
      const body = request.postDataJSON();
      items = items.map((item) => { if (item.id !== one[1]) return item; const next = { ...item, ...body, updatedAt: "2026-12-20T12:00:00Z" }; delete next._release; if (item.key) next.manual = [...new Set([...item.manual.filter((id) => !(body._release || []).includes(id)), ...Object.keys(body).filter((id) => id !== "_release")])]; return next; });
      return json({ item: items.find((item) => item.id === one[1]) });
    }
    if (one && method === "DELETE") { items = items.filter((item) => item.id !== one[1]); return json({ removed: one[1] }); }
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/modules") body = { modules: [{ id: "mod-video", projectId: project.id, name: "Video", description: "", glyph: "V", environment: "development", enabled: true, tracker }], proposals: [] };
    else if (path === "/api/projects") body = { projects: [project] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    await json(body);
  });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Test project" }).click();
  const workspace = page.locator(".pw-workspace");
  await workspace.getByRole("button", { name: /^Modules/ }).click();
  if (!(await workspace.locator(".module-gallery").isVisible())) await workspace.locator(".project-module summary").first().click();
  const cards = workspace.locator(".module-gallery-card");
  await expect(cards).toHaveCount(2);
  // Grid: two columns on a phone, vertical 9:16 covers.
  const a = await cards.nth(0).boundingBox(), b = await cards.nth(1).boundingBox();
  if (width === 390) expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  const cover = await cards.nth(0).locator(".module-gallery-cover").boundingBox();
  expect(Math.abs(cover.height / cover.width - 16 / 9)).toBeLessThan(0.05);
  expect(await auditUi(page, { scope: ".module-gallery" })).toEqual([]);

  // Detail opens with the player and closes with Escape, focus back on the card.
  await cards.nth(0).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("video.module-gallery-player")).toHaveAttribute("src", /video\/video/);
  await expect(dialog).toContainText("Agent text");
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect.getComputedTiming().iterations === Infinity));
  await page.screenshot({ path: shotPath(`gallery-detail-${theme}-${width}.png`) });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(cards.nth(0)).toBeFocused();

  // Edit: the changed title becomes Manual and can be given back.
  await cards.nth(0).click();
  await dialog.getByRole("button", { name: /^(Edit|Modifier)$/ }).click();
  await dialog.getByLabel("Title").fill("My title");
  await dialog.getByRole("button", { name: /^(Save|Enregistrer)$/ }).click();
  await expect(dialog).toContainText("My title");
  await dialog.getByRole("button", { name: /^(Edit|Modifier)$/ }).click();
  await expect(dialog.locator(".module-gallery-manual")).toHaveCount(1);
  expect(await auditUi(page, { scope: '[role="dialog"]' })).toEqual([]);
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect.getComputedTiming().iterations === Infinity));
  await page.screenshot({ path: shotPath(`gallery-edit-${theme}-${width}.png`) });
  await dialog.getByRole("button", { name: "Rendre à l'agent" }).click();
  await expect(dialog.locator(".module-gallery-manual")).toHaveCount(0);
  await dialog.getByRole("button", { name: /^(Cancel|Annuler)$/ }).click();
  await page.keyboard.press("Escape");

  // Add by hand with a cover and a video.
  await workspace.getByRole("button", { name: /^(Ajouter|Add) (vidéo|video)$/i }).click();
  await dialog.getByLabel("Title").fill("Hand made");
  await dialog.locator('input[type="file"]').nth(0).setInputFiles({ name: "c.png", mimeType: "image/png", buffer: PNG });
  await dialog.locator('input[type="file"]').nth(1).setInputFiles({ name: "v.mp4", mimeType: "video/mp4", buffer: Buffer.from("x") });
  await expect(dialog.locator(".module-gallery-thumb")).toBeVisible();
  const thumb = await dialog.locator(".module-gallery-thumb").boundingBox();
  expect(Math.abs(thumb.height / thumb.width - 16 / 9)).toBeLessThan(0.05);
  expect(await auditUi(page, { scope: '[role="dialog"]' })).toEqual([]);
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect.getComputedTiming().iterations === Infinity));
  await page.screenshot({ path: shotPath(`gallery-add-cover-${theme}-${width}.png`) });
  await dialog.getByRole("button", { name: /^(Create|Créer)$/ }).click();
  await expect(dialog).toContainText("Hand made");
  expect(uploads).toEqual(["image:i3", "video:i3"]);
  await page.keyboard.press("Escape");
  await expect(cards).toHaveCount(3);

  // Delete asks first.
  await cards.nth(2).click();
  await dialog.getByRole("button", { name: /^(Delete|Supprimer)$/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /^(Delete|Supprimer)$/ }).click();
  await expect(cards).toHaveCount(2);
  await page.screenshot({ path: shotPath(`gallery-grid-${theme}-${width}.png`) });
});
