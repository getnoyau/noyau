// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

async function openPage(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 860 }, hasTouch: width < 700, ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${noyau.url}/`);
  return { context, page, errors };
}

for (const width of [1280, 390]) {
  test(`the owner opens RustDesk aimed at this computer (${width} px)`, async ({ browser }) => {
    const { context, page, errors } = await openPage(browser, width);
    if (width < 700) {
      await page.locator('[data-tab="space"]').click();
      await page.getByRole("button", { name: "Remote control" }).click();
    } else {
      await page.locator(".ny-foot-remote").click();
    }
    const dialog = page.getByRole("dialog", { name: "Control this computer" });
    await expect(dialog.getByRole("heading", { name: "With RustDesk" })).toBeVisible();
    // A machine with RustDesk answering shows its address at once: the form is reached the same way either way.
    const change = dialog.getByRole("button", { name: "Change address" });
    if (await change.isVisible()) await change.click();
    await dialog.getByLabel("RustDesk ID or address of this computer").fill("123 456 789");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByLabel("RustDesk ID or address of this computer")).toHaveCount(0);
    await expect(dialog.getByRole("link", { name: "Open RustDesk" })).toHaveAttribute("href", "rustdesk://connection/new/123456789");
    await expect(dialog.locator("code")).toHaveText("123456789");
    await expect(dialog.getByRole("link", { name: "Nothing opened? Install RustDesk" })).toHaveAttribute("href", "https://rustdesk.com/download");
    expect(await auditUi(page, { scope: "[role=dialog]" })).toEqual([]);
    await page.screenshot({ path: shotPath(`remote-control-${width}.png`) });
    await dialog.getByRole("button", { name: "Change address" }).click();
    await dialog.getByLabel("RustDesk ID or address of this computer").fill("1?password=x");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Type a RustDesk ID");
    expect(await auditUi(page, { scope: "[role=dialog]" })).toEqual([]);
    await page.screenshot({ path: shotPath(`remote-control-edit-${width}.png`) });
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("the command palette offers it too, and the foot of the sidebar stays in line", async ({ browser }) => {
  const { context, page } = await openPage(browser, 1280);
  await expect(page.locator(".ny-foot-remote")).toBeVisible();
  expect(await auditUi(page, { scope: ".ny-sidebar-foot" })).toEqual([]);
  await page.locator(".ny-sidebar").screenshot({ path: shotPath("remote-control-sidebar.png") });
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").or(page.locator(".palette input")).first().fill("control this");
  await page.locator(".palette").getByText("Control this computer").click();
  await expect(page.getByRole("dialog", { name: "Control this computer" })).toBeVisible();
  await context.close();
});
