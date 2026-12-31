// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];
// On a phone the mode and the hand-over are in the menu of the one-line banner.
const showControls = async (page) => { const more = page.getByTestId("screen-control-banner-more"); if (await more.count() && await more.getAttribute("aria-expanded") === "false") await more.click(); };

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

  test(`computer control ${viewport.name}: All my agents is off by default, needs computer control, and turns on and off`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockServer(page);
    await page.goto("/e2e/computer-control.html");
    await page.getByTestId("computer-control-request-deny").click();
    const row = page.getByTestId("computer-control-all-agents");
    const all = row.getByRole("switch");
    await expect(all).toHaveAttribute("aria-checked", "false");
    await expect(all).toBeDisabled();
    await expect(row).toContainText("Not included: shells, other members' agents");
    await page.getByTestId("computer-control-setting").getByRole("switch").click();
    await all.click();
    await expect(all).toHaveAttribute("aria-checked", "true");
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-all-agents-${viewport.name}.png`), animations: "disabled" });
    await all.click();
    await expect(all).toHaveAttribute("aria-checked", "false");
    expect(server.puts).toEqual([{ enabled: true }, { allAgents: true }, { allAgents: false }]);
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

  for (const theme of ["noyau", "light"]) {
    test(`computer control ${viewport.name} ${theme}: Full autonomy as the default mode warns first, says whom it reaches, and ends in one tap`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockServer(page);
      Object.assign(server, { enabled: true, requests: [], refusesUnattended: true });
      await page.goto(`/e2e/computer-control.html?theme=${theme}`);
      const row = page.getByTestId("computer-control-default-mode");
      const mode = page.getByTestId("screen-control-default-mode");
      const dialog = page.getByRole("alertdialog");
      const shoot = (state) => page.screenshot({ path: shotPath(`default-unattended-${state}-${viewport.name}-${theme}.png`), animations: "disabled" });

      await mode.selectOption("unattended");
      await expect(dialog).toContainText("Give all your agents full autonomy (unsafe)?");
      await expect(dialog.getByTestId("screen-unattended-reach")).toHaveText("It applies to 6 agents now. 1 keeps its own mode.");
      await expect(dialog.getByTestId("screen-unattended-pays")).toHaveCount(0);
      await expect(mode).toHaveValue("supervised");
      expect(await auditUi(page, { scope: ".nyds-unattended" })).toEqual([]);
      await shoot("dialog");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect(server.puts).toEqual([]);

      await mode.selectOption("unattended");
      await dialog.getByTestId("screen-unattended-confirm").click();
      await expect(dialog.getByRole("alert")).toBeInViewport();
      server.refusesUnattended = false;
      await dialog.getByText("Until I turn it off").click();
      await dialog.getByTestId("screen-unattended-confirm").click();
      await expect(dialog).toHaveCount(0);
      expect(server.puts.at(-1)).toEqual({ confirmed: true, duration: "until-off" });
      await expect(mode).toHaveValue("unattended");
      await expect(page.getByTestId("screen-unattended-default")).toContainText("Full autonomy until turned off. Only payments ask. It applies to 6 agents now. 1 keeps its own mode.");
      expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
      await row.scrollIntoViewIfNeeded();
      await shoot("on");

      const join = page.getByTestId("screen-unattended-join");
      await join.click();
      await expect(dialog).toContainText("Give 1 more agent full autonomy (unsafe)?");
      await expect(dialog).toContainText("An agent you stopped stays stopped.");
      expect(await auditUi(page, { scope: ".nyds-unattended" })).toEqual([]);
      await shoot("join");
      await dialog.getByTestId("screen-unattended-confirm").click();
      await expect(dialog).toHaveCount(0);
      expect(server.puts.at(-1)).toEqual({ joined: { confirmed: true } });
      await expect(join).toHaveCount(0);
      await expect(page.getByTestId("screen-unattended-default")).toContainText("It applies to 7 agents now.");

      await page.getByTestId("screen-unattended-end-all").click();
      await expect(mode).toHaveValue("supervised");
      await expect(page.getByTestId("screen-unattended-default")).toHaveCount(0);
      expect(server.puts.at(-1)).toEqual({ ended: true });
    });
  }

  test(`computer control ${viewport.name}: a headless computer is not offered the option`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockServer(page, { available: false });
    await page.goto("/e2e/computer-control.html");
    await page.waitForResponse("**/api/screen-control");
    await expect(page.getByTestId("computer-control-setting")).toHaveCount(0);
  });

  test(`computer control ${viewport.name}: left on where it no longer works, the setting says why`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const message = "Screen control is not available yet under Wayland: sign in to an X11 session (\"Ubuntu on Xorg\").";
    await mockServer(page);
    await page.route("**/api/screen-control", (route) => route.fulfill({ json: { active: null, computer: { available: false, reason: "wayland", message, enabled: true, requests: [] } } }));
    await page.goto("/e2e/computer-control.html");
    const row = page.getByTestId("computer-control-setting");
    await expect(row).toContainText(message);
    await expect(row).not.toContainText("Agents will see");
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-unavailable-${viewport.name}.png`) });
  });

  test(`computer control ${viewport.name}: a WSL install that cannot start Windows programs is told what to set`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockServer(page);
    await page.route("**/api/screen-control", (route) => route.fulfill({ json: { active: null, computer: { available: false, reason: "wsl-interop", message: "", enabled: true, requests: [] } } }));
    await page.goto("/e2e/computer-control.html");
    const row = page.getByTestId("computer-control-setting");
    await expect(row).toContainText("enabled=true under [interop] in /etc/wsl.conf");
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-wsl-interop-${viewport.name}.png`) });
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
    await expect(card.getByTestId("screen-control-confirm-more")).toHaveCount(0);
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
    await page.getByTestId("screen-control-pill-open").click();
    await expect(page.getByTestId("screen-control-next")).toContainText("click Save");
    await showControls(page);
    await expect(page.getByTestId("screen-control-mode")).toHaveValue("supervised");
    expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-mode-${viewport.name}.png`) });
    await page.getByTestId("screen-control-stop-action").click();
    await expect.poll(() => server.stopped).toBe(1);
    await showControls(page);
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
    await expect(card.getByTestId("screen-control-confirm-steps")).toHaveText("3 steps");
    expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
    await page.screenshot({ path: shotPath(`computer-control-plan-${viewport.name}.png`) });
  });

  for (const theme of ["noyau", "light"]) {
    test(`computer control ${viewport.name} ${theme}: a plan waits for its answer while another agent works, whose Stop stays`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const active = { sessionId: "atlas-agent", since: 1, name: "Atlas checkout", controller: "agent", ask: null, confirm: null, mode: "autonomous", planApproved: false, pendingStop: null };
      const server = await mockServer(page, { active });
      await page.goto(`/e2e/computer-control.html?theme=${theme}`);
      await page.getByTestId("screen-control-pill-open").click();
      await expect(page.getByTestId("screen-control-banner")).toBeVisible();
      server.plans = [{ sessionId: "links-agent", name: "Backlinks", confirm: { id: "confirm-9", kind: "plan", summary: "1. Open the directory\n2. Fill in the shop's address", status: "pending" } }];
      const card = page.getByTestId("screen-control-confirm");
      await expect(card).toContainText("Backlinks");
      await expect(card.getByTestId("screen-control-confirm-watch")).toHaveCount(0);
      await expect(page.getByTestId("screen-control-banner")).toHaveCount(0);
      await expect(page.getByTestId("screen-control-pill")).toContainText("Atlas checkout");
      await expect(page.getByTestId("screen-control-banner-stop")).toBeInViewport({ ratio: 0.99 });
      const [cardBox, pillBox] = [await card.boundingBox(), await page.getByTestId("screen-control-pill").boundingBox()];
      expect(pillBox.y >= cardBox.y + cardBox.height || pillBox.y + pillBox.height <= cardBox.y || pillBox.x >= cardBox.x + cardBox.width || pillBox.x + pillBox.width <= cardBox.x, "the pill and the card do not overlap").toBe(true);
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      expect(await auditUi(page, { scope: ".nyds-pill" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-waiting-plan-${viewport.name}-${theme}.png`) });
      await card.getByTestId("screen-control-confirm-approve").click();
      await expect(card).toHaveCount(0);
      expect(server.answers).toEqual([["/api/sessions/links-agent/screen/confirm/confirm-9/answer", { approved: true }]]);
      await expect(page.getByTestId("screen-control-banner")).toContainText("Atlas checkout");
    });

    test(`computer control ${viewport.name} ${theme}: the steps of a small task are shown whole, with a long path`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const path = "/usr/local/Cellar/node@24/24.11.1/libexec/lib/node_modules/corepack/shims/nodewin/very-long-folder-name-without-any-space/bin/node";
      const steps = [
        { do: "click", name: "Add", opensFiles: true, role: "button", place: "bottomLeft" }, { do: "press", key: "Meta+Shift+g" }, { do: "type", text: path }, { do: "press", key: "Enter" }, { do: "click", name: "Open", isInFiles: true },
      ];
      const server = await mockServer(page, { confirm: { id: "confirm-1", kind: "system", summary: "Let Node.js read the shop's backup disk, so that the nightly copy works again", steps } });
      await page.goto(`/e2e/computer-control.html?theme=${theme}`);
      const card = page.getByTestId("screen-control-confirm");
      const task = card.getByTestId("screen-control-task");
      await expect(task.getByRole("listitem")).toHaveText([
        "Click the “Add” button, at the bottom left of the window, which opens a file window", "Press Meta+Shift+g, to enter a path", `Type “${path}”`, "Press Enter", "In the file window, click “Open”",
      ]);
      await expect(card).toContainText("Approves only these steps");
      await expect(card.getByTestId("screen-control-confirm-more")).toHaveCount(0);
      expect(await task.evaluate((node) => [node.scrollHeight - node.clientHeight, node.scrollWidth - node.clientWidth]), "nothing is cut or has to be scrolled").toEqual([0, 0]);
      for (const id of ["approve", "decline"]) await expect(card.getByTestId(`screen-control-confirm-${id}`)).toBeInViewport({ ratio: 1 });
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-task-${viewport.name}-${theme}.png`) });
      await card.getByTestId("screen-control-confirm-approve").click();
      await expect(card).toHaveCount(0);
      expect(server.answers).toEqual([["/api/sessions/atlas-agent/screen/confirm/confirm-1/answer", { approved: true }]]);
    });

    test(`computer control ${viewport.name} ${theme}: a long plan stays compact, opens in place and never hides Approve`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const steps = Array.from({ length: 60 }, (_, index) => `${index + 1}. Open the profile page of the shop's account number ${index + 1} and`);
      const server = await mockServer(page, { confirm: { id: "confirm-1", kind: "plan", summary: steps.join("\n") } });
      await page.goto(`/e2e/computer-control.html?theme=${theme}`);
      const card = page.getByTestId("screen-control-confirm");
      const text = card.getByTestId("screen-control-confirm-text");
      const more = card.getByTestId("screen-control-confirm-more");
      const shoot = (state) => page.screenshot({ path: shotPath(`screen-confirm-${state}-${viewport.name}-${theme}.png`) });
      await expect(card.getByTestId("screen-control-confirm-steps")).toHaveText("60 steps");
      await expect(more).toHaveText("Show more");
      expect((await card.boundingBox()).height).toBeLessThan(viewport.name === "phone" ? 220 : 150);
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      await shoot("collapsed");

      await more.click();
      await expect(more).toHaveText("Show less");
      await expect(more).toHaveAttribute("aria-expanded", "true");
      await expect(text).toContainText("60. Open the profile page");
      for (const id of ["approve", "decline"]) await expect(card.getByTestId(`screen-control-confirm-${id}`)).toBeInViewport({ ratio: 1 });
      expect(await text.evaluate((node) => { node.scrollTop = node.scrollHeight; return node.scrollTop; }), "the plan scrolls inside the card").toBeGreaterThan(0);
      await text.evaluate((node) => { node.scrollTop = 0; });
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      await shoot("expanded");

      await more.click();
      await expect(more).toHaveText("Show more");
      expect((await card.boundingBox()).height).toBeLessThan(viewport.name === "phone" ? 220 : 150);

      // The agent's own short line comes first; the full text is always one tap away.
      server.confirm = { id: "confirm-2", kind: "plan", short: "Follow the shop's 60 suppliers", summary: steps.join("\n") };
      await expect(text).toHaveText("Follow the shop's 60 suppliers");
      const label = card.getByTestId("screen-control-confirm-agent-summary");
      await expect(label).toHaveText("Agent's summary");
      await expect(card.getByTestId("screen-control-confirm-steps")).toHaveText("60 steps");
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      await shoot("summary");
      await more.click();
      await expect(text).toContainText("60. Open the profile page");
      await expect(label).toHaveCount(0);
      await card.getByTestId("screen-control-confirm-decline").click();
      await expect(card).toHaveCount(0);
      expect(server.answers).toEqual([["/api/sessions/atlas-agent/screen/confirm/confirm-2/answer", { approved: false }]]);

      // An irreversible action: its real text even if a summary slips through, and the hint stays while collapsed.
      server.confirm = { id: "confirm-3", kind: "pay", short: "Nothing important", summary: "Pay 24.90 EUR for the yearly plan of the shop with the card ending in 4242, billed today and renewed every year. ".repeat(3) };
      await expect(more).toHaveText("Show more");
      await expect(card.getByTestId("screen-control-confirm-steps")).toHaveCount(0);
      await expect(text).toContainText("Pay 24.90 EUR");
      await expect(card).not.toContainText("Nothing important");
      await expect(label).toHaveCount(0);
      await expect(card.getByTestId("screen-control-confirm-hint")).toContainText("One approval allows one action");
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      await shoot("pay");
    });
  }
}

