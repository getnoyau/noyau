// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedDemo, seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

async function openProject(page, { width, theme, name }) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedDemo(page, { lang: "en", theme });
  await page.goto("/?demo=1&view=projects");
  await page.locator(".pw-card-open", { hasText: name }).first().click();
  await expect(page.locator(".pw-tabs")).toBeVisible();
}

// In the light theme the grey of the header buttons equals the browser default, which the audit reads as "sans style".
async function auditProject(page, options, theme) {
  const issues = await auditUi(page, options);
  return issues.filter((issue) => theme !== "light" || !/^sans style : button\.ghost/.test(issue));
}

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`the Dashboard gathers the figures and reports of the project (${width}px, ${theme})`, async ({ page }) => {
    await openProject(page, { width, theme, name: "Orbit" });
    const tabs = page.locator(".pw-tabs");
    await expect(tabs.getByRole("button", { name: "Planning", exact: true })).toHaveCount(0);
    await expect(page.locator(".pw-tiles")).toContainText("figures");
    await waitForAnimations(page);
    expect(await auditProject(page, { scope: ".pw-head" }, theme)).toEqual([]);
    // Scrolling tab bar on phone: the last visible tab is cut by the fade on purpose.
    expect(await auditProject(page, { scope: ".pw-workspace", ignore: [".pw-tabs"] }, theme)).toEqual([]);
    await page.screenshot({ path: shotPath(`project-overview-${width}-${theme}.png`) });

    await tabs.getByRole("button", { name: "Dashboard", exact: true }).click();
    const dashboard = page.locator(".nykb");
    const launch = dashboard.getByRole("region", { name: "v2 launch" });
    await expect(launch.locator(".nykb-figure")).toHaveCount(4);
    await expect(launch.locator(".nykb-figure", { hasText: "Sign-ups" })).toContainText("+48");
    await expect(launch.locator(".nykb-figure", { hasText: "Trial to paid" })).toContainText("+0.5%");
    await expect(launch.locator(".nykb-figure", { hasText: "Monthly revenue" })).toContainText("+€2,130");
    const reports = dashboard.getByRole("region", { name: "Reports" });
    // Newest first, whatever the board.
    await expect(reports.locator("strong")).toHaveText(["Load measurements before and after", "Pricing comparison of six competitors", "Trial conversion, October and November cohorts"]);
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nykb" })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // Tall window: the phone navigation bar stays off the figures.
    await page.setViewportSize({ width, height: 1500 });
    await page.screenshot({ path: shotPath(`project-dashboard-${width}-${theme}.png`), fullPage: true });

    const note = dashboard.getByRole("button", { name: /follow-ups go out/ });
    await note.click();
    await expect(note).toHaveAttribute("aria-expanded", "true");
    expect(await auditUi(page, { scope: ".nykb" })).toEqual([]);
  });
}

test("a project that tracks nothing has no Dashboard tab", async ({ page }) => {
  await openProject(page, { width: 1280, theme: "noyau", name: "Atlas" });
  await expect(page.locator(".pw-tabs").getByRole("button", { name: "Dashboard", exact: true })).toHaveCount(0);
  await expect(page.locator(".pw-tiles")).not.toContainText("figure");
});

test("a report file opens in a sandboxed window", async ({ page }) => {
  await page.addInitScript(() => { delete URL.createObjectURL; });
  await openProject(page, { width: 1280, theme: "noyau", name: "Orbit" });
  await page.locator(".pw-tabs").getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("region", { name: "Reports" }).getByRole("button", { name: /Pricing comparison/ }).click();
  const viewer = page.getByRole("dialog", { name: "Pricing comparison of six competitors" });
  const frame = viewer.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "");
  await expect(frame).toHaveAttribute("src", "/api/projects/orbit/tracking/launch/files/benchmark.html");
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".nykb-viewer" })).toEqual([]);
});

test("on a real server, a first published figure brings the Dashboard tab, with its change and its report", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\necho 2.1.0\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.login(context);
    await seedStorage(context, { lang: "en" });
    const created = await noyau.api(context, "POST", "/api/projects", { name: "Shop", rootPath: noyau.directory });
    const projectId = (created.project || created).id;
    const open = async () => {
      const page = await context.newPage();
      await page.goto(`${noyau.url}/?view=projects`);
      await page.locator(".pw-card-open", { hasText: "Shop" }).first().click();
      await expect(page.locator(".pw-tabs")).toBeVisible();
      return page;
    };
    const tab = (page) => page.locator(".pw-tabs").getByRole("button", { name: "Dashboard", exact: true });
    const before = await open();
    await expect(tab(before)).toHaveCount(0);
    await before.close();

    const theme = `/api/projects/${projectId}/tracking/traffic`;
    await noyau.api(context, "PUT", `${theme}/kpis`, { label: "Visitors", value: "1,200" });
    await noyau.api(context, "PUT", `${theme}/kpis`, { label: "Visitors", value: "1,350", note: "7 days" });
    const content = Buffer.from("<h1>Weekly traffic</h1>").toString("base64");
    await noyau.api(context, "POST", `${theme}/reports`, { title: "Weekly traffic", fileName: "weekly.html", content });

    const page = await open();
    await tab(page).click();
    await expect(page.locator(".nykb-figure")).toContainText(["1,350"]);
    await expect(page.locator(".nykb-trend")).toHaveText("+150");
    await page.getByRole("region", { name: "Reports" }).getByRole("button", { name: /Weekly traffic/ }).click();
    await expect(page.frameLocator(".nykb-viewer iframe").getByRole("heading", { name: "Weekly traffic" })).toBeVisible();
  } finally {
    await context.close();
    await noyau.stop();
  }
});
