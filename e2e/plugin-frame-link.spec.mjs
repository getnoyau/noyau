// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Page not controlled by the service worker (forced reload, reload after an update, private window): plugin pages come from the signed link.
// The data folder is hidden here, like the .data of a real install.
let noyau;
let source;

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-link-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "pantry", name: "Pantry", version: "1.0.0", description: "Frame page.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: [],
    contributes: { views: [{ id: "main", title: "Pantry", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "ui", "index.html"), "<!doctype html><html><head><link rel=\"stylesheet\" href=\"app.css\"></head><body><h1 id=\"title\">Loading</h1><script src=\"app.js\"></script></body></html>");
  await fs.writeFile(path.join(source, "ui", "app.css"), "#title { color: rgb(1, 2, 3); }");
  await fs.writeFile(path.join(source, "ui", "app.js"), "document.getElementById(\"title\").textContent = \"Shelves\";");
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n", folderPrefix: ".noyau-data-" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

test("a plugin page opens without the service worker, with its script and its style", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: [] });
  await noyau.api(context, "PATCH", "/api/plugins/pantry", { enabled: true });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:pantry/main")}`);
  await expect(page.locator("iframe.nyplug-frame")).toHaveAttribute("src", /^\/plugin-frame\/(?!local\/)/);
  const title = page.frameLocator("iframe.nyplug-frame").locator("#title");
  await expect(title).toHaveText("Shelves");
  await expect(title).toHaveCSS("color", "rgb(1, 2, 3)");
  await context.close();
});
