// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// A plugin's notification opens the plugin page on the item it is about, on a real isolated Noyau.
let noyau;
let source;
const PAGE = `<!doctype html><html><body><button id="send">Notify</button><output id="sent"></output><output id="item">none</output>
<script>
let next = 0; const waiting = {};
const call = (message) => new Promise((resolve) => { const id = ++next; waiting[id] = resolve; parent.postMessage({ ...message, id }, "*"); });
const ask = async () => { const item = await call({ type: "noyau:item" }); if (item) document.getElementById("item").textContent = item; };
addEventListener("message", ({ source, data }) => {
  if (source !== parent) return;
  if (data.type === "noyau:item") ask();
  if (data.type === "noyau:result") waiting[data.id]?.(data.error ? "error: " + data.error : data.result);
});
document.getElementById("send").addEventListener("click", async () => { document.getElementById("sent").textContent = JSON.stringify(await call({ type: "noyau:request", path: "/send", method: "POST", body: {} })); });
ask();
</script></body></html>`;

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-notify-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "parcel", name: "Parcel", version: "1.0.0", description: "Sends a notification.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: ["notifications"], server: "server.js",
    contributes: { views: [{ id: "main", title: "Parcel", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({ routes: { \"POST /send\": async (_request, ctx) => ctx.noyau.notify({ title: \"Parcel 42 is late\", view: \"main\", item: \"42\", tag: \"late-42\" }) } });\n");
  await fs.writeFile(path.join(source, "ui", "index.html"), PAGE);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

test("a plugin notification opens its item, from the app and from its address, and only once", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: ["notifications"] });
  await noyau.api(context, "PATCH", "/api/plugins/parcel", { enabled: true });
  const page = await context.newPage();
  const view = `${noyau.url}/?view=${encodeURIComponent("plugin:parcel/main")}`;
  const frame = page.frameLocator("iframe.nyplug-frame");
  await page.goto(view);
  await frame.getByRole("button", { name: "Notify" }).click();
  await expect(frame.locator("#sent")).toHaveText('{"sent":true}');
  await frame.getByRole("button", { name: "Notify" }).click();
  await expect(frame.locator("#sent")).toHaveText('{"sent":false}');
  await expect(frame.locator("#item")).toHaveText("none");

  // The plugin page is already open: it is told, and asks.
  await page.locator(".nyc-bell:visible").first().click();
  await page.locator(".nyc-item-main", { hasText: "Parcel 42 is late" }).click();
  await expect(frame.locator("#item")).toHaveText("42");

  // From a push: the address alone, then a reload that must not open it again.
  await page.goto(`${view}&item=43`);
  await expect(frame.locator("#item")).toHaveText("43");
  expect(new URL(page.url()).searchParams.get("item")).toBeNull();
  await page.reload();
  await expect(frame.getByRole("button", { name: "Notify" })).toBeVisible();
  await expect(frame.locator("#item")).toHaveText("none");
  await context.close();
});
