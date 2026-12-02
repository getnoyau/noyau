// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const open = async (page, { width = 1280, theme = "noyau" } = {}) => {
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`/e2e/alert-sounds.html?theme=${theme}`);
  await expect(page.locator(".alert-sound-setting")).toHaveCount(2);
};

test("waiting and done request their own sound, once, and a transient idle stays silent", async ({ page }) => {
  await open(page);
  const poll = (sessions, now) => page.evaluate(([list, at]) => window.poll(list, at), [sessions, now]);
  expect(await poll([["a", "working"], ["b", "working"]], 0)).toBe(null);
  expect(await poll([["a", "available"], ["b", "waiting"]], 1000)).toBe("waiting");
  // A turns idle for a moment then works again: no done chime.
  expect(await poll([["a", "working"], ["b", "waiting"]], 4000)).toBe(null);
  // B flickers back to working then waiting: same question, no second chime.
  expect(await poll([["a", "working"], ["b", "working"]], 5000)).toBe(null);
  expect(await poll([["a", "available"], ["b", "waiting"]], 6000)).toBe(null);
  expect(await poll([["a", "available"], ["b", "waiting"]], 27_000)).toBe("done");
  expect(await page.evaluate(() => window.soundsRequested)).toEqual(["waiting", "done"]);
  const waves = await page.evaluate(() => window.audioLog.map((entry) => entry.type));
  expect(waves).toEqual(["sine", "sine", "sine", "triangle", "triangle"]);
});

test("switching off the done sound keeps the question chime and the listen button still previews", async ({ page }) => {
  await open(page);
  const done = page.locator('[data-sound-kind="done"]');
  await done.getByRole("switch").click();
  await expect(done.locator("small")).toHaveText("Coupé");
  expect(await page.evaluate(() => localStorage.getItem("noyau:sound:done"))).toBe("off");
  const poll = (sessions, now) => page.evaluate(([list, at]) => window.poll(list, at), [sessions, now]);
  await poll([["a", "working"], ["b", "working"]], 0);
  await poll([["a", "available"], ["b", "working"]], 1000);
  expect(await poll([["a", "available"], ["b", "waiting"]], 30_000)).toBe("waiting");
  await done.getByRole("button", { name: /Écouter/ }).click();
  expect(await page.evaluate(() => window.soundsRequested)).toEqual(["waiting", "done"]);
  await page.locator('[data-sound-kind="waiting"]').getByRole("switch").click();
  expect(await page.evaluate(() => localStorage.getItem("noyau:sound:waiting"))).toBe("off");
});

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`sound settings rows pass the UI audit (${theme}, ${width}px)`, async ({ page }) => {
    await open(page, { width, theme });
    // The switch keeps the size shared by every settings row, as in the other settings audits.
    expect(await auditUi(page, { scope: ".settings-list", touchMin: width < 760 ? 40 : 24, ignore: [".ny-switch"] })).toEqual([]);
    for (const row of await page.locator(".alert-sound-setting").all()) {
      const button = await row.getByRole("button", { name: /Écouter/ }).boundingBox();
      const toggle = await row.getByRole("switch").boundingBox();
      expect(Math.abs((button.y + button.height / 2) - (toggle.y + toggle.height / 2))).toBeLessThan(4);
      expect(toggle.x).toBeGreaterThan(button.x + button.width);
    }
  });
}
