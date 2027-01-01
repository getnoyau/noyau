// SPDX-License-Identifier: AGPL-3.0-only
// Live HTML of an agent reply and .html files, on a real server: the app's CSP only exists there, and it is what used to block the scripts.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.describe.configure({ timeout: 120_000 });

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
