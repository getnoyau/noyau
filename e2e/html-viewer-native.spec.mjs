// SPDX-License-Identifier: AGPL-3.0-only
// Native apps never run agent-written HTML: a frame could reach the native bridge. The browser case shows that the same reply does run elsewhere.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const shots = process.env.HTML_VIEWER_CAPTURE;
const REPLY = { direction: "out", kind: "reply", text: "Move the slider:\n\n```html-preview\n<label>Rate <input type=\"range\"></label>\n<script>document.body.dataset.ran = \"yes\";</script>\n```" };
const FRAME = 'iframe[src*="html-frame"]';

async function openReply(page, native) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/demo-data\.js/, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const list = '"demo-atlas-tests": [';
    expect(source).toContain(list);
    await route.fulfill({ response, body: source.replace(list, () => `${list}\n{ ...${JSON.stringify(REPLY)}, at: at(31) },`) });
  });
  await page.addInitScript((name) => {
    if (name) window.CapacitorCustomPlatform = { name, plugins: {} };
    localStorage.setItem("noyau:lang", "en");
    localStorage.setItem("noyau:demo", "1");
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, native);
  const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
  await page.goto(`${base}/?demo=1&session=demo-atlas-tests`);
  const block = page.locator(".ny-html-render");
  await expect(block).toBeVisible({ timeout: 20_000 });
  return block;
}

test("browser: the reply runs in its frame", async ({ page }) => {
  await openReply(page, "");
  await expect(page.frameLocator(FRAME).locator("body")).toHaveAttribute("data-ran", "yes");
});

for (const native of ["ios", "android"]) {
  test(`${native} app: the code and a download, never a frame`, async ({ page }) => {
    const block = await openReply(page, native);
    await expect(block.locator(".ny-html-render-code")).toContainText('type="range"');
    await expect(block.getByText("do not run in the mobile app")).toBeVisible();
    await expect(block.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(block.getByRole("button", { name: "Preview" })).toHaveCount(0);
    await block.evaluate((node) => node.scrollIntoView({ block: "center" }));
    expect(await auditUi(page, { scope: ".ny-html-render" })).toEqual([]);
    if (shots) await page.screenshot({ path: `${shots}/html-viewer-native-block-${native}.png` });

    await block.getByRole("button", { name: "Open" }).click();
    const viewer = page.locator(".nyhv-viewer");
    await expect(viewer.locator(".project-file-preview-code")).toContainText('type="range"');
    await expect(viewer.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(viewer.getByRole("radio")).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: "Reload" })).toHaveCount(0);
    await expect(page.locator(FRAME)).toHaveCount(0);
    await page.waitForFunction(() => document.querySelector(".ny-modal")?.getAnimations().every((animation) => animation.playState !== "running"));
    expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
    if (shots) await page.screenshot({ path: `${shots}/html-viewer-native-open-${native}.png` });
  });
}
