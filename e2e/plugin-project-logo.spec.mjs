// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { squeezeSizelessSvg } from "./helpers/sizeless-svg.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// The logo a plugin page receives keeps its proportions, also when it is an SVG with only a viewBox.
let noyau;
let source;
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#0b0d10"/></svg>';
const PAGE = `<!doctype html><html><body><img id="logo" alt="logo"><script>
addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.id !== 1) return;
  document.getElementById("logo").src = event.data.result.projects.find(({ name }) => name === "Atlas").logo;
});
parent.postMessage({ type: "noyau:core", op: "projects.list", id: 1 }, "*");
</script></body></html>`;
const PERMISSIONS = ["projects:read"];

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-logo-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "gallery", name: "Gallery", version: "1.0.0", description: "Shows project logos.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: PERMISSIONS, server: "server.js",
    contributes: { views: [{ id: "main", title: "Gallery", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({});\n");
  await fs.writeFile(path.join(source, "ui", "index.html"), PAGE);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

test("a square SVG logo without a size fills its square in a plugin page", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await squeezeSizelessSvg(context);
  await noyau.login(context);
  const rootPath = path.join(noyau.directory, "atlas");
  await fs.mkdir(rootPath, { recursive: true });
  await fs.writeFile(path.join(rootPath, "logo.svg"), LOGO);
  await noyau.api(context, "POST", "/api/projects", { name: "Atlas", rootPath });
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: PERMISSIONS });
  await noyau.api(context, "PATCH", "/api/plugins/gallery", { enabled: true });

  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:gallery/main")}`);
  const logo = page.frameLocator("iframe.nyplug-frame").locator("#logo");
  await expect.poll(() => logo.evaluate((image) => image.naturalWidth)).toBe(64);
  const opaque = await logo.evaluate((image) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 64 });
    const pen = canvas.getContext("2d");
    pen.drawImage(image, 0, 0);
    return [[1, 32], [62, 32], [32, 1], [32, 62]].map(([x, y]) => pen.getImageData(x, y, 1, 1).data[3]);
  });
  expect(opaque).toEqual([255, 255, 255, 255]);
  await context.close();
});
