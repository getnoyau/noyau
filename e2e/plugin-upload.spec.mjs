// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// A photo or a video picked in a plugin page reaches the plugin's server, on a real isolated Noyau.
let noyau;
let source;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PAGE = `<!doctype html><html><body><label>Photo <input type="file" id="file"></label><output id="out"></output><output id="progress"></output>
<script>
let next = 0; const waiting = {};
const call = (message) => new Promise((resolve, reject) => { const id = ++next; waiting[id] = { resolve, reject }; parent.postMessage({ ...message, id }, "*"); });
const show = (id, value) => { document.getElementById(id).textContent = value; };
addEventListener("message", ({ source, data }) => {
  if (source !== parent || !waiting[data?.id]) return;
  if (data.type === "noyau:progress") return show("progress", String(data.progress));
  if (data.type !== "noyau:result") return;
  data.error ? waiting[data.id].reject(new Error(data.error)) : waiting[data.id].resolve(data.result);
});
document.getElementById("file").addEventListener("change", async (event) => {
  show("out", "");
  try {
    const file = await call({ type: "noyau:upload", file: event.target.files[0] });
    const seen = await call({ type: "noyau:request", path: "/seen/" + file.id });
    show("out", [seen.file.name, seen.file.type, seen.file.size].join(" "));
  } catch (error) { show("out", "error: " + error.message); }
});
</script></body></html>`;

test.beforeAll(async () => {
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-upload-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "album", name: "Album", version: "1.0.0", description: "Receives photos.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: ["files:device"], server: "server.js",
    contributes: { views: [{ id: "main", title: "Album", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({ routes: { \"GET /seen/:id\": async ({ params }, ctx) => ({ file: await ctx.files.get(params.id) }) } });\n");
  await fs.writeFile(path.join(source, "ui", "index.html"), PAGE);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

test("a file picked in a plugin page reaches its server, typed from its bytes and within the limits", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-US" });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: ["files:device"] });
  await noyau.api(context, "PATCH", "/api/plugins/album", { enabled: true });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:album/main")}`);
  const frame = page.frameLocator("iframe.nyplug-frame");
  const pick = (file) => frame.getByLabel("Photo").setInputFiles(file);

  // A wrong name and a wrong type change nothing: the bytes decide.
  await pick({ name: "holiday.txt", mimeType: "text/plain", buffer: PNG });
  await expect(frame.locator("#out")).toHaveText(`holiday.png image/png ${PNG.length}`);
  await expect(frame.locator("#progress")).toHaveText("1");
  const video = Buffer.concat([Buffer.from("\x00\x00\x00\x18ftypisom", "latin1"), Buffer.alloc(30_000_000)]);
  await pick({ name: "clip.mp4", mimeType: "video/mp4", buffer: video });
  await expect(frame.locator("#out")).toHaveText(`clip.mp4 video/mp4 ${video.length}`, { timeout: 20_000 });

  await pick({ name: "page.png", mimeType: "image/png", buffer: Buffer.from("<!doctype html><script>alert(1)</script>".padEnd(200)) });
  await expect(frame.locator("#out")).toHaveText(/^error: .*JPEG, PNG, WebP/);
  await pick({ name: "big.png", mimeType: "image/png", buffer: Buffer.concat([PNG, Buffer.alloc(20_000_000)]) });
  await expect(frame.locator("#out")).toHaveText(/^error: .*20/);
  await context.close();
});
