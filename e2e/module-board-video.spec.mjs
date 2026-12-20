// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

// A 1x1 PNG stands in for the poster; the video itself only needs to exist as an element.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
for (const theme of ["noyau", "light"]) for (const width of [390, 1280]) test(`board card plays a video with its poster, ${theme} at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const project = { id: "project-test", name: "Projet test", profileId: "owner", canEdit: true };
  const board = { availability: "ready", title: "Videos", summary: "", generatedAt: "2026-12-20T10:00:00.000Z", sections: [{ title: "Latest", note: "", rows: [], cards: [
    { title: "Welcome aboard", subtitle: "welcome-habillage-v7", badge: "Ready", tone: "ready", lines: [], links: [], images: [], videos: [{ file: "sample.mp4", poster: "sample.png", label: "", version: "1" }] },
  ] }] };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/board/media/sample.png")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (path.endsWith("/board/media/sample.mp4")) return route.fulfill({ status: 200, contentType: "video/mp4", body: "" });
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/modules") body = { modules: [{ id: "mod-video", projectId: project.id, name: "Video", description: "", glyph: "V", environment: "development", enabled: true, board }], proposals: [] };
    else if (path === "/api/projects") body = { projects: [project] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Projet test" }).click();
  const workspace = page.locator(".pw-workspace");
  await workspace.getByRole("button", { name: /^Modules/ }).click();
  if (!(await workspace.locator(".module-board").isVisible())) await workspace.locator(".project-module summary").first().click();
  const video = workspace.locator("video.module-board-video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("preload", "metadata");
  await expect(video).toHaveAttribute("src", /\/api\/modules\/mod-video\/board\/media\/sample\.mp4/);
  await expect(video).toHaveAttribute("poster", /sample\.png/);
  expect(await video.evaluate((element) => element.controls)).toBe(true);
  const box = await video.boundingBox();
  expect(box.width).toBeLessThanOrEqual(width);
  expect(await auditUi(page, { scope: ".module-board" })).toEqual([]);
  await page.screenshot({ path: shotPath(`module-board-video-${theme}-${width}.png`) });
});
