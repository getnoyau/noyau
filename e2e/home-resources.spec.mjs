// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Home: the machine's resources are readable without a click, on a computer and on a phone.
test.use({ serviceWorkers: "block", locale: "en-US" });

const SIZES = [[1280, 900], [390, 844]];
const card = (page) => page.locator(".resources-panel:visible");
const shot = (page, name) => page.screenshot({ path: `.data/home-resources/${name}.png`, fullPage: false });
const open = async (page, { theme = "noyau", query = "", size = SIZES[0] } = {}) => {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await seedStorage(page, { demo: true });
  await page.goto(`/?demo=1&lang=en&theme=${theme}${query}`);
};
// The demo answers fetch inside the page: this stands in front of it for one route. answer: an object merged into the demo's, "error" or "wait".
const answerWith = (page, answer) => page.addInitScript((change) => {
  window.__resources = change;
  let real = window.fetch;
  const front = async (input, init) => {
    if (!String(input?.url || input).includes("/api/system/resources")) return real(input, init);
    if (window.__resources === "wait") return new Promise(() => {});
    if (window.__resources === "error") return new Response(JSON.stringify({ error: "ps did not answer" }), { status: 500, headers: { "content-type": "application/json" } });
    const response = await real(input, init);
    return new Response(JSON.stringify({ ...await response.json(), ...window.__resources }), { headers: { "content-type": "application/json" } });
  };
  Object.defineProperty(window, "fetch", { configurable: true, get: () => front, set: (next) => { real = next; } });
}, answer);

for (const size of SIZES) for (const theme of ["noyau", "light"]) {
  test(`${size[0]} px, ${theme}: figures, largest programs and the last hour show without a click`, async ({ page }) => {
    await open(page, { theme, size });
    await expect(card(page)).toHaveCount(1);
    const tiles = card(page).locator(".nyres-tile");
    await expect(tiles).toHaveCount(4);
    await expect(tiles.nth(0)).toContainText("Processor23%");
    await expect(tiles.nth(1)).toContainText("46%");
    await expect(tiles.nth(1)).toContainText("14 GB of 31 GB");
    await expect(tiles.nth(2)).toContainText("58%");
    await expect(tiles.nth(3)).toContainText("54 °C");
    const rows = card(page).locator(".nyres-consumers li");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Firefox24 processes5.2 GB");
    await expect(rows.nth(1)).toContainText("Noyau agents");
    await expect(rows.nth(2)).toContainText("Virtual machine “tests”");
    await expect(card(page).locator(".nyres-curve polyline")).toHaveCount(1);
    await expect(card(page).locator(".resource-table")).toBeHidden();
    await expect(page.getByRole("button", { name: "Optimize" }).getByText("Optimize")).toBeVisible();
    await card(page).scrollIntoViewIfNeeded();
    expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
    await card(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot(page, `${size[0]}-${theme}`);

    await card(page).locator("summary").click();
    await expect(card(page).locator(".resource-table")).toBeVisible();
    await card(page).getByRole("tab", { name: "Top RAM" }).click();
    await expect(card(page).locator(".resource-table")).toContainText("postgres");
    await expect(card(page).locator(".resource-table")).toContainText("Virtual machine “tests”");
    await expect(card(page).locator(".resource-table")).not.toContainText("com.apple");
    expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
    await card(page).evaluate((element) => element.scrollIntoView({ block: "end" }));
    await shot(page, `${size[0]}-${theme}-details`);
  });
}

for (const size of SIZES) {
  test(`${size[0]} px: loading keeps the height, a failure says so, an empty reading stays tidy`, async ({ page }) => {
    await answerWith(page, "wait");
    await open(page, { size });
    await expect(card(page).locator(".nysk-bar").first()).toBeVisible();
    const waiting = (await card(page).boundingBox()).height;
    expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
    await card(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot(page, `${size[0]}-loading`);

    const failed = await page.context().newPage();
    await answerWith(failed, "error");
    await open(failed, { size });
    await expect(card(failed).getByRole("alert")).toContainText("The machine's resources could not be read");
    expect(await auditUi(failed, { scope: ".resources-panel" })).toEqual([]);
    await card(failed).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot(failed, `${size[0]}-error`);

    const bare = await page.context().newPage();
    await answerWith(bare, { consumers: [], memoryHistory: [], disk: null });
    await open(bare, { size });
    await expect(card(bare)).toContainText("This system does not list its programs.");
    await expect(card(bare)).toContainText("The curve starts after two minutes of readings.");
    await expect(card(bare).locator(".nyres-tile")).toHaveCount(3);
    expect(await auditUi(bare, { scope: ".resources-panel" })).toEqual([]);
    await card(bare).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot(bare, `${size[0]}-empty`);

    const full = await page.context().newPage();
    const long = (index, kind, name, rssMb) => ({ id: String(index), kind, name, rssMb, processes: 128 });
    await answerWith(full, { cpu: { percent: 97, loadAvg: [40, 38, 30], cores: 16 }, memory: { percent: 91, usedMb: 29800, totalMb: 32000, availableMb: 2200, swapTotalMb: 4096, swapUsedMb: 3500, swapPercent: 85 },
      hints: [{ level: "high", key: "ram_high", text: "RAM", vars: { percent: 91, availableMb: 2200 } }],
      consumers: [long(1, "vm", "a-very-long-machine-name-for-the-integration-tests", 13400), long(2, "app", "An Application With A Remarkably Long Name Indeed", 9400), long(3, "noyau", null, 1400)] });
    await open(full, { size });
    await expect(card(full).locator(".nyres-tile.alert")).toHaveCount(2);
    expect(Math.abs((await card(full).boundingBox()).height - waiting)).toBeLessThanOrEqual(2);
    expect(await auditUi(full, { scope: ".resources-panel" })).toEqual([]);
    await card(full).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot(full, `${size[0]}-full`);

    // A reading that fails later keeps the figures on screen.
    await full.evaluate(() => { window.__resources = "error"; });
    await expect(card(full)).toContainText("The last reading failed.", { timeout: 15_000 });
    await expect(card(full).locator(".nyres-tile")).toHaveCount(4);
  });
}

test("wide screen, long texts, and the machine is read every 8 seconds by one card only", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    let real = window.fetch;
    window.__reads = 0;
    Object.defineProperty(window, "fetch", { configurable: true, get: () => (input, init) => { if (String(input?.url || input).includes("/api/system/resources")) window.__reads += 1; return real(input, init); }, set: (next) => { real = next; } });
  });
  await open(page, { size: SIZES[1] });
  await expect(card(page).locator(".nyres-consumers li")).toHaveCount(3);
  const before = await page.evaluate(() => window.__reads);
  await page.clock.runFor(24_500);
  expect(await page.evaluate(() => window.__reads) - before).toBeLessThanOrEqual(3);

  await page.setViewportSize({ width: 2560, height: 1200 });
  await expect(card(page)).toHaveCount(1);
  await shot(page, "2560-noyau");
  await page.goto("/?demo=1&lang=en-XA");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card(page).locator(".nyres-consumers li")).toHaveCount(3);
  expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
  await card(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await shot(page, "390-long-texts");
});
