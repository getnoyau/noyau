// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, chromium, request as playwrightRequest } from "@playwright/test";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { listenWithout } from "./helpers/listen.mjs";

// The real unpacked extension against a real isolated Noyau (needs a built dist/: a heavy run, keep it off small machines).
const SHOTS = ".data/e2e-results/chrome-extension";
const PROMPT_CLI = `#!/bin/sh
# The rule that Claude Code draws above its dialog: without it, the question may have lost its top and gets no one-click answer.
printf '\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\342\\224\\200\\n'
printf 'Bash command\\n  rm -rf build\\nDo you want to proceed?\\n\\342\\235\\257 1. Yes\\n  2. No\\n\\nEsc to cancel \\302\\267 Tab to amend\\n'
read answer
# An answered question is drawn over: a cleared screen would keep it in the terminal's history.
printf '\\033[HANSWERED\\033[K\\n\\033[K\\n\\033[K\\n\\033[K\\n\\033[K\\n\\033[K\\n\\033[K\\n\\033[K\\n\\033[K\\n\\033[2;1H'
while read line; do echo "GOT $line"; done
`;
const CARD_START = "4111"; // of the card number in both pages
const FIXTURE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Q3 product report</title><style>
body { margin: 0; font: 16px/1.6 Georgia, serif; color: #1d2320; background: #f7f5f0; }
main { max-width: 640px; margin: 0 auto; padding: 56px 32px; }
h1 { font: 700 34px/1.2 system-ui, sans-serif; margin: 0 0 8px; } .meta { color: #6a716c; font: 14px system-ui, sans-serif; margin-bottom: 28px; }
h2 { font: 600 20px system-ui, sans-serif; margin-top: 32px; } form { margin-top: 640px; padding: 20px; border: 1px solid #ddd8cc; border-radius: 10px; font: 14px system-ui, sans-serif; display: grid; gap: 8px; }
input, textarea, select { font: inherit; padding: 6px 8px; border: 1px solid #cfc9bc; border-radius: 6px; }
</style></head><body><main>
<h1>Q3 product report</h1><p class="meta">Published by the product team · 6 min read</p>
<p>Revenue grew 12% this quarter, driven by the new onboarding flow and the self-hosted plan.</p>
<h2>What changed</h2><p>Activation rose from 41% to 53% after we cut the setup to three steps. Churn stayed flat at 2.1% a month.</p>
<h2>Next quarter</h2><p>Ship the browser extension, open the plugin catalogue and halve the time to the first agent.</p>
<div hidden>SECRET-HIDDEN-TEXT</div><p style="display:none">SECRET-NONE-TEXT</p>
<form><strong>Subscribe to the report</strong><label>Password <input type="password" value="hunter2-PASSWORD"></label>
<label>Name <input value="typed-VALUE"></label><textarea>draft-TEXTAREA</textarea>
<input autocomplete="cc-number" value="4111111111111111"><select><option>OPTION-VALUE</option></select>
<div contenteditable="true">EDITABLE-TEXT</div></form></main></body></html>`;

async function extensionCopy() {
  // Same sources; the test origin (self-signed HTTPS on 127.0.0.1) is pre-granted so no permission prompt blocks the run.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-"));
  await fs.cp("apps/chrome-extension", dir, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions.push("https://127.0.0.1/*");
  await fs.writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  return dir;
}

async function findFiles(dir, predicate) {
  const found = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await findFiles(full, predicate));
    else if (predicate(full)) found.push(full);
  }
  return found;
}

test("pair, answer a question in one click, start an agent with the page, disconnect", async () => {
  test.setTimeout(240_000);
  const noyau = await startIsolatedNoyau({ claudeScript: PROMPT_CLI });
  const fixture = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end(FIXTURE));
  await listenWithout(fixture, CARD_START);
  const fixtureUrl = `http://127.0.0.1:${fixture.address().port}/report?q=1#private`;
  const extension = await extensionCopy();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    ignoreHTTPSErrors: true,
    colorScheme: "dark",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--ignore-certificate-errors"],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    await noyau.login(context);
    const waitingId = await noyau.createSession(context, "Reviewer");
    const { code } = await noyau.api(context, "POST", "/api/extension/pairing-codes");

    const article = await context.newPage();
    await article.goto(fixtureUrl);
    const tabId = await worker.evaluate(async (prefix) => (await chrome.tabs.query({})).find((tab) => tab.url?.startsWith(prefix))?.id, fixtureUrl.split("?")[0]);
    expect(tabId).toBeTruthy();

    const panel = await context.newPage();
    await panel.setViewportSize({ width: 400, height: 800 });
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html?tab=${tabId}`);
    await expect(panel.getByRole("heading", { name: "Connect to your Noyau" })).toBeVisible();
    await panel.screenshot({ path: `${SHOTS}-connect.png` });
    await panel.getByLabel("Connection link or server address").fill(`${noyau.url}/#extension-pair=${code}`);
    await panel.getByRole("button", { name: "Connect", exact: true }).click();

    // Home: the waiting question is answerable in one click.
    const card = panel.getByTestId("waiting-card").filter({ hasText: "Reviewer" });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.getByRole("button", { name: "Yes" })).toBeVisible({ timeout: 20_000 });
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-home.png` });
    await card.getByRole("button", { name: "Yes" }).click();
    await expect.poll(async () => noyau.tmux("capture-pane", "-p", "-t", waitingId), { timeout: 15_000 }).toContain("ANSWERED");

    // A new agent with the page: the server stores the page, never a field value, hidden text or the URL's secrets.
    await panel.getByRole("button", { name: "New agent with this page" }).click();
    await expect(panel.getByTestId("page-chip")).toContainText("Q3 product report");
    await panel.getByLabel("Task").fill("Summarise this report in three bullets.");
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-new-agent.png` });
    await panel.getByRole("button", { name: "Start the agent" }).click();
    await expect(panel.getByRole("textbox", { name: "Message" })).toBeVisible({ timeout: 30_000 });
    const [saved] = await findFiles(noyau.directory, (file) => file.endsWith(".md") && file.includes(`${path.sep}profiles${path.sep}`));
    expect(saved).toBeTruthy();
    const content = await fs.readFile(saved, "utf8");
    expect(content).toContain("Revenue grew 12% this quarter");
    expect(content).toContain(`URL: http://127.0.0.1:${fixture.address().port}/report?q=1`);
    for (const secret of ["hunter2", "typed-VALUE", "draft-TEXTAREA", CARD_START, "OPTION-VALUE", "EDITABLE-TEXT", "SECRET-HIDDEN", "SECRET-NONE", "#private"]) expect(content).not.toContain(secret);

    // The new agent asks before it deletes: a message must not answer for the person. It is refused and stays written.
    const question = panel.locator(".prompt-slot");
    await expect(question.getByRole("button", { name: "Yes" })).toBeVisible({ timeout: 15_000 });
    await panel.getByRole("textbox", { name: "Message" }).fill("hello from chrome");
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(panel.locator("main")).toContainText("Message not sent");
    await expect(panel.getByRole("textbox", { name: "Message" })).toHaveValue("hello from chrome");

    // Answered: the message goes to its terminal.
    await question.getByRole("button", { name: "Yes" }).click();
    await expect(question.getByRole("button", { name: "Yes" })).toHaveCount(0, { timeout: 15_000 });
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(panel.getByRole("textbox", { name: "Message" })).toHaveValue("");
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-chat.png` });

    // Light theme of the same panel passes the audit too.
    await panel.emulateMedia({ colorScheme: "light" });
    await panel.getByRole("button", { name: "Back to agents" }).click();
    await expect(panel.locator(".agent").first()).toBeVisible({ timeout: 15_000 });
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-home-light.png` });
    await panel.emulateMedia({ colorScheme: "dark" });

    // Store screenshots (1280×800): the page on the left, the panel on the right.
    await article.setViewportSize({ width: 880, height: 800 });
    const articleShot = await article.screenshot();
    for (const name of ["home", "new-agent", "chat"]) {
      await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#0a0d0c" } })
        .composite([{ input: articleShot, left: 0, top: 0 }, { input: await fs.readFile(`${SHOTS}-${name}.png`), left: 880, top: 0 }])
        .png().toFile(`${SHOTS}-store-${name}.png`);
    }

    // Disconnect revokes the browser's own key on the server.
    await panel.getByRole("button", { name: "Connection", exact: true }).click();
    await panel.getByRole("menuitem", { name: "Disconnect this browser" }).click();
    await expect(panel.getByRole("heading", { name: "Connect to your Noyau" })).toBeVisible();
    expect((await noyau.api(context, "GET", "/api/extension/tokens")).tokens).toEqual([]);
  } finally {
    await context.close();
    fixture.close();
    await noyau.stop();
    await fs.rm(extension, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
  }
});