for (const viewport of VIEWPORTS) {
  test(`computer control ${viewport.name}: while nothing waits the banner is a pill that opens, folds and can be put away`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const active = { sessionId: "atlas-agent", since: 1, name: "Atlas, in charge of creating every YouTube brand account", controller: "agent", ask: null, confirm: null, mode: "autonomous", planApproved: true, pendingStop: null };
    const server = await mockServer(page, { active });
    await page.goto("/e2e/computer-control.html");
    const pill = page.getByTestId("screen-control-pill");
    await expect(pill).toBeVisible();
    await expect(page.getByTestId("screen-control-banner")).toHaveCount(0);
    expect((await pill.boundingBox()).height).toBeLessThan(48);
    await expect(pill.getByTestId("screen-control-banner-stop")).toBeVisible();
    expect(await auditUi(page, { scope: ".nyds-pill" })).toEqual([]);
    await page.screenshot({ path: shotPath(`screen-pill-${viewport.name}.png`) });

    await page.getByTestId("screen-control-pill-open").click();
    await showControls(page);
    await expect(page.getByTestId("screen-control-mode")).toBeVisible();
    if (viewport.name === "phone") await page.keyboard.press("Escape");
    expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
    await page.getByTestId("screen-control-banner-fold").click();
    await page.getByTestId("screen-control-pill-hide").click();
    await expect(pill).toHaveCount(0);
    await page.reload();
    await page.waitForResponse("**/api/screen-control");
    await expect(pill).toHaveCount(0);

    // Needed: in full, though it was put away; folded again, and still away, once answered.
    server.active = { ...active, controller: "user", ask: { id: "ask-1", reason: "Solve the captcha of the sign-up page" } };
    await expect(page.getByTestId("screen-control-banner")).toContainText("Solve the captcha", { timeout: 10_000 });
    server.active = active;
    await expect(page.getByTestId("screen-control-banner")).toHaveCount(0, { timeout: 10_000 });
    await expect(pill).toHaveCount(0);
    // The next turn on the screen starts with its pill.
    server.active = { ...active, since: 2 };
    await expect(pill).toBeVisible({ timeout: 10_000 });
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(() => {
    test.use({ locale: "fr-FR" });
    test(`computer control ${viewport.name}: a request that comes while the Noyau tab is hidden marks the tab, then is answered`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const active = { sessionId: "atlas-agent", since: 1, name: "Atlas", controller: "agent", ask: null, confirm: null, mode: "autonomous", planApproved: true, pendingStop: null };
      const server = await mockServer(page, { active });
      await page.goto("/e2e/computer-control.html");
      await expect(page.getByTestId("screen-control-pill")).toBeVisible();
      await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); });
      const title = await page.title();
      server.active = { ...active, confirm: { id: "confirm-1", kind: "publish", summary: "Publier la photo" } };
      await expect(page).toHaveTitle(`● ${title}`, { timeout: 10_000 });
      const card = page.getByTestId("screen-control-confirm");
      await expect(card).toContainText("Publier la photo");
      expect(await auditUi(page, { scope: ".nyds-request" })).toEqual([]);
      await page.screenshot({ path: shotPath(`screen-hidden-request-${viewport.name}.png`) });
      server.active = active;
      await card.getByTestId("screen-control-confirm-approve").click();
      await expect(page).toHaveTitle(title, { timeout: 10_000 });
      expect(server.answers).toHaveLength(1);
    });
  });
}

