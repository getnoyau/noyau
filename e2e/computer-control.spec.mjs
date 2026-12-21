// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];

// The server side of the option: off by default, one pending request, then enabled or denied.
async function mockServer(page, { available = true, confirm = null, active = null } = {}) {
  const server = { active, modes: [], stopped: 0, enabled: false, requests: confirm ? [] : [{ id: "enable-1", sessionId: "atlas-agent", name: "Atlas checkout" }], puts: [], denies: [], answers: [], confirm };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/screen-control/enabled") {
      server.puts.push(request.postDataJSON());
      server.enabled = request.postDataJSON().enabled;
      if (server.enabled) server.requests = [];
      return json({ enabled: server.enabled });
    }
    if (pathname.endsWith("/deny")) { server.denies.push(pathname); server.requests = []; return json({ ok: true }); }
    if (pathname.endsWith("/answer")) { server.answers.push([pathname, request.postDataJSON()]); server.confirm = null; return json({ status: "approved" }); }
    if (pathname.endsWith("/screen/mode")) { const { mode } = request.postDataJSON(); server.modes.push(mode); server.active = { ...server.active, mode, pendingStop: null }; return json({ mode }); }
    if (pathname.endsWith("/screen/stop-action")) { server.stopped += 1; server.active = { ...server.active, pendingStop: null }; return json({ ok: true }); }
    if (server.active && pathname === "/api/screen-control") return json({ active: server.active, computer: { available, reason: null, message: "", enabled: true, requests: [] } });
    if (pathname === "/api/screen-control") return json({ active: server.confirm && { sessionId: "atlas-agent", name: "Atlas checkout", controller: "agent", ask: null, confirm: server.confirm }, computer: { available, reason: available ? null : "no-display", message: available ? "" : "This computer has no screen session Noyau can control.", enabled: server.enabled, requests: server.requests } });
    return json({});
  });
  return server;
}

for (const viewport of VIEWPORTS) {
  test(`computer control ${viewport.name}: off by default, the card enables it`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockServer(page);
    await page.goto("/e2e/computer-control.html");
    const row = page.getByTestId("computer-control-setting");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await expect(row).toContainText("Off by default");
    const card = page.getByTestId("computer-control-request");
    await expect(card).toContainText("An agent wants to control this computer");
    await expect(card).toContainText("Atlas checkout");
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-${viewport.name}.png`) });

    await page.getByTestId("computer-control-request-enable").click();
    await expect(card).toHaveCount(0);
    expect(server.puts).toEqual([{ enabled: true }]);
  });

  test(`computer control ${viewport.name}: Not now answers the agent, and the switch turns it off`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockServer(page);
    await page.goto("/e2e/computer-control.html");
    await page.getByTestId("computer-control-request-deny").click();
    await expect(page.getByTestId("computer-control-request")).toHaveCount(0);
    expect(server.denies).toEqual(["/api/screen-control/requests/atlas-agent/deny"]);
    expect(server.enabled).toBe(false);
    await page.getByTestId("computer-control-setting").getByRole("switch").click();
    await page.getByTestId("computer-control-setting").getByRole("switch").click();
    expect(server.puts).toEqual([{ enabled: true }, { enabled: false }]);
  });

  test(`computer control ${viewport.name}: a headless computer is not offered the option`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockServer(page, { available: false });
    await page.goto("/e2e/computer-control.html");
    await page.waitForResponse("**/api/screen-control");
    await expect(page.getByTestId("computer-control-setting")).toHaveCount(0);
  });
}

for (const viewport of VIEWPORTS) {
  test(`computer control ${viewport.name}: a payment, deletion, post or sign-in waits for one tap`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockServer(page, { confirm: { id: "confirm-1", kind: "publish", summary: "Post the launch photo on the shop's Instagram" } });
    await page.goto("/e2e/computer-control.html");
    const card = page.getByTestId("screen-control-confirm");
    await expect(card).toContainText("Atlas checkout wants to publish publicly");
    await expect(card).toContainText("Post the launch photo");
    expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-confirm-${viewport.name}.png`) });
    await card.getByTestId("screen-control-confirm-approve").click();
    await expect(card).toHaveCount(0);
    expect(server.answers).toEqual([["/api/sessions/atlas-agent/screen/confirm/confirm-1/answer", { approved: true }]]);
  });

  test(`computer control ${viewport.name}: the banner shows the mode, the next action with its Stop, and a plan to approve`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const active = { sessionId: "atlas-agent", name: "Atlas checkout", controller: "agent", ask: null, confirm: null, mode: "supervised", planApproved: true, pendingStop: { label: "click Save", untilMs: Date.now() + 3000 } };
    const server = await mockServer(page, { active });
    await page.goto("/e2e/computer-control.html");
    await expect(page.getByTestId("screen-control-next")).toContainText("Next: click Save");
    await expect(page.getByTestId("screen-control-mode")).toHaveValue("supervised");
    expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-mode-${viewport.name}.png`) });
    await page.getByTestId("screen-control-stop-action").click();
    await expect.poll(() => server.stopped).toBe(1);
    await page.getByTestId("screen-control-mode").selectOption("autonomous");
    await expect.poll(() => server.modes).toEqual(["autonomous"]);
  });

  test(`computer control ${viewport.name}: the plan shows as a card with its numbered steps`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockServer(page, { confirm: { id: "confirm-1", kind: "plan", summary: "1. Open the settings app\n2. Open Display\n3. Move the brightness slider", status: "pending" } });
    await page.goto("/e2e/computer-control.html");
    const card = page.getByTestId("screen-control-confirm");
    await expect(card).toContainText("wants to follow this plan");
    await expect(card).toContainText("2. Open Display");
    expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-plan-${viewport.name}.png`) });
  });
}
