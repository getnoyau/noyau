// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];

// The server side of the option: off by default, one pending request, then enabled or denied.
async function mockServer(page, { available = true, confirm = null, active = null, plans = [] } = {}) {
  const server = { active, plans, modes: [], stopped: 0, enabled: false, allAgents: false, defaultMode: "supervised", defaultReach: { agents: 6, ownMode: 1, canJoin: 1 }, requests: confirm ? [] : [{ id: "enable-1", sessionId: "atlas-agent", name: "Atlas checkout" }], puts: [], denies: [], answers: [], confirm };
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
    if (pathname === "/api/screen-control/all-agents") {
      server.puts.push({ allAgents: request.postDataJSON().enabled });
      server.allAgents = request.postDataJSON().enabled;
      return json({ allAgents: server.allAgents });
    }
    if (pathname === "/api/screen-control/default-mode") {
      server.defaultMode = request.postDataJSON().mode;
      server.defaultUnattended = null;
      server.puts.push({ defaultMode: server.defaultMode });
      return json({ defaultMode: server.defaultMode });
    }
    if (pathname === "/api/screen-control/unattended/join") {
      server.puts.push({ joined: request.postDataJSON() });
      server.defaultReach = { agents: 7, ownMode: 0, canJoin: 0 };
      return json({ defaultMode: server.defaultMode, defaultReach: server.defaultReach });
    }
    if (pathname === "/api/screen-control/unattended") {
      const body = request.method() === "PUT" ? request.postDataJSON() : null;
      server.puts.push(body || { ended: true });
      if (server.refusesUnattended) return json({ error: "Only the computer owner, signed in to Noyau, turns on full autonomy." }, 403);
      Object.assign(server, body ? { defaultMode: "unattended", defaultUnattended: { untilMs: body.duration === "until-off" ? null : Date.now() + 3_600_000, pays: false } } : { defaultMode: "supervised", defaultUnattended: null });
      return json({ defaultMode: server.defaultMode, defaultReach: server.defaultReach });
    }
    if (pathname.endsWith("/deny")) { server.denies.push(pathname); server.requests = []; return json({ ok: true }); }
    if (pathname.endsWith("/answer")) { server.answers.push([pathname, request.postDataJSON()]); server.confirm = null; server.plans = server.plans.filter((plan) => !pathname.includes(plan.confirm.id)); return json({ status: "approved" }); }
    if (pathname.endsWith("/screen/mode")) { const { mode } = request.postDataJSON(); server.modes.push(mode); server.active = { ...server.active, mode, pendingStop: null }; return json({ mode }); }
    if (pathname.endsWith("/screen/stop-action")) { server.stopped += 1; server.active = { ...server.active, pendingStop: null }; return json({ ok: true }); }
    if (server.active && pathname === "/api/screen-control") return json({ active: server.active, plans: server.plans, computer: { available, reason: null, message: "", enabled: true, requests: [] } });
    if (pathname === "/api/screen-control") return json({ active: server.confirm && { sessionId: "atlas-agent", name: "Atlas checkout", controller: "agent", ask: null, confirm: server.confirm }, computer: { available, reason: available ? null : "no-display", message: available ? "" : "This computer has no screen session Noyau can control.", enabled: server.enabled, allAgents: server.allAgents, defaultMode: server.defaultMode, defaultReach: server.defaultReach, defaultUnattended: server.defaultUnattended, requests: server.requests } });
    return json({});
  });
  return server;
}

for (const viewport of VIEWPORTS.slice(0, 1)) {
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

  test(`computer control ${viewport.name}: the default mode is Supervised until the owner picks Autonomous`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockServer(page);
    await page.goto("/e2e/computer-control.html");
    await page.getByTestId("computer-control-request-deny").click();
    const row = page.getByTestId("computer-control-default-mode");
    const mode = page.getByTestId("screen-control-default-mode");
    await expect(mode).toHaveValue("supervised");
    await expect(mode).toBeDisabled();
    await expect(row).toContainText("Captchas, codes and passwords stay yours in all three.");
    await page.getByTestId("computer-control-setting").getByRole("switch").click();
    await mode.selectOption("autonomous");
    await expect(mode).toHaveValue("autonomous");
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-default-mode-${viewport.name}.png`), animations: "disabled" });
    expect(server.puts).toEqual([{ enabled: true }, { defaultMode: "autonomous" }]);
  });

}

for (const viewport of VIEWPORTS.slice(0, 1)) {
  test(`computer control ${viewport.name}: a payment, deletion, post or sign-in waits for one tap`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockServer(page, { confirm: { id: "confirm-1", kind: "publish", summary: "Post the launch photo on the shop's Instagram" } });
    await page.goto("/e2e/computer-control.html");
    const card = page.getByTestId("screen-control-confirm");
    await expect(card).toContainText("Atlas checkout wants to publish publicly");
    await expect(card).toContainText("Post the launch photo");
    await expect(card.getByTestId("screen-control-confirm-more")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-confirm-${viewport.name}.png`) });
    await card.getByTestId("screen-control-confirm-approve").click();
    await expect(card).toHaveCount(0);
    expect(server.answers).toEqual([["/api/sessions/atlas-agent/screen/confirm/confirm-1/answer", { approved: true }]]);
  });

  test(`computer control ${viewport.name}: the plan shows as a card with its numbered steps`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockServer(page, { confirm: { id: "confirm-1", kind: "plan", summary: "1. Open the settings app\n2. Open Display\n3. Move the brightness slider", status: "pending" } });
    await page.goto("/e2e/computer-control.html");
    const card = page.getByTestId("screen-control-confirm");
    await expect(card).toContainText("wants to follow this plan");
    await expect(card).toContainText("2. Open Display");
    await expect(card.getByTestId("screen-control-confirm-steps")).toHaveText("3 steps");
    expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-plan-${viewport.name}.png`) });
  });

}
