// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const item = (id, state, { isNeeded = true, isLost = false } = {}) => ({ id, state, isNeeded, isLost });

async function mockServer(page, { items, isOn = true, permissions = { screen: true, accessibility: false }, isAvailable = true }) {
  const server = { items, posts: [] };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    if (request.method() === "POST") {
      server.posts.push([pathname, request.postDataJSON()]);
      return json({});
    }
    if (pathname === "/api/mac-permissions") return json(isAvailable ? { isAvailable, name: "Noyau", items: server.items } : { isAvailable });
    if (pathname === "/api/screen-control") return json({ computer: { enabled: isOn } });
    if (pathname === "/api/screen-control/helper") return json({ installed: true, permissions });
    return json({});
  });
  return server;
}

for (const width of [1280, 390]) {
  test(`each permission shows its state and one way forward (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const server = await mockServer(page, { items: [item("desktop", "not-asked"), item("documents", "denied", { isLost: true }), item("downloads", "not-asked", { isNeeded: false })] });
    await page.goto("/e2e/mac-permissions.html");
    const setting = page.getByTestId("mac-permissions-setting");
    await expect(setting).toContainText("Noyau is waiting for a permission.");
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    await setting.getByRole("button", { name: "Review" }).click();
    const dialog = page.getByRole("dialog", { name: "macOS permissions" });
    const row = (id) => dialog.getByTestId(`mac-permission-${id}`);
    await expect(dialog).toContainText("“Noyau”");
    await expect(dialog).toContainText("Your agents run inside Noyau");
    await expect(dialog).not.toContainText("Full Disk Access");
    await expect(row("desktop")).toContainText("Not asked yet");
    await expect(row("desktop")).toContainText("Done on the Mac itself");
    await expect(row("documents")).toContainText("Not allowed");
    await expect(row("documents").getByRole("alert")).toContainText("This was allowed before");
    await expect(row("downloads")).toContainText("Not needed");
    await expect(row("downloads").getByRole("button")).toHaveCount(0);
    await expect(row("screen")).toContainText("Allowed");
    await expect(row("accessibility")).toContainText("Not allowed");
    expect(server.posts).toEqual([]);
    expect(await auditUi(page, { scope: ".ny-modal, [role=dialog]" })).toEqual([]);
    await page.screenshot({ path: shotPath(`mac-permissions-${width}.png`), animations: "disabled" });

    await row("desktop").getByRole("button", { name: "Ask now" }).click();
    await row("documents").getByRole("button", { name: "Open the setting" }).click();
    await row("accessibility").getByRole("button", { name: "Open the setting" }).click();
    await expect.poll(() => server.posts).toEqual([
      ["/api/mac-permissions/ask", { folder: "desktop" }],
      ["/api/mac-permissions/settings", {}],
      ["/api/screen-control/helper/permissions", { grant: "accessibility" }],
    ]);
    // Answered on the Mac: the open page follows by itself.
    server.items = [item("desktop", "granted"), item("documents", "granted"), item("downloads", "not-asked", { isNeeded: false })];
    await expect(row("desktop")).toContainText("Allowed", { timeout: 10_000 });
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
}

test("computer control off asks for nothing more, and another system shows no row", async ({ page }) => {
  await mockServer(page, { items: [item("desktop", "granted"), item("documents", "granted"), item("downloads", "granted")], isOn: false, permissions: null });
  await page.goto("/e2e/mac-permissions.html");
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByTestId("mac-permission-screen")).toContainText("Not needed");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Open the setting" })).toHaveCount(0);
  await mockServer(page, { items: [], isAvailable: false });
  await page.reload();
  await expect(page.getByTestId("mac-permissions-setting")).toHaveCount(0);
});
