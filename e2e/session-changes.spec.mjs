// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.describe.configure({ mode: "serial" });

test("session change socket signals changes without exposing project data", async ({ browser }) => {
  test.setTimeout(90_000);
  const server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 30\n", ports: [5311, 5312] });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await server.login(context);
    const page = await context.newPage();
    await page.goto(`${server.url}/version.json`);
    await page.evaluate(() => {
      window.sessionChangeEvents = [];
      window.sessionChanges = new WebSocket(`${location.origin.replace(/^https/, "wss")}/ws/session-changes`);
      window.sessionChanges.onmessage = (event) => window.sessionChangeEvents.push(JSON.parse(event.data));
    });
    await expect.poll(() => page.evaluate(() => window.sessionChangeEvents), { timeout: 30_000 }).toEqual([{ type: "ready" }]);
    await server.api(context, "POST", "/api/projects", { name: "Private test project" });
    await expect.poll(() => page.evaluate(() => window.sessionChangeEvents), { timeout: 30_000 }).toContainEqual({ type: "changed" });
    expect(JSON.stringify(await page.evaluate(() => window.sessionChangeEvents))).not.toContain("Private test project");
    await page.evaluate(() => window.sessionChanges.close());
  } finally { await context.close(); await server.stop(); }
});

for (const width of [1280, 390]) for (const theme of ["dark", "light"]) test(`live project updates retain usable layout ${width} ${theme}`, async ({ browser }) => {
  test.setTimeout(90_000);
  const server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 30\n", ports: [5311, 5312] });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390, colorScheme: theme });
  try {
    await server.login(context);
    await context.addInitScript((value) => localStorage.setItem("noyau:theme", value), theme === "light" ? "light" : "noyau");
    const { project } = await server.api(context, "POST", "/api/projects", { name: `Live ${width} ${theme}` });
    const page = await context.newPage();
    const socketPromise = page.waitForEvent("websocket", { predicate: (socket) => socket.url().includes("/ws/session-changes"), timeout: 30_000 });
    await page.goto(`${server.url}/?view=projects${theme === "light" ? "&theme=light" : ""}`);
    const socket = await socketPromise;
    await expect.poll(() => socket.isClosed(), { timeout: 10_000 }).toBe(false);
    const skip = page.getByRole("button", { name: "Passer l'assistant" });
    if (await skip.isVisible({ timeout: 5_000 }).catch(() => false)) await skip.click();
    await page.getByText(project.name, { exact: true }).first().click({ timeout: 30_000 });
    await expect(page.locator(".pw-tabs")).toBeVisible();
    await server.api(context, "PATCH", `/api/projects/${project.id}`, { name: `${project.name} updated` });
    await expect(page.getByText(`${project.name} updated`, { exact: true }).first()).toHaveCount(1, { timeout: 20_000 });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme === "light" ? "light" : "noyau");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "light" ? "light" : "noyau");
    const { auditUi } = await import("./ui-audit.mjs");
    // The light theme deliberately uses the browser-default gray for styled ghost buttons.
    if (theme === "light") await expect(page.locator(".pw-head button.ghost").first()).toHaveCSS("border-radius", "5px");
    expect(await auditUi(page, { scope: ".pw-head", ignore: theme === "light" ? ["button.ghost"] : [] })).toEqual([]);
    expect(await auditUi(page, { scope: ".pw-tabs" })).toEqual([]);
    await page.screenshot({ path: shotPath(`session-changes-${width}-${theme}.png`) });
  } finally { await context.close(); await server.stop(); }
});
