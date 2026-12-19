// SPDX-License-Identifier: AGPL-3.0-only
// Live HTML of an agent reply and .html files, on a real server: the app's CSP only exists there, and it is what used to block the scripts.
import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

test.describe.configure({ timeout: 120_000 });
const shots = process.env.HTML_VIEWER_CAPTURE;

const DEMO = `<style>
  .card { display: grid; gap: 16px; padding: 24px; }
  input { width: 100%; accent-color: var(--ny-accent); }
  output { font-size: 32px; font-weight: 600; }
</style>
<div class="card">
  <label for="rate">Monthly savings</label>
  <input id="rate" type="range" min="0" max="100" value="20">
  <output id="value">20 €</output>
  <svg viewBox="0 0 400 60" aria-hidden="true"><rect id="bar" width="80" height="60" rx="8" fill="var(--ny-accent)"/></svg>
</div>
<script>
  const rate = document.getElementById("rate");
  rate.addEventListener("input", () => {
    document.getElementById("value").textContent = rate.value + " €";
    document.getElementById("bar").setAttribute("width", rate.value * 4);
  });
</script>`;
const PAGE = `<!doctype html><html><head><title>Report</title></head><body><button id="more" onclick="count.textContent = Number(count.textContent) + 1">More</button><p id="count">0</p></body></html>`;

let noyau;
let sessionId;
let projectId;

test.beforeAll(async ({ browser }) => {
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  projectId = (await noyau.api(context, "POST", "/api/projects", { name: "Atlas" })).project.id;
  sessionId = await noyau.createSession(context, "Html agent", projectId);
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

async function openConversation(browser, { width = 1280, theme = "noyau", html = DEMO } = {}) {
  const phone = width < 760;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true, serviceWorkers: "block", viewport: { width, height: phone ? 844 : 860 }, isMobile: phone, hasTouch: phone });
  await noyau.login(context);
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme }); // the profile theme wins over local storage
  await seedStorage(context, { lang: "en", theme });
  const page = await context.newPage();
  const messages = [
    { direction: "in", kind: "founder", text: "Show me the savings", at: Date.now() - 60_000 },
    { direction: "out", kind: "reply", text: `Move the slider:\n\n\`\`\`html-preview\n${html}\n\`\`\``, at: Date.now() - 30_000 },
  ];
  await page.route(/\/api\/sessions\/[^/]+\/conversation(\?|$)/, (route) => route.fulfill({ json: { available: true, messages, total: messages.length } }));
  await page.goto(`${noyau.url}/?session=${sessionId}`);
  const block = page.locator(".ny-html-render");
  await expect(block).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  return { context, page, block };
}

