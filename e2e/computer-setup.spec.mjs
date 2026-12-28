// SPDX-License-Identifier: AGPL-3.0-only
// The guided set-up of computer control on a Mac, with a fake helper: each permission is given in turn, in French.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];

async function fakeMac(page) {
  const mac = {
    enabled: false, allAgents: false, requests: [], calls: [], installs: [], captureFails: true,
    helper: { installed: false, outdated: false, permissions: null, problem: "", lostAfterUpdate: false, job: null, service: { reason: "option-missing", why: "", canRepair: true, upgrade: null } },
  };
  const need = () => {
    const { helper } = mac;
    if (helper.service.reason) return "service";
    if (!helper.installed || helper.job?.state === "running") return "helper";
    if (!helper.permissions.screen) return "screen-recording";
    return helper.permissions.accessibility ? null : "accessibility";
  };
  mac.give = (grant) => { mac.helper.permissions = { ...mac.helper.permissions, [grant]: true }; };
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/screen-control") {
      const missing = need();
      const isWanted = mac.enabled || mac.helper.installed || mac.requests.length > 0;
      return json({ active: null, computer: { available: mac.helper.installed, reason: mac.helper.installed ? null : "macos-helper", message: "English words of the server", enabled: mac.enabled, allAgents: mac.allAgents, defaultMode: "supervised", requests: mac.requests.map((item) => ({ ...item, ...(missing ? { need: missing } : {}) })), hasHelperApp: true, ...(missing && isWanted ? { need: missing } : {}) } });
    }
    if (method !== "GET") mac.calls.push(`${method} ${pathname.replace("/api/screen-control/", "")}${pathname.endsWith("/permissions") ? ` ${request.postDataJSON().grant}` : ""}`);
    if (pathname === "/api/screen-control/helper/service") { mac.helper.service = { ...mac.helper.service, reason: "" }; return json({ ok: true }); }
    if (pathname === "/api/screen-control/helper" && method === "GET") return json(mac.helper);
    if (pathname === "/api/screen-control/helper" && method === "POST") {
      // The build lasts until the test lets it end, first in failure, then in success.
      mac.helper.job = { action: "install", state: "running", stage: "building", code: "" };
      const failure = await new Promise((resolve) => { mac.installs.push(resolve); });
      mac.helper.job = { ...mac.helper.job, state: failure ? "failed" : "done", code: failure || "" };
      if (failure) return json({ error: "Install the Xcode command line tools", code: failure }, 500);
      Object.assign(mac.helper, { installed: true, permissions: { screen: false, accessibility: false, input: false } });
      return json({ isRebuilt: true });
    }
    if (pathname === "/api/screen-control/helper/check") {
      if (mac.captureFails) { mac.captureFails = false; return json({ error: "The screen could not be captured: empty", code: "screen-helper-capture-failed" }, 409); }
      return json({ ok: true });
    }
    if (pathname === "/api/screen-control/enabled") { mac.enabled = request.postDataJSON().enabled; return json({ enabled: mac.enabled }); }
    if (pathname === "/api/screen-control/all-agents") { mac.allAgents = request.postDataJSON().enabled; return json({ allAgents: mac.allAgents }); }
    return json({ ok: true });
  });
  return mac;
}