// macOS: the card of the helper application, from "not installed" to allowed and removed.
for (const viewport of VIEWPORTS) {
  test(`computer control ${viewport.name}: the macOS helper is installed, allowed and removed from the setting`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockServer(page);
    const calls = [];
    let helper = { installed: false, outdated: false, permissions: null, problem: "", lostAfterUpdate: false };
    const missing = { accessibility: false, screen: false, input: false };
    await page.route("**/api/screen-control", (route) => route.fulfill({ json: { active: null, computer: { available: helper.installed, reason: helper.installed ? null : "macos-helper", message: helper.installed ? "" : "Screen control needs its helper app on this Mac.", enabled: false, requests: [], hasHelperApp: true } } }));
    await page.route("**/api/screen-control/helper**", (route) => {
      const method = route.request().method();
      const permissions = new URL(route.request().url()).pathname.endsWith("/permissions");
      const isReveal = new URL(route.request().url()).pathname.endsWith("/reveal");
      if (method !== "GET") calls.push(permissions ? `permissions:${route.request().postDataJSON().grant}` : isReveal ? "reveal" : method);
      if (method === "POST" && !permissions && !isReveal) helper = { ...helper, installed: true, permissions: missing };
      if (method === "DELETE") helper = { ...helper, installed: false, permissions: null };
      return route.fulfill({ json: method === "GET" ? helper : { ok: true } });
    });
    await page.goto("/e2e/computer-control.html");
    const card = page.getByTestId("screen-helper");
    const shoot = async (name) => {
      expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
      await page.screenshot({ path: shotPath(`computer-control-helper-${name}-${viewport.name}.png`) });
    };
    await expect(card).toContainText("needs a small helper application");
    await shoot("missing");
    await card.getByRole("button", { name: "Install the helper" }).click();
    // The guided set-up opens by itself; closed here to go on with the card.
    await expect(page.getByTestId("computer-setup")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("computer-setup")).toHaveCount(0);
    await expect(card).toContainText("Allow Screen Recording and Accessibility");
    await shoot("allow");
    await card.getByRole("button", { name: "Open the setting: Screen Recording" }).click();
    await card.getByRole("button", { name: "Show in Finder" }).click();
    // The state follows by itself while a permission is missing.
    helper = { ...helper, permissions: { ...missing, screen: true } };
    await expect(card.locator('[data-grant="screen"]')).toContainText("Allowed");
    await expect(card.locator('[data-grant="accessibility"]')).toContainText("Not allowed");
    await shoot("partly");

    helper = { ...helper, outdated: true, lostAfterUpdate: true };
    await card.getByRole("button", { name: "Check again" }).click();
    await expect(card).toContainText("The update removed the permissions");
    await expect(card).toContainText("A newer helper is available");
    await shoot("lost");

    helper = { ...helper, outdated: false, permissions: null, problem: "refused" };
    await card.getByRole("button", { name: "Check again" }).click();
    await expect(card).toContainText("installed as a service");

    helper = { ...helper, problem: "", permissions: { accessibility: true, screen: true, input: true } };
    await card.getByRole("button", { name: "Check again" }).click();
    await expect(card).toContainText("installed and allowed");
    await expect(card.getByRole("button", { name: /^Open the setting/ })).toHaveCount(0);
    // A signed build in the release: offered on a button, never taken by itself.
    helper = { ...helper, signedOffer: true };
    await card.getByRole("button", { name: "Check again" }).click();
    await expect(card).toContainText("this one time");
    await shoot("signed-offer");
    await card.getByRole("button", { name: "Move to the signed version" }).click();
    await expect(page.getByTestId("computer-setup")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("computer-setup")).toHaveCount(0);
    helper = { ...helper, signedOffer: false, signed: true, outdated: true };
    await card.getByRole("button", { name: "Check again" }).click();
    await expect(card.getByRole("button", { name: "Move to the signed version" })).toHaveCount(0);
    await expect(card).toContainText("It keeps its permissions when updated");

    await card.getByRole("button", { name: "Remove the helper" }).click();
    await expect(card).toContainText("needs a small helper application");
    expect(calls).toEqual(["POST", "permissions:screen", "reveal", "POST", "DELETE"]);
  });
}