const frameOf = (scope) => scope.frameLocator("iframe");
const capture = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/html-viewer-${name}.png` }); };
const settled = (page) => page.waitForFunction(() => document.querySelector(".ny-modal")?.getAnimations().every((animation) => animation.playState !== "running"));

async function moveSlider(frame, value) {
  await frame.locator("#rate").fill(String(value));
  await expect(frame.locator("#value")).toHaveText(`${value} €`);
}

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`html-preview block runs inline and in the viewer, ${width} px, ${theme}`, async ({ browser }) => {
    const { context, page, block } = await openConversation(browser, { width, theme });
    await moveSlider(frameOf(block), 65);
    // Height follows the content: no inner scrollbar, no blank space.
    await expect.poll(() => block.locator("iframe").evaluate((node) => node.clientHeight)).toBeGreaterThan(150);
    expect(await auditUi(page, { scope: ".ny-html-render" })).toEqual([]);
    await capture(page, `block-${width}-${theme}`);

    await block.getByRole("button", { name: "Open" }).click();
    const viewer = page.locator(".nyhv-viewer");
    await moveSlider(frameOf(viewer), 80);
    await settled(page);
    const box = await viewer.boundingBox();
    if (width < 760) expect(box).toMatchObject({ x: 0, y: 0, width: 390 });
    else expect(Math.round(box.x + box.width)).toBe(1280);
    expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
    await capture(page, `open-${width}-${theme}`);

    await viewer.getByRole("button", { name: "Reload" }).click();
    await expect(frameOf(viewer).locator("#value")).toHaveText("20 €");
    await viewer.getByRole("radio", { name: "Code" }).click();
    await expect(viewer.locator(".project-file-preview-code")).toContainText('type="range"');
    await settled(page);
    expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
    await capture(page, `code-${width}-${theme}`);
    await context.close();
  });
}

test("viewer: copy, download, save to the project, then the saved file opens live", async ({ browser }) => {
  const { context, page, block } = await openConversation(browser);
  await allowClipboard(context);
  await block.getByRole("button", { name: "Open" }).click();
  const viewer = page.locator(".nyhv-viewer");
  await viewer.getByRole("button", { name: "Copy code" }).click();
  await expect(viewer.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DEMO);

  const [download] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe("interactive-preview.html");
  expect(await fs.readFile(await download.path(), "utf8")).toMatch(/^<!doctype html>.*<meta charset="utf-8">.*id="rate"/s);

  await viewer.getByRole("button", { name: "Save to project files" }).click();
  await expect(viewer.getByRole("status")).toContainText("interactive-preview.html");
  expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
  await capture(page, "saved-1280-noyau");
  // Escape pressed inside the frame still closes the window.
  await frameOf(viewer).locator("#rate").press("Escape");
  await expect(viewer).toHaveCount(0);

  const { files } = await noyau.api(context, "GET", `/api/projects/${projectId}/files`);
  expect(files.map((file) => file.name)).toContain("interactive-preview.html");
  await context.close();
});

test(".html project file opens live in the same viewer", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 860 } });
  await noyau.login(context);
  await seedStorage(context, { lang: "en", theme: "noyau" });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/version.json`);
  await page.evaluate(async ({ id, html }) => {
    const body = new FormData();
    body.append("file", new File([html], "report.html", { type: "text/html" }));
    await fetch(`/api/projects/${id}/files`, { method: "POST", body });
  }, { id: projectId, html: PAGE });
  await page.goto(`${noyau.url}/?view=projects&project=${projectId}`);
  if (!await page.locator(".pw-tabs").isVisible().catch(() => false)) await page.locator(".content").getByText("Atlas").first().click();
  await page.locator(".pw-tabs button").filter({ hasText: "Files" }).first().click();
  await page.locator(".project-file-item").filter({ hasText: "report.html" }).locator(".project-file-name").click();
  const viewer = page.locator(".nyhv-viewer");
  const frame = frameOf(viewer);
  await frame.locator("#more").click();
  await expect(frame.locator("#count")).toHaveText("1");
  // Already a project file: nothing to save again.
  await expect(viewer.getByRole("button", { name: "Save to project files" })).toHaveCount(0);
  await settled(page);
  expect(await auditUi(page, { scope: ".nyhv-viewer" })).toEqual([]);
  await capture(page, "file-1280-noyau");
  await context.close();
});

test("sandbox: no cookie, storage, parent page or API; a CDN script loads", async ({ browser }) => {
  const probe = `<script src="https://cdn.example.test/lib.js"></script><pre id="out"></pre><script>
    const attempt = async (run) => { try { return String(await run()); } catch { return "refused"; } };
    (async () => {
      out.textContent = JSON.stringify({
        cdn: window.cdnLibrary,
        origin: self.origin,
        cookie: await attempt(() => document.cookie),
        storage: await attempt(() => localStorage.length),
        parent: await attempt(() => parent.document.title),
        api: await attempt(() => fetch("/api/sessions", { credentials: "include", mode: "no-cors" })),
      });
    })();
  </script>`;
  const { context, page, block } = await openConversation(browser, { html: "<p>waiting</p>" });
  await context.route("https://cdn.example.test/lib.js", (route) => route.fulfill({ contentType: "text/javascript", body: "window.cdnLibrary = 'loaded';" }));
  const asked = [];
  page.on("request", (request) => { if (request.frame() !== page.mainFrame() && request.url().includes("/api/")) asked.push(request.url()); });
  await page.unroute(/\/api\/sessions\/[^/]+\/conversation(\?|$)/);
  await page.route(/\/api\/sessions\/[^/]+\/conversation(\?|$)/, (route) => route.fulfill({ json: { available: true, total: 1, messages: [{ direction: "out", kind: "reply", text: `\`\`\`html-preview\n${probe}\n\`\`\``, at: Date.now() }] } }));
  await page.reload();
  await expect(frameOf(block).locator("#out")).toContainText("{");
  expect(JSON.parse(await frameOf(block).locator("#out").textContent())).toEqual({ cdn: "loaded", origin: "null", cookie: "refused", storage: "refused", parent: "refused", api: "refused" });
  expect(asked).toEqual([]);
  expect(await block.locator("iframe").getAttribute("sandbox")).toBe("allow-scripts");
  await context.close();
});