for (const viewport of VIEWPORTS) {
  test(`computer set-up ${viewport.name}: one step at a time, from nothing to ready`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const mac = await fakeMac(page);
    mac.requests = [{ id: "enable-1", sessionId: "atlas-agent", name: "Atlas checkout" }];
    await page.goto("/e2e/computer-control.html");
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shoot = async (name, scope) => {
      // The pointer left on a button by the last click would be audited in its hover state.
      await page.mouse.move(0, 0);
      // A button that has just been enabled, or left by the pointer, fades to its colours: audited in between, its contrast
      // is whatever the fade had reached. The progress bar never ends and is not waited for.
      await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect.getTiming().iterations === Infinity));
      await page.screenshot({ path: shotPath(`computer-setup-${name}-${viewport.name}.png`), fullPage: !scope.includes("modal") });
      expect(await auditUi(page, { scope })).toEqual([]);
    };

    // Someone is waiting: said once, in the popup and in the conversation, with what is missing.
    const popup = page.getByTestId("computer-setup-popup");
    await expect(popup).toContainText("Atlas checkout attend pour utiliser cet ordinateur");
    await expect(popup).toContainText("mise à jour du service Noyau");
    await expect(page.getByTestId("computer-setup-card")).toContainText("Terminer la configuration");
    await expect(page.getByTestId("computer-control-setting")).not.toContainText("English words");
    const allAgents = page.getByTestId("computer-control-all-agents");
    await expect(allAgents.getByRole("switch")).toBeDisabled();
    await expect(allAgents).toContainText("Termine d'abord la configuration");
    await shoot("asked", ".settings-list");
    await shoot("popup", ".nyds-request");

    await popup.getByTestId("computer-setup-finish").click();
    const setup = page.getByTestId("computer-setup");
    const dialog = page.getByRole("dialog");
    await expect(popup).toHaveCount(0);
    await expect(setup).toHaveAttribute("data-step", "service");
    await shoot("1-service", ".ny-modal-layer");
    await dialog.getByRole("button", { name: "Mettre à jour le service" }).click();

    await expect(setup).toHaveAttribute("data-step", "helper");
    await dialog.getByRole("button", { name: "Installer l'application" }).click();
    await expect(setup).toContainText("Construction de l'application");
    await expect(setup.getByRole("progressbar")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Installer l'application" })).toBeDisabled();
    await shoot("2-building", ".ny-modal-layer");
    mac.installs.shift()("screen-helper-needs-tools");
    await expect(setup.getByRole("alert")).toContainText("xcode-select --install");
    await shoot("3-failed", ".ny-modal-layer");

    // Closed and opened again: the same step.
    await page.keyboard.press("Escape");
    await expect(setup).toHaveCount(0);
    await page.getByTestId("computer-setup-missing").getByRole("button", { name: "Terminer la configuration" }).click();
    await expect(setup).toHaveAttribute("data-step", "helper");
    await dialog.getByRole("button", { name: "Installer l'application" }).click();
    await expect.poll(() => mac.installs.length).toBe(1);
    mac.installs.shift()();

    for (const [step, grant, shot] of [["screen-recording", "screen", "4-screen"], ["accessibility", "accessibility", "5-accessibility"]]) {
      await expect(setup).toHaveAttribute("data-step", step);
      await dialog.getByRole("button", { name: "Autoriser" }).click();
      await expect(setup).toContainText("l'étape se coche toute seule");
      await shoot(shot, ".ny-modal-layer");
      mac.give(grant);
    }
    await expect(setup).toHaveAttribute("data-step", "input");
    await dialog.getByRole("button", { name: "Passer" }).click();
    await expect(setup).toHaveAttribute("data-step", "switch");
    await dialog.getByRole("button", { name: "Activer" }).click();
    await expect(setup).toHaveAttribute("data-step", "all-agents");
    await shoot("6-all-agents", ".ny-modal-layer");
    await dialog.getByRole("button", { name: "Autoriser tous mes agents" }).click();

    await expect(setup).toHaveAttribute("data-step", "check");
    await expect(setup.getByRole("alert")).toContainText("L'écran n'a pas pu être capturé");
    await dialog.getByRole("button", { name: "Vérifier à nouveau" }).click();
    await expect(setup).toContainText("Prêt. Tes agents peuvent utiliser cet ordinateur.");
    await shoot("7-ready", ".ny-modal-layer");
    await dialog.getByRole("button", { name: "Terminé" }).click();
    await expect(page.getByTestId("computer-setup-missing")).toHaveCount(0);
    await expect(page.getByTestId("computer-setup-card")).toHaveCount(0);
    expect(mac.calls).toEqual(["POST helper/service", "POST helper", "POST helper", "POST helper/permissions screen", "POST helper/permissions accessibility", "PUT enabled", "PUT all-agents", "POST helper/check", "POST helper/check"]);
    expect(errors).toEqual([]);

    // A permission withdrawn later is said again, the same way.
    mac.helper.permissions = { screen: false, accessibility: true, input: false };
    await expect(page.getByTestId("computer-setup-missing")).toContainText("enregistrement de l'écran", { timeout: 15_000 });
  });

  test(`computer set-up ${viewport.name}: nothing is said to someone who never wanted it`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await fakeMac(page);
    await page.goto("/e2e/computer-control.html");
    await expect(page.getByTestId("screen-helper")).toBeVisible();
    await expect(page.getByTestId("computer-setup-missing")).toHaveCount(0);
    await expect(page.getByTestId("computer-setup-popup")).toHaveCount(0);
    await expect(page.getByTestId("computer-control-setting").getByRole("switch")).toBeDisabled();
  });
}
