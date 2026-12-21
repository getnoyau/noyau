// SPDX-License-Identifier: AGPL-3.0-only
// Computer control on a real isolated server with no graphical session (a headless server): the option is not offered
// and an agent is told why in one line. Then the cards in the real app shell (sidebar, open conversation).
import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { agentToken } from "../apps/server/agent-tokens.js";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

const run = promisify(execFile);
const VIEWPORTS = [{ name: "1280", width: 1280, height: 800 }, { name: "390", width: 390, height: 844 }];
const signingKey = async () => (await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => TOKEN)).trim();
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { DISPLAY: null, WAYLAND_DISPLAY: null, XDG_SESSION_TYPE: null } });
});
test.afterAll(async () => { await noyau?.stop(); });

test("headless server: the option is not offered, the API refuses it and the CLI says why in one line", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: VIEWPORTS[0] });
  try {
    await noyau.login(context);
    const sessionId = await noyau.createSession(context, "Atlas checkout");
    const overview = await noyau.api(context, "GET", "/api/screen-control");
    expect(overview.computer).toMatchObject({ available: false, reason: "no-display", enabled: false });
    await expect(noyau.api(context, "PUT", "/api/screen-control/enabled", { enabled: true })).rejects.toThrow(/409/);

    const page = await context.newPage();
    await page.goto(`${noyau.url}/?view=settings&section=agents`);
    await expect(page.locator("#reglages-agents")).toBeVisible();
    await expect(page.getByTestId("computer-control-setting")).toHaveCount(0);

    const env = { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: "0", NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: sessionId, NOYAU_AGENT_TOKEN: agentToken(await signingKey(), sessionId) };
    const failure = await run("node", [path.resolve("scripts/noyau-screen.mjs"), "windows"], { env }).catch((error) => error);
    expect(failure.code).toBe(1);
    expect(failure.stderr.trim()).toBe("This computer has no screen session Noyau can control.");
  } finally { await context.close(); }
});

// The cards where they really appear: over the open conversation, with the sidebar.
const CARDS = {
  enable: (sessionId) => ({ active: null, computer: { available: true, enabled: false, requests: [{ id: "enable-1", sessionId, name: "Atlas checkout" }] } }),
  confirm: (sessionId) => ({ active: { sessionId, name: "Atlas checkout", controller: "agent", ask: null, confirm: { id: "confirm-1", kind: "pay", summary: "Pay 24.90 EUR for the Shopify plan" } }, computer: { available: true, enabled: true, requests: [] } }),
};
for (const viewport of VIEWPORTS) {
  for (const name of Object.keys(CARDS)) {
    test(`the ${name} card in the real app at ${viewport.name}`, async ({ browser }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport });
      try {
        await noyau.login(context);
        const sessionId = await noyau.createSession(context, "Atlas checkout");
        const page = await context.newPage();
        await page.route("**/api/screen-control", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CARDS[name](sessionId)) }));
        await page.goto(`${noyau.url}/?session=${encodeURIComponent(sessionId)}`);
        const card = page.getByTestId(name === "enable" ? "computer-control-request" : "screen-control-confirm");
        await expect(card).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(800);
        expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
        await page.screenshot({ path: shotPath(`computer-control-app-${name}-${viewport.name}.png`) });
      } finally { await context.close(); }
    });
  }
}
