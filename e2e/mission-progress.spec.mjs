// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

for (const [name, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`${name}: the founder reviews a spec, edits it and approves it; the mission progress shows each proof`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seedStorage(page, { lang: "en" });
    await page.goto("/e2e/mission-progress.html");

    await expect(page.getByTestId("quota-forecast")).toContainText("3 agents usually use 9 to 24% of your weekly Claude limit");
    expect(await auditUi(page, { scope: ".quota-forecast" })).toEqual([]);

    const waiting = page.getByTestId("tracking-spec-waiting");
    await expect(waiting).toContainText("Spec to review (version 2)");
    await expect(page.locator(".tracking-board")).toContainText("1/4 done");
    expect(await auditUi(page, { scope: ".project-tracking" })).toEqual([]);
    await waiting.getByRole("button", { name: "Review" }).click();

    const modal = page.locator(".tracking-modal");
    const spec = modal.getByTestId("tracking-spec");
    await expect(spec).toContainText("Waiting for your approval");
    await expect(spec.getByRole("heading", { name: "Acceptance criteria" })).toBeVisible();
    await expect(spec).toContainText("Approving restarts Builder in a fresh session");

    const progress = modal.getByTestId("tracking-progress");
    await expect(progress).toContainText("1/4 done");
    await expect(progress.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    const done = progress.locator(".tracking-feature.done");
    await expect(done).toContainText("e2e/orders-export.spec.mjs");
    await expect(done).toContainText("4f9c2a1e");
    await expect(done.getByRole("link", { name: "Open" })).toHaveAttribute("href", "https://example.com/export.png");
    await expect(progress.locator(".tracking-feature.planned")).toContainText("No proof yet");
    await expect(progress.locator(".tracking-feature.blocked")).toContainText("Waiting for the locale decision");
    expect(await auditUi(page, { scope: ".tracking-modal" })).toEqual([]);

    await spec.getByRole("button", { name: "Edit" }).click();
    const editor = spec.getByRole("textbox", { name: "Spec text" });
    await editor.fill(`${await editor.inputValue()}\n- Dates in ISO format`);
    expect(await auditUi(page, { scope: ".tracking-spec" })).toEqual([]);
    await spec.getByRole("button", { name: "Save and approve" }).click();

    await expect(spec.getByRole("status")).toHaveText("Approved: Builder restarted from the spec.");
    await expect(spec).toContainText("Approved, being built");
    await expect(spec.getByRole("button", { name: "Approve" })).toHaveCount(0);
    const decision = (await page.evaluate(() => window.apiCalls)).find((call) => call.url.endsWith("/spec/decision"));
    expect(decision.body.decision).toBe("approve");
    expect(decision.body.text).toMatch(/- Dates in ISO format$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  });
}

test("the founder rejects a spec with a note for the agent", async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/mission-progress.html");
  await page.getByTestId("tracking-spec-waiting").getByRole("button", { name: "Review" }).click();
  const spec = page.getByTestId("tracking-spec");
  await spec.getByRole("button", { name: "Reject" }).click();
  await spec.getByRole("textbox").fill("Split the export and the column picker");
  expect(await auditUi(page, { scope: ".tracking-spec" })).toEqual([]);
  await spec.getByRole("button", { name: "Reject the spec" }).click();
  await expect(spec.getByRole("status")).toHaveText("Rejected. The agent has your note.");
  await expect(spec).toContainText("Rejected");
  await expect(spec).toContainText("Split the export and the column picker");
  const decision = (await page.evaluate(() => window.apiCalls)).find((call) => call.url.endsWith("/spec/decision"));
  expect(decision.body).toEqual({ decision: "reject", note: "Split the export and the column picker" });
});
