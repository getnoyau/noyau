// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, chromium } from "@playwright/test";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// The real unpacked extension against a real isolated Noyau (needs a built dist/: a heavy run, keep it off small machines).
const SHOTS = ".data/e2e-results/chrome-extension";
const PROMPT_CLI = `#!/bin/sh
printf 'Bash command\\n  rm -rf build\\nDo you want to proceed?\\n\\342\\235\\257 1. Yes\\n  2. No\\n\\nEsc to cancel \\302\\267 Tab to amend\\n'
read answer
echo "ANSWERED"
while read line; do echo "GOT $line"; done
`;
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
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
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
    for (const secret of ["hunter2", "typed-VALUE", "draft-TEXTAREA", "4111", "OPTION-VALUE", "EDITABLE-TEXT", "SECRET-HIDDEN", "SECRET-NONE", "#private"]) expect(content).not.toContain(secret);

    // Chat with an agent: the message goes to its terminal.
    await panel.getByRole("textbox", { name: "Message" }).fill("hello from chrome");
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