for (const [width, height] of [[1280, 800], [390, 844], [360, 740]]) for (const theme of ["noyau", "light"]) {
  test(`computer control ${width} px ${theme}: the opened banner is one line, and once folded it stays folded`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const active = { sessionId: "atlas-agent", since: 1, name: "Atlas, in charge of creating every YouTube brand account", controller: "agent", ask: null, confirm: null, mode: "supervised", planApproved: true, pendingStop: null };
    const server = await mockServer(page, { active });
    await page.goto(`/e2e/computer-control.html?theme=${theme}${width === 390 ? "&slot=1" : ""}`);
    const pill = page.getByTestId("screen-control-pill");
    const banner = page.getByTestId("screen-control-banner");
    const stop = page.getByTestId("screen-control-banner-stop");
    const isPhone = width < 640;
    const shoot = (name) => page.screenshot({ path: shotPath(`banner-line-${name}-${width}-${theme}.png`) });
    const isOnOneLine = async () => {
      const box = await banner.boundingBox();
      expect(box.height).toBeLessThan(48);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await expect(stop).toBeInViewport({ ratio: 0.99 });
      if (isPhone) { const target = await stop.boundingBox(); expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44); }
      expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
    };
    await expect(pill).toBeVisible();
    if (isPhone) { const target = await stop.boundingBox(); expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44); }
    expect(await auditUi(page, { scope: ".nyds-pill" })).toEqual([]);
    await shoot("folded");
    await page.getByTestId("screen-control-pill-open").click();
    await isOnOneLine();
    await shoot("open");
    const fold = page.getByRole("button", { name: "Fold", exact: true });
    await expect(fold).toHaveAttribute("title", "Fold");
    server.active = { ...active, pendingStop: { label: "click “Create the account” in Google Chrome", untilMs: Date.now() + 3000 } };
    await expect(banner.getByTestId("screen-control-next")).toContainText("click “Create", { timeout: 10_000 });
    await isOnOneLine();
    await shoot("next");
    if (isPhone) {
      await showControls(page);
      expect(await auditUi(page, { scope: ".nyds-strip-menu" })).toEqual([]);
      await expect(page.getByTestId("screen-control-banner-control")).toBeInViewport({ ratio: 0.99 });
      await shoot("menu");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("screen-control-banner-menu")).toHaveCount(0);
    }
    await fold.click();
    await expect(pill).toBeVisible();

    // Another action, a change of mode, then the agent's next turn on the screen: still the pill.
    // Coming back to the tab reads the state at once: no wait for the next poll.
    const readNow = async () => { const reply = page.waitForResponse("**/api/screen-control"); await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await reply; };
    const refreshed = async (next) => { server.active = next; await readNow(); await readNow(); await expect(pill).toBeVisible(); await expect(banner).toHaveCount(0); };
    await refreshed({ ...active, pendingStop: { label: "type the name", untilMs: Date.now() + 3000 } });
    await refreshed({ ...active, mode: "autonomous", planApproved: false });
    await refreshed({ ...active, since: 2 });
    // What needs the person still shows in full, with no way to fold it, and leaves the pill behind it.
    server.active = { ...active, since: 2, controller: "user", ask: { id: "ask-1", reason: "Solve the captcha of the sign-up page" } };
    await expect(banner).toContainText("Solve the captcha", { timeout: 10_000 });
    await expect(fold).toHaveCount(0);
    await expect(banner.getByTestId("screen-control-banner-open")).toHaveText("Watch");
    expect(await auditUi(page, { scope: ".nyds-banner" })).toEqual([]);
    await shoot("needed");
    await refreshed({ ...active, since: 2 });
  });
}
