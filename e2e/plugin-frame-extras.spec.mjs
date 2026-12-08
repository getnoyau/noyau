// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Frame page bridge, on a real isolated server: remote images of its own hosts only, and its device cache (IndexedDB).
test.describe.configure({ mode: "serial" });
let noyau;
let source;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const PAGE = `<!doctype html><html><body>
<img id="own" alt="propre" src="https://img.example/a.png"><img id="other" alt="autre" src="https://other.example/a.png">
<button id="set">Garder</button><button id="get">Lire</button><button id="big">Trop</button>
<output id="out"></output>
<script>
let next = 0; const waiting = {};
const call = (message) => new Promise((resolve, reject) => { const id = ++next; waiting[id] = { resolve, reject }; parent.postMessage({ ...message, id }, "*"); });
addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type !== "noyau:result" || !waiting[event.data.id]) return;
  const { resolve, reject } = waiting[event.data.id]; delete waiting[event.data.id];
  event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.result);
});
const on = (id, work) => document.getElementById(id).addEventListener("click", () => work().then((value) => { document.getElementById("out").textContent = JSON.stringify(value); }, (error) => { document.getElementById("out").textContent = "erreur : " + error.message; }));
on("set", () => call({ type: "noyau:cache", op: "set", key: "liste", value: { items: ["pain", "lait"] } }));
on("get", () => call({ type: "noyau:cache", op: "get", key: "liste" }));
on("big", () => call({ type: "noyau:cache", op: "set", key: "gros", value: "x".repeat(6 * 1024 * 1024) }));
</script></body></html>`;

const PERMISSIONS = ["network:img.example", "storage:device"];

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-extras-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "larder", name: "Réserve", version: "1.0.0", description: "Images distantes et cache de l'appareil.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: PERMISSIONS, server: "server.js",
    contributes: { views: [{ id: "main", title: "Réserve", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({});\n");
  await fs.writeFile(path.join(source, "ui", "index.html"), PAGE);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

const cacheNames = (page) => page.evaluate(async () => (await indexedDB.databases()).map((item) => item.name).filter((name) => name.startsWith("noyau-plugin-cache:")));

test("remote images of its own hosts only; a device cache kept across visits, dropped with the plugin", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const fetched = [];
  await context.route(/https:\/\/(img|other)\.example\//, (route) => { fetched.push(new URL(route.request().url()).hostname); return route.fulfill({ status: 200, contentType: "image/png", body: PNG }); });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: PERMISSIONS });
  await noyau.api(context, "PATCH", "/api/plugins/larder", { enabled: true });

  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:larder/main")}`);
  const frame = page.frameLocator("iframe.nyplug-frame");
  await expect.poll(() => frame.locator("#own").evaluate((image) => image.complete && image.naturalWidth)).toBe(1);
  expect(await frame.locator("#other").evaluate((image) => image.naturalWidth)).toBe(0);
  expect(fetched).not.toContain("other.example");

  await frame.getByRole("button", { name: "Garder" }).click();
  await expect(frame.locator("#out")).toHaveText(/"max":5242880/);
  await frame.getByRole("button", { name: "Trop" }).click();
  await expect(frame.locator("#out")).toHaveText("erreur : Cache plein : 5 Mo au plus par plugin.");
  expect(await cacheNames(page)).toEqual(["noyau-plugin-cache:larder"]);

  await page.reload();
  await frame.getByRole("button", { name: "Lire" }).click();
  await expect(frame.locator("#out")).toHaveText('{"value":{"items":["pain","lait"]},"found":true}');

  // Sign-out leaves no plugin cache on the device.
  await page.getByRole("button", { name: /^Compte de / }).first().click();
  await page.getByRole("button", { name: "Se déconnecter" }).first().click();
  await expect.poll(() => cacheNames(page)).toEqual([]);
  await noyau.login(context);
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:larder/main")}`);
  await frame.getByRole("button", { name: "Lire" }).click();
  await expect(frame.locator("#out")).toHaveText('{"value":null,"found":false}');
  await frame.getByRole("button", { name: "Garder" }).click();
  await expect.poll(() => cacheNames(page)).toEqual(["noyau-plugin-cache:larder"]);

  // Uninstalled: the next plugin list seen by the device drops its cache.
  await noyau.api(context, "DELETE", "/api/plugins/larder");
  await page.goto(`${noyau.url}/`);
  await expect.poll(() => cacheNames(page)).toEqual([]);
  await context.close();
});
