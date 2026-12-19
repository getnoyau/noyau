// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { allowClipboard } from "./helpers/clipboard.mjs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Frame page of a third-party plugin on a real isolated server: package images, links, shared text, text files, reminders.
test.describe.configure({ mode: "serial" });
let noyau;
let source;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const PAGE = `<!doctype html><html><body>
<img id="pic" alt="tomate" width="16" height="16">
<button id="img">Image</button><button id="escape">Sortie</button><button id="share">Partager</button>
<button id="open">Boutique</button><button id="evil">Ailleurs</button><button id="download">Exporter</button><button id="remind">Rappels</button><button id="busy">Trop vite</button><button id="empty">Sans corps</button>
<output id="out"></output><output id="early"></output>
<script>
let next = 0; const waiting = {};
const call = (message) => new Promise((resolve, reject) => { const id = ++next; waiting[id] = { resolve, reject }; parent.postMessage({ ...message, id }, "*"); });
addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type !== "noyau:result" || !waiting[event.data.id]) return;
  const { resolve, reject } = waiting[event.data.id]; delete waiting[event.data.id];
  event.data.error ? reject(Object.assign(new Error(event.data.error), { status: event.data.status, retryAfter: event.data.retryAfter })) : resolve(event.data.result);
});
const show = (id, value) => { document.getElementById(id).textContent = typeof value === "string" ? value : JSON.stringify(value); };
const on = (id, work) => document.getElementById(id).addEventListener("click", () => work().then((value) => show("out", value), (error) => show("out", "erreur : " + error.message)));
call({ type: "noyau:shareText", text: "sans geste" }).then(() => show("early", "partagé"), (error) => show("early", error.message));
on("img", async () => { const blob = await call({ type: "noyau:asset", path: "assets/img/tomate.png" }); document.getElementById("pic").src = URL.createObjectURL(blob); return blob.type + " " + blob.size; });
on("escape", () => call({ type: "noyau:asset", path: "assets/../server.js" }));
on("share", () => call({ type: "noyau:shareText", title: "Liste", text: "- pain\\n- lait" }));
on("open", () => call({ type: "noyau:open", url: "https://shop.example/p?id=1" }));
on("evil", () => call({ type: "noyau:open", url: "https://evil.example/" }));
on("download", async () => call({ type: "noyau:download", content: "BEGIN:VCALENDAR\\nEND:VCALENDAR\\n", filename: "menus.ics", mimeType: "text/calendar" }));
on("busy", () => call({ type: "noyau:request", path: "/busy" }).catch((error) => error.status + " " + error.retryAfter + " " + error.message));
on("empty", () => call({ type: "noyau:request", path: "/echo", method: "POST" }));
on("remind", () => call({ type: "noyau:reminders", reminders: [{ id: "soir", title: "On cuisine quoi ?", at: new Date(Date.now() + 86400000).toISOString() }] }));
</script></body></html>`;

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-bridge-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.mkdir(path.join(source, "assets", "img"), { recursive: true });
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "pantry", name: "Garde-manger", version: "1.0.0", description: "Pont des pages en iframe.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: ["network:shop.example", "notifications"], server: "server.js",
    contributes: { views: [{ id: "main", title: "Garde-manger", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({ routes: { \"GET /busy\": () => ({ status: 429, body: { error: \"Trop tôt.\", retryAfter: 42 } }), \"POST /echo\": ({ body }) => ({ status: 200, body: { received: body ?? null } }) } });\n");
  await fs.writeFile(path.join(source, "ui", "index.html"), PAGE);
  await fs.writeFile(path.join(source, "assets", "img", "tomate.png"), PNG);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

test("an iframe page shows its images, opens its links, shares, exports and schedules its reminders", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true });
  await allowClipboard(context, { origin: noyau.url });
  // No system share sheet in the test browser: the bridge falls back to the clipboard.
  await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true }); });
  await context.route("https://shop.example/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Boutique</title>" }));
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: ["network:shop.example", "notifications"] });
  await noyau.api(context, "PATCH", "/api/plugins/pantry", { enabled: true });

  const page = await context.newPage();
  // Playwright's own frame queries count as a gesture: until the first real click, the page reports none.
  await page.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(Navigator.prototype, "userActivation").get;
    Object.defineProperty(Navigator.prototype, "userActivation", { configurable: true, get() { const state = real.call(this); return window.__gestures ? state : { isActive: false, hasBeenActive: false }; } });
  });
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:pantry/main")}`);
  const frame = page.frameLocator("iframe.nyplug-frame");
  await expect(frame.locator("#early")).toHaveText(/geste de l'utilisateur/);
  await page.evaluate(() => { window.__gestures = true; });

  await frame.getByRole("button", { name: "Image" }).click();
  await expect(frame.locator("#out")).toHaveText(`image/png ${PNG.length}`);
  await expect.poll(() => frame.locator("#pic").evaluate((image) => image.naturalWidth)).toBe(1);
  // Kept on the device for offline use, under the installed version.
  expect(await page.evaluate(async () => (await (await caches.open("plugin-assets")).keys()).map((request) => new URL(request.url).pathname))).toEqual(["/plugin-asset/local/pantry/1.0.0/assets/img/tomate.png"]);
  await frame.getByRole("button", { name: "Sortie" }).click();
  await expect(frame.locator("#out")).toHaveText("erreur : Image invalide.");

  await frame.getByRole("button", { name: "Partager" }).click();
  await expect(frame.locator("#out")).toHaveText('{"copied":true}');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("- pain\n- lait");

  const popup = context.waitForEvent("page");
  await frame.getByRole("button", { name: "Boutique" }).click();
  const shop = await popup;
  await shop.waitForLoadState();
  expect(shop.url()).toBe("https://shop.example/p?id=1");
  expect(await shop.evaluate(() => window.opener)).toBeNull();
  await expect(frame.locator("#out")).toHaveText('{"opened":true}');
  await frame.getByRole("button", { name: "Ailleurs" }).click();
  await expect(frame.locator("#out")).toHaveText(/evil\.example n'est pas dans les permissions/);

  const download = page.waitForEvent("download");
  await frame.getByRole("button", { name: "Exporter" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("menus.ics");
  expect(await fs.readFile(await file.path(), "utf8")).toBe("BEGIN:VCALENDAR\nEND:VCALENDAR\n");

  // A rate-limited route: the page gets the HTTP status and the wait it asked for.
  await frame.getByRole("button", { name: "Trop vite" }).click();
  await expect(frame.locator("#out")).toHaveText("429 42 Trop tôt.");

  // An action without data reaches its route.
  await frame.getByRole("button", { name: "Sans corps" }).click();
  await expect(frame.locator("#out")).toHaveText(/^\{"received":(null|\{\})\}$/);

  // Local reminders live in the app only.
  await frame.getByRole("button", { name: "Rappels" }).click();
  await expect(frame.locator("#out")).toHaveText('{"native":false}');
  await context.close();
});
