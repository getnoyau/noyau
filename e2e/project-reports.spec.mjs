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

const REPORTS_TAB = { name: "Reports", exact: true };

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`Reports lists what the agents publish and the figures they keep (${width}px, ${theme})`, async ({ page }) => {
    await openProject(page, { width, theme, name: "Orbit" });
    const tabs = page.locator(".pw-tabs");
    await expect(page.locator(".pw-tiles button", { hasText: "Reports" })).toContainText("3");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".pw-head" })).toEqual([]);
    // Scrolling tab bar on phone: the last visible tab is cut by the fade on purpose.
    expect(await auditUi(page, { scope: ".pw-workspace", ignore: [".pw-tabs"] })).toEqual([]);
    await page.screenshot({ path: shotPath(`project-overview-${width}-${theme}.png`) });

    await tabs.getByRole("button", REPORTS_TAB).click();
    const view = page.locator(".nykb");
    // Newest first, whatever the mission.
    await expect(view.getByRole("region", { name: "Reports" }).locator("strong")).toHaveText(["Load measurements before and after", "Pricing comparison of six competitors", "Trial conversion, October and November cohorts"]);
    const launch = view.getByRole("region", { name: "v2 launch" });
    await expect(launch.locator(".nykb-figure")).toHaveCount(4);
    await expect(launch.locator(".nykb-figure", { hasText: "Sign-ups" })).toContainText("+48");
    await expect(launch.locator(".nykb-figure", { hasText: "Monthly revenue" })).toContainText("+€2,130");
    // A figure nobody updated for two weeks is filed apart, folded.
    const stale = view.locator(".nykb-stale");
    await expect(stale.locator("summary")).toContainText("1");
    await expect(stale.getByText("Sites linking to us")).toBeHidden();
    await stale.locator("summary").click();
    await expect(stale.getByText("Sites linking to us")).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nykb" })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // Tall window: the phone navigation bar stays off the figures.
    await page.setViewportSize({ width, height: 1700 });
    await page.screenshot({ path: shotPath(`project-reports-${width}-${theme}.png`), fullPage: true });
    await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });

    await launch.getByRole("button", { name: /Sign-ups/ }).click();
    const detail = page.getByRole("dialog", { name: /Sign-ups/ });
    await expect(detail.getByRole("img")).toHaveAttribute("aria-label", /from 171 to 312/);
    await expect(detail.locator(".nykb-history strong")).toHaveText(["312", "264", "226", "208", "171"]);
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nykb-detail-window" })).toEqual([]);
    await page.screenshot({ path: shotPath(`project-figure-${width}-${theme}.png`) });
    await detail.getByRole("button", { name: "See this mission" }).click();
    await expect(detail).toBeHidden();
    await expect(view.locator(".nykb-figure")).toHaveCount(4);
    await expect(view.getByRole("region", { name: "Reports" }).locator("strong")).toHaveCount(2);
  });
}

test("the search covers reports and figures, and can be cleared when nothing matches", async ({ page }) => {
  await openProject(page, { width: 1280, theme: "noyau", name: "Orbit" });
  await page.locator(".pw-tabs").getByRole("button", REPORTS_TAB).click();
  const view = page.locator(".nykb");
  const search = view.getByRole("searchbox");
  await search.fill("pricing");
  await expect(view.locator(".nykb-rows strong")).toHaveText(["Pricing comparison of six competitors"]);
  await search.fill("zzz");
  await expect(view.locator(".nyp-empty")).toContainText("Nothing matches this filter.");
  await view.getByRole("button", { name: "Clear filter" }).click();
  await expect(search).toHaveValue("");
  await expect(view.getByRole("region", { name: "v2 launch" })).toBeVisible();
});

test("a project that publishes nothing has no Reports tab", async ({ page }) => {
  await openProject(page, { width: 1280, theme: "noyau", name: "Atlas" });
  await expect(page.locator(".pw-tabs").getByRole("button", REPORTS_TAB)).toHaveCount(0);
  await expect(page.locator(".pw-tiles")).not.toContainText("Reports");
});

test("a report file opens in a sandboxed window", async ({ page }) => {
  await page.addInitScript(() => { delete URL.createObjectURL; });
  await openProject(page, { width: 1280, theme: "noyau", name: "Orbit" });
  await page.locator(".pw-tabs").getByRole("button", REPORTS_TAB).click();
  await page.getByRole("region", { name: "Reports" }).getByRole("button", { name: /Pricing comparison/ }).click();
  const viewer = page.getByRole("dialog", { name: "Pricing comparison of six competitors" });
  const frame = viewer.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "");
  await expect(frame).toHaveAttribute("src", "/api/projects/orbit/tracking/launch/files/benchmark.html");
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".nykb-viewer" })).toEqual([]);
});

test("on a real server, a first published figure brings the Reports tab, with its change, its history and its report", async ({ browser }) => {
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
    const tab = (page) => page.locator(".pw-tabs").getByRole("button", REPORTS_TAB);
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
    await expect(page.locator(".nykb-figure .nykb-value small")).toHaveText("+150");
    await page.locator(".nykb-figure").click();
    await expect(page.locator(".nykb-history strong")).toHaveText(["1,350", "1,200"]);
    await page.keyboard.press("Escape");
    await page.getByRole("region", { name: "Reports" }).getByRole("button", { name: /Weekly traffic/ }).click();
    await expect(page.frameLocator(".nykb-viewer iframe").getByRole("heading", { name: "Weekly traffic" })).toBeVisible();
  } finally {
    await context.close();
    await noyau.stop();
  }
});