test("request access from the extension: the code shows on both sides, approval from Noyau connects the browser", async () => {
  test.setTimeout(180_000);
  const noyau = await startIsolatedNoyau({ claudeScript: PROMPT_CLI });
  const extension = await extensionCopy();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", ignoreHTTPSErrors: true, colorScheme: "dark",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--ignore-certificate-errors"],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    await noyau.login(context);
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 400, height: 800 });
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    // Only the server address: no code, no token typed.
    await panel.getByLabel("Connection link or server address").fill(noyau.url);
    await panel.getByTestId("request-access").click();
    const waiting = panel.getByTestId("access-waiting");
    await expect(waiting).toBeVisible();
    const code = (await panel.getByTestId("access-code").textContent()).trim();
    expect(code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    for (const scheme of ["dark", "light"]) {
      await panel.emulateMedia({ colorScheme: scheme });
      expect(await auditUi(panel, { scope: "main" })).toEqual([]);
      await panel.screenshot({ path: `${SHOTS}-request-${scheme}.png` });
    }
    await panel.emulateMedia({ colorScheme: "dark" });

    const { requests } = await noyau.api(context, "GET", "/api/extension/pair-requests");
    expect(requests.map((request) => request.code)).toEqual([code]);
    await noyau.api(context, "POST", `/api/extension/pair-requests/${requests[0].id}/approve`);
    await expect(waiting).toHaveCount(0, { timeout: 15_000 });
    await expect(panel.getByRole("button", { name: "Connection", exact: true })).toBeVisible({ timeout: 15_000 });
    expect((await noyau.api(context, "GET", "/api/extension/tokens")).tokens).toHaveLength(1);
  } finally {
    await context.close();
    await noyau.stop();
    await fs.rm(extension, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
  }
});

