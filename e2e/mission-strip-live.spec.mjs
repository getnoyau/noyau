// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

const IDLE_CLI = "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\necho READY\nwhile read line; do echo \"GOT $line\"; done\n";

test("on a real server, the open conversation follows the mission board without a reload", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: IDLE_CLI });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const created = await noyau.api(context, "POST", "/api/projects", { name: "Shop", rootPath: noyau.directory });
    const projectId = (created.project || created).id;
    const id = await noyau.createSession(context, "Builder", projectId);
    const board = `/api/projects/${projectId}/tracking/launch`;
    await noyau.api(context, "PUT", board, { title: "Launch", agentId: id, agentName: "Builder" });
    const page = await context.newPage();
    await page.goto(`${noyau.url}/?session=${id}`);
    await expect(page.locator(".agent-conversation")).toBeVisible({ timeout: 20_000 });
    const strip = page.getByTestId("mission-strip");
    await expect(strip).toHaveCount(0);

    const step = (feature, body) => noyau.api(context, "PUT", `${board}/features`, { feature, ...body });
    await step("Order page", { status: "inProgress" });
    await step("Receipts", { status: "planned" });
    await expect(strip.locator(".nyms-count")).toHaveText("0/2 steps", { timeout: 20_000 });
    await expect(strip.locator(".nyms-current")).toHaveText("Order page");
    await step("Order page", { status: "done", commit: "4f9c2a1" });
    await expect(strip.locator(".nyms-count")).toHaveText("1/2 steps", { timeout: 20_000 });
    await expect(strip.locator(".nyms-current")).toHaveText("Receipts");
    await step("Receipts", { status: "done", commit: "4f9c2a1" });
    await expect(strip.locator(".nyms-count")).toHaveText("2/2 steps", { timeout: 20_000 });
    await strip.getByRole("button", { name: "Close Launch" }).click();
    await expect(strip).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".agent-conversation")).toBeVisible({ timeout: 20_000 });
    await expect(strip).toHaveCount(0);
  } finally {
    await context.close();
    await noyau.stop();
  }
});
