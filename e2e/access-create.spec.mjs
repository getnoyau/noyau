// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { runView, validatePlaybook } from "../packages/shared/playbook-plan.js";
import { ACCESS_SERVICES, publicService } from "../packages/shared/access-services.js";
import { auditUi } from "./ui-audit.mjs";
import { onPageError } from "./helpers/page-errors.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// "Create it for me" in a playbook's access session and in the window a plugin opens: every state, on a mocked API.
test.use({ serviceWorkers: "block", locale: "en-US", actionTimeout: 8_000 });
test.describe.configure({ mode: "parallel" });

const BOOK = validatePlaybook(JSON.parse(fs.readFileSync(new URL("../playbooks/x-account.json", import.meta.url), "utf8")), "x-account");
const VIEWS = [{ tag: "desktop", width: 1280, height: 860 }, { tag: "phone", width: 390, height: 844 }];
const SETUPS = "/api/projects/shop/access-setups";

const CONFIRMED = { items: ["zernio"], accounts: { zernio: "" } };
async function mockServer(page, { browsers = { computer: true, chrome: false, missing: null }, unlocked = true } = {}) {
  const server = { browsers, unlocked, setup: null, present: false, calls: [], refuse: null, stored: null, refusedKey: null, plugins: [] };
  const setupOf = (status, error = null) => ({ id: "acs-1", service: "zernio", status, error, label: null, agentId: "agent-1", origins: [], updatedAt: 1 });
  server.to = (status, error) => { server.setup = setupOf(status, error); };
  const run = () => ({ id: "run-1", playbookId: BOOK.id, projectId: "shop", status: "active", settings: {}, gates: {}, steps: {}, access: server.present ? { zernio: { present: true, ok: true, label: "Zernio" } } : {}, created: [], agentIds: {}, startedAt: 1, updatedAt: 7, launchedAt: null, quizAt: 3 });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (method !== "GET") server.calls.push({ method, pathname, body: request.postDataJSON?.() || null });
    if (pathname === "/api/projects/shop/playbooks") return json({ runs: [runView(BOOK, run())] });
    if (pathname === "/api/projects/shop/playbooks/run-1") return json(runView(BOOK, run()));
    if (pathname === "/api/projects/shop/vault/status") return json({ initialized: true, unlocked: server.unlocked });
    if (pathname === "/api/projects/shop/vault/unlock") { server.unlocked = true; return json({ token: "vault-token" }); }
    if (pathname === SETUPS && method === "GET") {
      const services = Object.values(ACCESS_SERVICES).map((service) => ({ ...publicService(service), ...(server.stored && service.id === "zernio" ? { isStored: true, storedEntry: server.stored } : {}) }));
      return json({ services, known: server.known, setups: server.setup ? [server.setup] : [], browsers: server.browsers, vaultLocked: !server.unlocked });
    }
    if (pathname === "/api/plugins/contributions") return json({ plugins: server.plugins });
    if (pathname === SETUPS) {
      const body = request.postDataJSON();
      if (body.use === "vault") {
        if (server.refusedKey) return json({ error: server.refusedKey, code: "key-refused" }, 409);
        server.present = true;
        server.to("connected");
        server.setup.origins = [body.plugin ? { kind: "plugin", plugin: body.plugin } : { kind: "playbook", run: body.run }];
        return json({ setup: server.setup });
      }
      if (server.refuse) return json({ error: server.refuse }, 502);
      server.to("working");
      server.setup.service = body.service;
      return json({ setup: server.setup });
    }
    if (pathname === `${SETUPS}/acs-1/check`) { server.present = true; server.to("connected"); return json({ setup: server.setup }); }
    if (pathname === `${SETUPS}/acs-1`) { server.to("cancelled"); return json({ setup: server.setup }); }
    if (pathname === "/api/playbooks") return json({ playbooks: [] });
    if (pathname === "/api/projects/shop/todo-founder") return json({ items: [] });
    return json({});
  });
  return server;
}

for (const { tag, ...viewport } of VIEWS.slice(0, 1)) for (const theme of ["noyau"]) test.describe(`${tag} ${theme}`, () => {
  test.use({ viewport, isMobile: tag === "phone", hasTouch: tag === "phone" });

  const look = async (page, name, scope) => {
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`access-${name}-${tag}-${theme}.png`) });
    expect(await auditUi(page, { scope }), name).toEqual([]);
  };

  test(`playbook ${tag} ${theme}: the agent creates the key, or the founder pastes one`, async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const server = await mockServer(page, { unlocked: false });
    await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=run-1`);
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Access/ }).click();
    await page.locator(".vault-lock input[type=password]").first().fill("correct horse battery");
    await page.locator(".vault-lock button[type=submit]").click();
    const card = page.getByTestId("access-create");
    const way = page.locator(".pb-access-way");
    await expect(card).toHaveAttribute("data-status", "idle");
    await expect(page.locator(".pb-access-form")).toHaveCount(0);
    await look(page, "playbook-idle", ".pb-access");

    // Pasting a key stays one click away.
    await way.getByText("I have a key").click();
    await expect(page.locator(".pb-access-form input[type=password]")).toBeVisible();
    await expect(card).toHaveCount(0);
    await look(page, "playbook-paste", ".pb-access");
    await way.getByText("Create it for me").click();

    await card.getByRole("button", { name: "Create it for me" }).click();
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toHaveAttribute("data-status", "working");
    expect(server.calls.at(-1)).toEqual({ method: "POST", pathname: SETUPS, body: { service: "zernio", run: "run-1", access: "zernio", confirmed: CONFIRMED, founderLanguage: "en" } });
    await look(page, "playbook-working", ".pb-access");

    server.to("failed", "Zernio asked for a payment card.");
    await expect(card).toContainText("Zernio asked for a payment card.");
    await look(page, "playbook-failed", ".pb-access");
    await card.getByRole("button", { name: "Try again" }).click();
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toHaveAttribute("data-status", "working");

    server.present = true;
    server.to("connected");
    await expect(card).toHaveAttribute("data-status", "connected");
    await expect(page.locator(".pb-access-steps button").first()).toHaveClass(/\bok\b/);
    await look(page, "playbook-connected", ".pb-access");
    expect(errors).toEqual([]);
  });
});
