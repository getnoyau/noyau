// SPDX-License-Identifier: AGPL-3.0-only
// Agent-written HTML in the native apps: it runs only when the app binary says that frames cannot reach native code
// (NoyauLiveUi.info().framesIsolated); older apps show the code. The browser case shows that the same reply runs elsewhere.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const shots = process.env.HTML_VIEWER_CAPTURE;
const REPLY = { direction: "out", kind: "reply", text: "Move the slider:\n\n```html-preview\n<div style=\"padding: 24px\"><label>Rate <input type=\"range\" oninput=\"value_.textContent = this.value\"></label> <output id=\"value_\">50</output></div>\n<script>document.body.dataset.ran = \"yes\";</script>\n```" };
const FRAME = 'iframe[src*="html-frame"]';

async function openReply(page, native, { framesIsolated, width = 390, theme = "noyau" } = {}) {
  await page.setViewportSize({ width, height: 844 });
  await page.route(/\/demo-data\.js/, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const list = '"demo-atlas-tests": [';
    expect(source).toContain(list);
    await route.fulfill({ response, body: source.replace(list, () => `${list}\n{ ...${JSON.stringify(REPLY)}, at: at(31) },`) });
  });
  await page.addInitScript(({ name, isolated }) => {
    if (name) window.CapacitorCustomPlatform = { name, plugins: {} };
    // What native-bridge.js leaves on the page: the plugin's methods, and one entry point that calls them.
    if (isolated !== undefined) window.Capacitor = {
      PluginHeaders: [{ name: "NoyauLiveUi", methods: [{ name: "info", rtype: "promise" }] }],
      nativePromise: async () => ({ api: 3, platform: name, instance: true, bundled: true, failed: [], framesIsolated: isolated }),
    };
    localStorage.setItem("noyau:lang", "en");
    localStorage.setItem("noyau:demo", "1");
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, { name: native, isolated: framesIsolated });
  const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
  await page.goto(`${base}/?demo=1&theme=${theme}&session=demo-atlas-tests`);
  const block = page.locator(".ny-html-render");
  await expect(block).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  return block;
}

const viewerSettled = (page) => page.waitForFunction(() => document.querySelector(".ny-modal")?.getAnimations().every((animation) => animation.playState !== "running"));

test("browser: the reply runs in its frame", async ({ page }) => {
  await openReply(page, "");
  await expect(page.frameLocator(FRAME).locator("body")).toHaveAttribute("data-ran", "yes");
});

// undefined: an installed app without the plugin's answer; false: a phone whose WebView gives the bridge to every frame.
for (const [native, framesIsolated] of [["ios", undefined], ["android", undefined], ["android", false]]) {
  test(`${native} app, frames isolated: ${framesIsolated}: the code and a download, never a frame`, async ({ page }) => {
    const block = await openReply(page, native, { framesIsolated });
    await expect(block.locator(".ny-html-render-code")).toContainText('type="range"');
    await expect(block.getByText("do not run in the mobile app")).toBeVisible();
    await expect(block.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(block.getByRole("button", { name: "Preview" })).toHaveCount(0);
    await block.evaluate((node) => node.scrollIntoView({ block: "center" }));
    expect(await auditUi(page, { scope: ".ny-html-render" })).toEqual([]);

    await block.getByRole("button", { name: "Open" }).click();
    const viewer = page.locator(".nyhv-viewer");
    await expect(viewer.locator(".project-file-preview-code")).toContainText('type="range"');
    await expect(viewer.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(viewer.getByRole("radio")).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: "Reload" })).toHaveCount(0);
    await expect(page.locator(FRAME)).toHaveCount(0);
    await viewerSettled(page);
    expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
  });
}

for (const native of ["ios", "android"]) for (const width of [390, 1280]) for (const theme of ["noyau", "light"]) {
  test(`${native} app with isolated frames: the preview runs, ${width} px, ${theme}`, async ({ page }) => {
    const capture = async (name) => { if (shots) await page.screenshot({ path: `${shots}/native-preview-${name}-${native}-${width}-${theme}.png` }); };
    const block = await openReply(page, native, { framesIsolated: true, width, theme });
    const inline = block.frameLocator(FRAME);
    await expect(inline.locator("body")).toHaveAttribute("data-ran", "yes");
    await expect(block.locator(FRAME)).toHaveAttribute("sandbox", "allow-scripts");
    await inline.getByRole("slider").fill("80");
    await expect(inline.locator("output")).toHaveText("80");
    await expect(block.getByText("do not run in the mobile app")).toHaveCount(0);
    await block.evaluate((node) => node.scrollIntoView({ block: "center" }));
    expect(await auditUi(page, { scope: ".ny-html-render" })).toEqual([]);
    await capture("block");

    await block.getByRole("button", { name: "Open" }).click();
    const viewer = page.locator(".nyhv-viewer");
    await expect(viewer.frameLocator(FRAME).locator("body")).toHaveAttribute("data-ran", "yes");
    await viewerSettled(page);
    expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
    await capture("open");
    await viewer.getByRole("radio", { name: "Code" }).click();
    await expect(viewer.locator(".project-file-preview-code")).toContainText('type="range"');
    await expect(viewer.locator(FRAME)).toHaveCount(0);
  });
}