const SHOP = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Checkout</title><style>
body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: #1d2320; background: #f7f5f0; }
main { max-width: 560px; margin: 0 auto; padding: 48px 32px; display: grid; gap: 12px; }
h1 { margin: 0; font-size: 28px; } label { display: grid; gap: 4px; } input { font: inherit; padding: 8px 10px; border: 1px solid #cfc9bc; border-radius: 6px; }
button { font: inherit; padding: 8px 14px; border-radius: 6px; border: 0; background: #1d2320; color: #fff; justify-self: start; }
</style></head><body><main>
<h1>Your cart</h1><p>2 items · 48 EUR</p>
<label>Coupon <input id="coupon" name="coupon"></label>
<label>Card number <input id="card" autocomplete="cc-number" value="4111111111111111"></label>
<label>Password <input id="pw" type="password" value="hunter2-PASSWORD"></label>
<button id="apply" type="button" onclick="document.getElementById('result').textContent = 'Coupon ' + document.getElementById('coupon').value + ' applied'">Apply</button>
<p id="result"></p><a href="/step-2">Next step</a></main></body></html>`;

test("lend a tab: the agent reads and acts in it, never in secret fields, asks before another site, pauses on take-over, stops", async () => {
  test.setTimeout(240_000);
  const tokens = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-lend-"));
  // The fake agent leaves its own token where the test can drive the mission-browser routes as that agent.
  const agentCli = `#!/bin/sh\nprintf '%s' "$NOYAU_AGENT_TOKEN" > "${tokens}/$NOYAU_SESSION_ID"\necho READY\nwhile read line; do echo "GOT $line"; done\n`;
  const noyau = await startIsolatedNoyau({ claudeScript: agentCli });
  const shop = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end(request.url.startsWith("/step-2") ? "<!doctype html><title>Step 2</title><h1>Step 2: delivery</h1>" : SHOP));
  await listenWithout(shop, CARD_START);
  const shopUrl = `http://127.0.0.1:${shop.address().port}/cart`;
  const extension = await extensionCopy();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", ignoreHTTPSErrors: true, colorScheme: "dark",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--ignore-certificate-errors"],
  });
  let agent = null;
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    await noyau.login(context);
    const sessionId = await noyau.createSession(context, "Shopper");
    await expect.poll(() => fs.readFile(path.join(tokens, sessionId), "utf8").catch(() => ""), { timeout: 30_000 }).not.toBe("");
    agent = await playwrightRequest.newContext({ baseURL: noyau.url, ignoreHTTPSErrors: true, extraHTTPHeaders: { authorization: `Bearer ${await fs.readFile(path.join(tokens, sessionId), "utf8")}` } });
    const browser = (method, route, data) => agent.fetch(`/api/sessions/${sessionId}/browser${route}`, { method, data });
    const { code } = await noyau.api(context, "POST", "/api/extension/pairing-codes");

    const page = await context.newPage();
    await page.goto(shopUrl);
    const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id, shopUrl);
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 400, height: 800 });
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html?tab=${tabId}`);
    await panel.getByLabel("Connection link or server address").fill(`${noyau.url}/#extension-pair=${code}`);
    await panel.getByRole("button", { name: "Connect", exact: true }).click();

    // Before the user lends the tab, the agent has nothing to drive.
    expect((await (await browser("GET", "")).json()).lent).toBeUndefined();
    await panel.locator(".agent").filter({ hasText: "Shopper" }).click();
    await panel.getByTestId("lend-tab").click();
    const card = panel.getByTestId("lend-card");
    await expect(card).toContainText("Tab lent to this agent");
    await expect(card).toContainText("Agent in control");
    await expect.poll(async () => noyau.tmux("capture-pane", "-p", "-J", "-t", sessionId), { timeout: 15_000 }).toContain("Chrome tab lent to you");
    await expect(page.locator("[data-noyau-lend]")).toHaveCount(1);
    expect(await worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)).toBe("ON");

    // The agent's mission-browser commands now act in the lent tab.
    expect((await (await browser("POST", "/open", {})).json()).lent).toBe(true);
    const read = await (await browser("GET", "/read")).json();
    expect(read.text).toContain("2 items · 48 EUR");
    expect(read.text).not.toContain("A Noyau agent is using this tab");
    for (const secret of [CARD_START, "hunter2"]) expect(JSON.stringify(read)).not.toContain(secret);
    expect(read.controls.find((control) => control.selector === "#card")?.type).toBe("sensitive");
    expect((await browser("POST", "/action", { type: "type", selector: "#coupon", text: "SAVE10" })).status()).toBe(200);
    expect((await browser("POST", "/action", { type: "click", selector: "#apply" })).status()).toBe(200);
    await expect(page.locator("#result")).toHaveText("Coupon SAVE10 applied");
    for (const selector of ["#card", "#pw"]) expect((await browser("POST", "/action", { type: "type", selector, text: "x" })).status()).toBe(403);
    await expect(page.locator("#card")).toHaveValue("4111111111111111");
    expect((await browser("GET", "/screenshot")).status()).toBe(409);
    await expect(card).toContainText("Last action: Clicked");
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-lend.png` });
    await page.setViewportSize({ width: 880, height: 800 });
    await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#0a0d0c" } })
      .composite([{ input: await page.screenshot(), left: 0, top: 0 }, { input: await fs.readFile(`${SHOTS}-lend.png`), left: 880, top: 0 }])
      .png().toFile(`${SHOTS}-store-lend.png`);

    // Another site waits for the user's Allow in the panel.
    const elsewhere = await browser("POST", "/action", { type: "navigate", url: `http://127.0.0.2:${shop.address().port}/` });
    expect(elsewhere.status()).toBe(409);
    expect((await elsewhere.json()).error).toContain("not allowed in the lent tab yet");
    const approval = panel.getByTestId("lend-approval");
    await expect(approval).toContainText("The agent wants to use 127.0.0.2");
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-lend-approval.png` });
    await panel.emulateMedia({ colorScheme: "light" });
    await panel.waitForTimeout(400); // colours ease over .15 s: audit the settled theme
    expect(await auditUi(panel, { scope: "main" })).toEqual([]);
    await panel.screenshot({ path: `${SHOTS}-lend-light.png` });
    await panel.emulateMedia({ colorScheme: "dark" });
    await approval.getByRole("button", { name: "Not now" }).click();
    await expect(approval).toHaveCount(0);

    // A link the agent follows on an allowed site works; the indicator comes back on the new page.
    expect((await browser("POST", "/action", { type: "click", selector: 'a:has-text("Next step")' })).status()).toBe(200);
    await expect(page).toHaveURL(/\/step-2$/);
    await expect.poll(async () => (await (await browser("GET", "/read")).json()).text, { timeout: 10_000 }).toContain("Step 2: delivery");
    await expect(page.locator("[data-noyau-lend]")).toHaveCount(1, { timeout: 10_000 });

    // The user clicks in the page: the agent is paused until they hand it back.
    await page.locator("h1").click();
    await expect(card).toContainText("You have it");
    expect((await browser("POST", "/action", { type: "scroll", deltaY: 200 })).status()).toBe(409);
    await card.getByRole("button", { name: "Hand back to the agent" }).click();
    await expect(card).toContainText("Agent in control");
    await expect.poll(async () => (await browser("POST", "/action", { type: "scroll", deltaY: 200 })).status()).toBe(200);

    // Stop: the agent loses the tab, the indicator and the badge go.
    await card.getByRole("button", { name: "Stop lending" }).click();
    await expect(panel.getByText("You stopped lending the tab.")).toBeVisible();
    expect((await (await browser("GET", "")).json()).lent).toBeUndefined();
    expect((await browser("GET", "/read")).status()).toBe(404);
    await expect(page.locator("[data-noyau-lend]")).toHaveCount(0);
    expect(await worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)).toBe("");

    // Lent again, then the panel closes without a stop: the lending ends all the same.
    await panel.getByTestId("lend-tab").click();
    await expect(card).toContainText("Agent in control");
    await panel.close();
    await expect.poll(async () => (await (await browser("GET", "")).json()).lent, { timeout: 10_000 }).toBeUndefined();
    await expect(page.locator("[data-noyau-lend]")).toHaveCount(0);

  } finally {
    await agent?.dispose();
    await context.close();
    shop.close();
    await noyau.stop();
    for (const dir of [extension, profile, tokens]) await fs.rm(dir, { recursive: true, force: true });
  }
});

// A page that records every click it gets: the user's taps must arrive as trusted clicks at the right spot.
const CLICK_LOG = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Verify you are human</title><style>
body { margin: 0; font: 16px system-ui, sans-serif; background: #f7f5f0; }
#box { position: absolute; left: 120px; top: 160px; width: 300px; height: 90px; border: 2px solid #999; display: grid; place-items: center; background: #fff; }
</style></head><body><h1 style="margin:24px">Verify you are human</h1><div id="box">I'm not a robot</div><input id="code" aria-label="Code" style="position:absolute;left:120px;top:300px;width:300px;height:40px;font-size:18px">
<script>window.clicks = []; addEventListener("click", (event) => { window.clicks.push({ trusted: event.isTrusted, x: event.clientX, y: event.clientY, id: event.target.id }); document.getElementById("box").textContent = "Checked"; });</script>
</body></html>`;

