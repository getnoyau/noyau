// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Two isolated servers, both on loopback: one receives, the other is copied to it, through the screens.
let keeper;
let source;

test.describe.configure({ mode: "serial", timeout: 240_000 });
// Fresh servers for each width: each one has its own owner password and pairings.
test.beforeEach(async () => {
  const env = { NOYAU_TEST_PAIRING_LOOPBACK: "1" };
  [keeper, source] = await Promise.all([1, 2].map(() => startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env })));
});
test.afterEach(async () => { await Promise.all([keeper?.stop(), source?.stop()]); });

async function open(browser, noyau, viewport) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  // Signed in as a person: the machine key may not manage pairings.
  const set = await context.request.post(`${noyau.url}/api/profiles/admin/password`, { data: { password: "motdepasse-test-1" } });
  expect(set.ok()).toBeTruthy();
  const login = await context.request.post(`${noyau.url}/api/auth`, { data: { profileId: "admin", password: "motdepasse-test-1" } });
  expect(login.ok()).toBeTruthy();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${noyau.url}/?view=admin&section=stockage&lang=en`);
  const section = page.locator("#reglages-stockage");
  await expect(section.getByRole("button", { name: "Receive a copy" })).toBeVisible({ timeout: 60_000 });
  const check = async (info, name, on) => {
    expect(await auditUi(page, { scope: "#reglages-stockage", touchMin: viewport.width < 760 ? 40 : 32 })).toEqual([]);
    await on.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`${name}-${viewport.width}.png`) });
  };
  return { context, page, section, errors, check };
}

for (const [width, role] of [[1280, "Keeps my copy"], [390, "Can take over"]]) {
  test(`pair and copy, ${width}`, async ({ browser }, info) => {
    const viewport = { width, height: 1400 };
    const a = await open(browser, keeper, viewport);
    const b = await open(browser, source, viewport);
    await a.section.getByRole("button", { name: "Receive a copy" }).click();
    await a.section.getByRole("button", { name: "Allow one pairing" }).click();
    await expect(a.section.getByText(/Type this address/)).toBeVisible();
    await a.check(info, "waiting", a.section.getByText(/Type this address/));

    await b.section.getByRole("button", { name: "Copy this Noyau elsewhere" }).click();
    await b.section.getByLabel("Address of the other Noyau").fill(keeper.url.replace("https://", ""));
    await expect(b.section.getByText(/sign-ins stay on each machine/)).toBeVisible();
    if (role === "Can take over") {
      await b.section.getByRole("radio", { name: role }).click();
      await expect(b.section.getByRole("button", { name: "Pair", exact: true })).toBeDisabled();
      await b.section.getByRole("switch", { name: "I agree" }).click();
    }
    await b.check(info, "choose", b.section.getByRole("button", { name: "Pair", exact: true }));
    await b.section.getByRole("button", { name: "Pair", exact: true }).click();

    // Each screen shows its half; the other one is typed.
    const mine = (await b.section.locator(".ny-peer-code").innerText()).replace(/\D/g, "");
    await expect(a.section.locator(".ny-peer-code")).toBeVisible();
    const theirs = (await a.section.locator(".ny-peer-code").innerText()).replace(/\D/g, "");
    await a.check(info, "keeper-code", a.section.locator(".ny-peer-code"));
    await b.check(info, "source-code", b.section.locator(".ny-peer-code"));
    await a.section.getByLabel(/Type the 6 digits shown on/).fill(mine);
    await a.section.getByRole("button", { name: "Confirm", exact: true }).click();
    await b.section.getByLabel(/Type the 6 digits shown on/).fill(theirs);
    await b.section.getByRole("button", { name: "Confirm", exact: true }).click();

    const key = (await b.section.locator(".xp-copy pre").innerText()).trim();
    const asked = await b.section.getByText(/Type group \d of the key/).innerText();
    await expect(b.section.getByText(/shows no refusal/)).toBeVisible();
    await b.check(info, "recovery-key", b.section.locator(".xp-copy pre"));
    await b.section.getByLabel(/Type group/).fill(key.split("-")[Number(asked.match(/\d/)[0]) - 1]);
    await b.section.getByRole("button", { name: "Start copying" }).click();

    await expect(b.section.getByText("Complete", { exact: true }).first()).toBeVisible({ timeout: 90_000 });
    await b.check(info, "copied", b.section.getByRole("button", { name: "Copy now" }).last());
    await a.page.reload();
    await expect(a.section.getByText("Last received").first()).toBeVisible({ timeout: 60_000 });
    await a.check(info, "received", a.section.getByRole("button", { name: "Delete the copy" }).last());
    expect([...a.errors, ...b.errors]).toEqual([]);

    // The other machine is gone from its address: the screen asks where it is now.
    await keeper.halt();
    await b.section.getByRole("button", { name: "Copy now" }).click();
    const moved = b.section.getByLabel("New address of that machine");
    await expect(moved).toBeVisible({ timeout: 60_000 });
    await b.check(info, "moved", moved);
    expect(b.errors).toEqual([]);
    await a.context.close();
    await b.context.close();
  });
}
