// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Permanent Noyau agent (Settings switch) and the terms-of-service warning for automatic switching, on an isolated server.
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

async function open(browser, url, viewport = { width: 1280, height: 800 }, theme = "noyau") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  await seedStorage(context, { theme });
  const page = await context.newPage();
  await page.goto(`${noyau.url}${url}`);
  return { context, page };
}

test("Noyau agent: permanent by default, can be disabled", async ({ browser }) => {
  const { context } = await open(browser, "/");
  const repo = path.resolve(".");
  const created = await noyau.api(context, "POST", "/api/sessions", { name: "Noyau", assistant: "claude", cwd: repo });
  const id = created.session?.id || created.id;
  const project = await noyau.api(context, "POST", "/api/projects", { name: "Ailleurs", cwd: noyau.directory });
  const projectId = project.project?.id || project.id;
  // Re-enabling picks the first agent opened on Noyau's folder.
  await noyau.api(context, "PUT", "/api/config/core-agent", { enabled: false });
  let state = await noyau.api(context, "PUT", "/api/config/core-agent", { enabled: true });
  expect(state).toMatchObject({ enabled: true, agent: { id } });
  await expect(noyau.api(context, "PATCH", `/api/sessions/${id}`, { projectId })).rejects.toThrow(/400|500|reste sur son projet/);
  await expect(noyau.api(context, "POST", `/api/sessions/${id}/archive`, {})).rejects.toThrow();
  state = await noyau.api(context, "PUT", "/api/config/core-agent", { enabled: false });
  expect(state).toMatchObject({ enabled: false, agent: null });
  await noyau.api(context, "PATCH", `/api/sessions/${id}`, { projectId });
  await noyau.api(context, "PUT", "/api/config/core-agent", { enabled: true });
  await context.close();
});

for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`settings and install: terms warning, ${label}, ${theme}`, async ({ browser }) => {
      const { context, page } = await open(browser, "/?view=settings&section=agents", viewport, theme);
      const core = page.locator("article", { hasText: "Agent Noyau permanent" });
      await expect(core).toBeVisible({ timeout: 30_000 });
      await expect(core.getByRole("switch", { name: "Agent Noyau permanent" })).toHaveAttribute("aria-checked", "true");
      expect(await auditUi(page, { scope: "#reglages-agents" })).toEqual([]);

      await page.goto(`${noyau.url}/?view=settings&section=moteurs`);
      const terms = page.locator("#abonnements .nysub-terms");
      await expect(terms).toContainText("Peut enfreindre les conditions des fournisseurs");
      expect(await auditUi(page, { scope: "#abonnements" })).toEqual([]);
      // Full warning one tap away, behind the line's "i".
      await terms.getByRole("button", { name: "Conditions d'utilisation" }).click();
      await expect(page.getByRole("tooltip")).toContainText("ta seule responsabilité");

      await page.goto(`${noyau.url}/?view=setup`);
      await page.locator(".setup-guide nav button, nav.setup-steps button").filter({ hasText: "Comptes" }).first().click({ timeout: 30_000 });
      const step = page.locator(".nysub-setup");
      // The setup guide folds the quota choice under its title: open it first.
      await step.locator("summary").click();
      await expect(step.locator(".nysub-terms")).toContainText("ta seule responsabilité");
      await step.getByRole("radio", { name: /Désactivée/ }).click();
      await expect(step.getByRole("radio", { name: /Désactivée/ })).toHaveAttribute("aria-checked", "true");
      expect((await noyau.api(context, "GET", "/api/subscriptions")).autoSwitch).toBe("off");
      await step.getByRole("radio", { name: /Autre compte du même moteur/ }).click();
      await expect(step.getByRole("radio", { name: /Autre compte du même moteur/ })).toHaveAttribute("aria-checked", "true");
      expect(await auditUi(page, { scope: ".nysub-setup" })).toEqual([]);
      await context.close();
    });
  }
}