test("continue in my Chrome: the page opens in a new tab, a tap on a 390 px phone lands there as a trusted click, hand back says so", async () => {
  test.setTimeout(240_000);
  const noyau = await startIsolatedNoyau({ claudeScript: PROMPT_CLI });
  const site = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end(CLICK_LOG));
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://127.0.0.1:${site.address().port}/challenge`;
  const extension = await extensionCopy();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", ignoreHTTPSErrors: true, colorScheme: "dark",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--ignore-certificate-errors"],
  });
  // Missed its target once on a busy machine (30/12/2026), cause unknown: a failure keeps what explains it.
  await context.tracing.start({ screenshots: true, snapshots: true });
  const seen = {};
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    await noyau.login(context);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await panel.getByLabel("Connection link or server address").fill(noyau.url);
    await panel.getByTestId("request-access").click();
    await expect(panel.getByTestId("access-waiting")).toBeVisible();
    const { requests } = await noyau.api(context, "GET", "/api/extension/pair-requests");
    await noyau.api(context, "POST", `/api/extension/pair-requests/${requests[0].id}/approve`);
    await expect(panel.getByRole("button", { name: "Connection", exact: true })).toBeVisible({ timeout: 15_000 });
    await panel.close();

    const sessionId = await noyau.createSession(context, "Publisher");
    await noyau.api(context, "POST", `/api/sessions/${sessionId}/browser/handover`, { url: siteUrl });
    await expect.poll(() => context.pages().some((page) => page.url() === siteUrl), { timeout: 90_000 }).toBe(true);
    const tab = context.pages().find((page) => page.url() === siteUrl);
    await tab.waitForLoadState();

    const phone = await context.newPage();
    await phone.setViewportSize({ width: 390, height: 844 });
    // The "Your turn in the browser" notification's link: the pane opens over the conversation, even on a phone.
    await phone.goto(`${noyau.url}/?session=${encodeURIComponent(sessionId)}&browser=1`);
    const image = phone.getByTestId("mission-browser-screen").locator("img");
    await expect(image).toBeVisible({ timeout: 30_000 });
    await expect(phone.getByTestId("mission-browser-lent")).toBeVisible();
    await phone.screenshot({ path: `${SHOTS}-handover-phone.png` });

    // The middle of the box, in the tab's own pixels, scaled onto the phone's image.
    const tabWidth = await tab.evaluate(() => innerWidth);
    // The pane slides in: measured on the way, the second tap would land beside the field.
    await expect.poll(() => image.evaluate((img) => document.getAnimations().filter((animation) => animation.playState === "running" && animation.effect.getComputedTiming().iterations !== Infinity && animation.effect.target?.contains(img)).length)).toBe(0);
    const box = await image.boundingBox();
    const scale = box.width / tabWidth;
    Object.assign(seen, { tabWidth, box, picture: await image.evaluate((img) => [img.naturalWidth, img.naturalHeight]) });
    await phone.mouse.click(box.x + 270 * scale, box.y + 205 * scale);
    await expect.poll(() => tab.evaluate(() => window.clicks), { timeout: 15_000 }).toHaveLength(1);
    const [click] = await tab.evaluate(() => window.clicks);
    Object.assign(seen, { click, boxAfter: await image.boundingBox(), pictureAfter: await image.evaluate((img) => [img.naturalWidth, img.naturalHeight]), tabAfter: await tab.evaluate(() => [innerWidth, innerHeight, scrollX, scrollY]) });
    expect(click.trusted).toBe(true);
    expect(click.id).toBe("box");
    expect(Math.abs(click.x - 270)).toBeLessThanOrEqual(8);
    expect(Math.abs(click.y - 205)).toBeLessThanOrEqual(8);

    // Paste from the phone: the keyboard field's paste lands in the tab's focused field in one piece.
    await phone.mouse.click(box.x + 270 * scale, box.y + 320 * scale);
    await expect.poll(() => tab.evaluate(() => document.activeElement?.id), { timeout: 15_000 }).toBe("code");
    await phone.getByTestId("mission-browser-keyboard").click();
    await phone.getByRole("textbox", { name: "Taper dans la page" }).evaluate((node) => {
      const data = new DataTransfer();
      data.setData("text/plain", "ABC-123");
      node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect.poll(() => tab.evaluate(() => document.getElementById("code").value), { timeout: 15_000 }).toBe("ABC-123");
    await phone.getByRole("button", { name: "Fermer le clavier" }).click();

    // Leaving Noyau (another agent, the phone asleep) only pauses the view: back, it resumes without a tap.
    // The notification link again: the app drops browser=1 from the address once the pane is open.
    const pane = `${noyau.url}/?session=${encodeURIComponent(sessionId)}&browser=1`;
    await phone.goto("about:blank");
    await new Promise((resolve) => setTimeout(resolve, 4000));
    expect((await noyau.api(context, "GET", `/api/sessions/${sessionId}/browser/handover`)).open).toBe(true);
    const attached = await worker.evaluate(async (url) => (await chrome.debugger.getTargets()).some((target) => target.url === url && target.attached), siteUrl);
    expect(attached, "the debugger stays on the tab while nobody watches, so the worker stays awake").toBe(true);
    await phone.goto(pane);
    await expect(image).toBeVisible({ timeout: 30_000 });
    await expect(phone.getByTestId("mission-browser-chrome-after")).toHaveCount(0);
    await expect(phone.getByTestId("mission-browser-takeover")).toBeEnabled();

    await phone.getByTestId("mission-browser-takeover").click();
    await expect(phone.getByTestId("mission-browser-chrome-after")).toBeVisible({ timeout: 15_000 });
    expect(await auditUi(phone, { scope: ".mission-browser" })).toEqual([]);
    await phone.screenshot({ path: `${SHOTS}-handover-after.png` });
    expect(tab.isClosed(), "the page stays open in the user's Chrome").toBe(false);
  } catch (error) {
    const trace = test.info().outputPath("trace.zip");
    await context.tracing.stop({ path: trace }).catch(() => {});
    await test.info().attach("trace", { path: trace }).catch(() => {});
    await test.info().attach("measures", { body: JSON.stringify(seen, null, 2), contentType: "application/json" });
    error.message += `\nMeasured: ${JSON.stringify(seen)}`;
    throw error;
  } finally {
    await context.close();
    site.close();
    await noyau.stop();
    await fs.rm(extension, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
  }
});


// Stops the extension's service worker like Chrome does when it goes idle (Playwright's own attachment keeps it alive).
async function stopWorkers(context) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const { targetInfos } = await cdp.send("Target.getTargets");
  const workers = targetInfos.filter((target) => target.type === "service_worker" && target.url.startsWith("chrome-extension://"));
  await cdp.send("ServiceWorker.enable").catch(() => {});
  await cdp.send("ServiceWorker.stopAllWorkers").catch((error) => console.log("stopAllWorkers", error.message));
  for (const target of workers) await cdp.send("Target.closeTarget", { targetId: target.targetId }).catch((error) => console.log("closeTarget", error.message));
  await cdp.detach();
  await page.close();
  return workers.length;
}

test("panel closed, worker stopped by Chrome: the hand-over still opens, and a stop mid-hand-over resumes on the phone", async () => {
  test.setTimeout(300_000);
  const noyau = await startIsolatedNoyau({ claudeScript: PROMPT_CLI });
  const site = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end(CLICK_LOG));
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://127.0.0.1:${site.address().port}/challenge`;
  const extension = await extensionCopy();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", ignoreHTTPSErrors: true, colorScheme: "dark",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--ignore-certificate-errors"],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    await noyau.login(context);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await panel.getByLabel("Connection link or server address").fill(noyau.url);
    await panel.getByTestId("request-access").click();
    await expect(panel.getByTestId("access-waiting")).toBeVisible();
    const { requests } = await noyau.api(context, "GET", "/api/extension/pair-requests");
    await noyau.api(context, "POST", `/api/extension/pair-requests/${requests[0].id}/approve`);
    await expect(panel.getByRole("button", { name: "Connection", exact: true })).toBeVisible({ timeout: 15_000 });
    expect((await worker.evaluate(() => chrome.alarms.getAll()))[0]?.periodInMinutes).toBe(0.5);
    // From here on the panel stays closed: only the background listens.
    await panel.close();

    // Chrome stops the idle worker while its inbox poll is open; the hand-over must not be lost in that poll.
    expect(await stopWorkers(context)).toBe(1);
    const sessionId = await noyau.createSession(context, "Publisher");
    await noyau.api(context, "POST", `/api/sessions/${sessionId}/browser/handover`, { url: siteUrl });
    await expect.poll(() => context.pages().some((page) => page.url() === siteUrl), { timeout: 60_000, message: "the alarm wakes the worker, which takes the hand-over again" }).toBe(true);
    const tab = context.pages().find((page) => page.url() === siteUrl);
    await tab.waitForLoadState();
    expect(context.pages().filter((page) => page.url() === siteUrl), "opened once").toHaveLength(1);

    const phone = await context.newPage();
    await phone.setViewportSize({ width: 390, height: 844 });
    const pane = `${noyau.url}/?session=${encodeURIComponent(sessionId)}&browser=1`;
    await phone.goto(pane);
    const image = phone.getByTestId("mission-browser-screen").locator("img");
    await expect(image).toBeVisible({ timeout: 30_000 });

    // Another conversation on the phone, and Chrome stops the worker meanwhile: back, the view resumes by itself.
    await phone.goto("about:blank");
    expect(await stopWorkers(context)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await phone.goto(pane);
    await expect(image).toBeVisible({ timeout: 60_000 });
    await expect(phone.getByTestId("mission-browser-chrome-after")).toHaveCount(0);
    await expect(phone.getByTestId("mission-browser-takeover")).toBeEnabled();
    // Streaming again from the restarted worker: a tap still reaches the tab as a real click.
    await tab.evaluate(() => { window.clicks = []; });
    const box = await image.boundingBox();
    const scale = box.width / await tab.evaluate(() => innerWidth);
    await expect(async () => {
      await phone.mouse.click(box.x + 270 * scale, box.y + 205 * scale);
      expect((await tab.evaluate(() => window.clicks)).some((click) => click.trusted && click.id === "box")).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [3000] });
    await phone.screenshot({ path: `${SHOTS}-handover-resumed.png` });
    expect((await noyau.api(context, "GET", `/api/sessions/${sessionId}/browser/handover`)).open).toBe(true);
  } finally {
    await context.close();
    site.close();
    await noyau.stop();
    await fs.rm(extension, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
  }
});

// Between the extension and Noyau: drop() leaves the open connections hanging, neither answered nor closed, as after a
// server restart or a network change the browser never noticed. New connections go through.
async function hangingProxy(target) {
  const { hostname, port } = new URL(target);
  const pairs = new Set();
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(port), hostname);
    const pair = { client, upstream };
    pairs.add(pair);
    client.pipe(upstream).pipe(client);
    const forget = () => pairs.delete(pair);
    client.on("error", forget).on("close", forget);
    upstream.on("error", () => client.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `https://127.0.0.1:${server.address().port}`,
    drop() {
      for (const { client, upstream } of pairs) { client.unpipe(); upstream.unpipe(); upstream.destroy(); client.pause(); }
      pairs.clear();
    },
    close() { server.close(); },
  };
}

test("a poll left hanging on a dead connection does not stop the background: the hand-over still opens", async () => {
  test.setTimeout(420_000);
  const noyau = await startIsolatedNoyau({ claudeScript: PROMPT_CLI });
  const proxy = await hangingProxy(noyau.url);
  const site = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end(CLICK_LOG));
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://127.0.0.1:${site.address().port}/challenge`;
  const extension = await extensionCopy();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ext-profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", ignoreHTTPSErrors: true, colorScheme: "dark",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--ignore-certificate-errors"],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    await noyau.login(context);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await panel.getByLabel("Connection link or server address").fill(proxy.url);
    await panel.getByTestId("request-access").click();
    await expect(panel.getByTestId("access-waiting")).toBeVisible();
    const { requests } = await noyau.api(context, "GET", "/api/extension/pair-requests");
    await noyau.api(context, "POST", `/api/extension/pair-requests/${requests[0].id}/approve`);
    await expect(panel.getByRole("button", { name: "Connection", exact: true })).toBeVisible({ timeout: 15_000 });
    await panel.close();
    // The inbox poll is open through the proxy; then its connection dies without the browser being told.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    proxy.drop();
    const sessionId = await noyau.createSession(context, "Publisher");
    await noyau.api(context, "POST", `/api/sessions/${sessionId}/browser/handover`, { url: siteUrl });
    await expect.poll(() => context.pages().some((page) => page.url() === siteUrl), { timeout: 300_000, intervals: [2000], message: "each stuck call times out, and the background polls again on a new connection" }).toBe(true);
    expect(context.pages().filter((page) => page.url() === siteUrl), "opened once").toHaveLength(1);
  } finally {
    await context.close();
    site.close();
    proxy.close();
    await noyau.stop();
    await fs.rm(extension, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
  }
});
