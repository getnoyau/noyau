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
const OFF = { code: "screenOff", action: "computer", message: "Computer control is turned off: turn it on first." };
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

for (const { tag, ...viewport } of VIEWS) for (const theme of ["noyau", "light"]) test.describe(`${tag} ${theme}`, () => {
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

  test(`plugin window ${tag} ${theme}: vault, computer not ready, stop and the locked vault at the end`, async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const server = await mockServer(page, { browsers: { computer: false, chrome: false, missing: OFF }, unlocked: false });
    await page.goto(`/e2e/access-create.html?theme=${theme}`);
    const dialog = page.getByRole("dialog");
    const card = dialog.getByTestId("access-create");
    await expect(dialog).toContainText("For Social, project Shop");
    const unlock = async () => {
      await dialog.locator(".vault-lock input[type=password]").first().fill("correct horse battery");
      await dialog.locator(".vault-lock button[type=submit]").click();
    };
    await expect(dialog.locator(".vault-lock")).toBeVisible();
    await look(page, "plugin-locked", "[role=dialog]");
    await unlock();

    const create = card.getByRole("button", { name: "Create it for me" });
    await expect(card).toContainText("This computer is not ready yet");
    await expect(card).toContainText("Computer control is turned off.");
    await expect(card).not.toContainText("Your Chrome");
    await expect(card.getByRole("button", { name: "Set up computer control" })).toBeVisible();
    await expect(create).toBeDisabled();
    const banner = await card.locator(".nykey-browsers").evaluate((row) => ({ row: row.getBoundingClientRect().width, card: row.closest(".nykey").getBoundingClientRect().width }));
    expect(banner.row, "the text and the buttons take the width of the window").toBeGreaterThan(banner.card * 0.7);
    await look(page, "plugin-computer-off", "[role=dialog]");
    await card.getByRole("button", { name: /isolated/i }).click();
    server.refuse = "Zernio does not answer. Try again later.";
    await create.click();
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toContainText("Zernio does not answer.");
    server.refuse = null;
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toHaveAttribute("data-status", "working");
    expect(server.calls.at(-1).body).toEqual({ service: "zernio", plugin: "social", connection: "zernio", confirmed: CONFIRMED, browser: "chromium", founderLanguage: "en" });

    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveAttribute("data-status", "cancelled");
    await create.click();
    await card.getByRole("button", { name: "I have all this, start" }).click();
    await expect(card).toHaveAttribute("data-status", "working");

    // The vault locked itself while the agent worked: unlocking it finishes the work.
    server.unlocked = false;
    server.to("vault-locked");
    await expect(card).toHaveAttribute("data-status", "vault-locked");
    await expect(dialog.locator(".vault-lock")).toBeVisible();
    await look(page, "plugin-vault-locked", "[role=dialog]");
    await unlock();
    await expect(card).toHaveAttribute("data-status", "connected");
    await look(page, "plugin-connected", "[role=dialog]");
    await dialog.getByRole("button", { name: "Close" }).last().click();
    expect((await page.evaluate(() => window.closedWith)).status).toBe("connected");
    expect(errors).toEqual([]);
  });

  test(`plugin window ${tag} ${theme}: the prerequisites are confirmed first, and a missing one starts nothing`, async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const server = await mockServer(page);
    server.known = { instagram: "@atlas" };
    await page.goto(`/e2e/access-create.html?theme=${theme}&service=instagram&name=Instagram`);
    const card = page.getByTestId("access-create");
    const step = card.getByTestId("access-before");
    await card.getByRole("button", { name: "Create it for me" }).click();
    for (const item of ACCESS_SERVICES.instagram.before) await expect(step).toContainText(item.need.en);
    await expect(card.getByTestId("access-account-instagram").locator("input")).toHaveValue("@atlas");
    await expect(card.getByTestId("access-account-facebook").locator("input")).toHaveCount(0);
    await look(page, "plugin-before", "[role=dialog]");

    await step.getByRole("button", { name: "I miss one" }).click();
    const help = card.getByTestId("access-before-missing");
    await expect(help).toContainText(ACCESS_SERVICES.instagram.before[1].how.en);
    await expect(help.getByRole("link", { name: "Official page" })).toHaveCount(ACCESS_SERVICES.instagram.before.length);
    await look(page, "plugin-before-missing", "[role=dialog]");
    await help.getByRole("button", { name: "Back" }).click();
    expect(server.calls).toEqual([]);

    // A named account needs its name.
    const facebook = card.getByTestId("access-account-facebook");
    await facebook.getByRole("radio", { name: "This one" }).click();
    const start = step.getByRole("button", { name: "I have all this, start" });
    await expect(start).toBeDisabled();
    await facebook.locator("input").fill("Alex Martin");
    // No right is preselected: nothing starts before one is picked.
    const choice = card.getByTestId("access-choice");
    await expect(choice.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(start).toBeDisabled();
    await choice.getByRole("radio", { name: /Figures and automatic posts/ }).check();
    await look(page, "plugin-before-choice", "[role=dialog]");
    await start.click();
    await expect(card).toHaveAttribute("data-status", "working");
    expect(server.calls.at(-1).body.confirmed).toEqual({ items: ["facebook", "instagram", "portfolio", "allow"], accounts: { facebook: "Alex Martin", instagram: "@atlas" }, use: "posts" });

    server.setup = { ...server.setup, service: "instagram", screenOff: "agent" };
    await page.evaluate(() => window.addEventListener("noyau:edit-agent", (event) => { window.editedAgent = event.detail.sessionId; }));
    await expect(card).toContainText("Computer control is off for this agent");
    await look(page, "plugin-screen-off", "[role=dialog]");
    await card.getByRole("button", { name: "Open the agent's settings" }).click();
    expect(await page.evaluate(() => window.editedAgent)).toBe("agent-1");

    server.setup = { ...server.setup, status: "connected", screenOff: undefined, publishes: true };
    await expect(card).toContainText("its Meta app was not seen Live");
    await look(page, "plugin-publishes-not-live", "[role=dialog]");
    expect(errors).toEqual([]);
  });

  test(`plugin window ${tag} ${theme}: what the founder must know first is said before the start`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    await mockServer(page);
    for (const { id, name, note } of Object.values(ACCESS_SERVICES).filter((service) => service.note)) {
      await page.goto(`/e2e/access-create.html?theme=${theme}&service=${id}&name=${name}`);
      await expect(page.locator(".nykey-about:not([data-testid])")).toHaveText(note.en);
      await expect(page.getByRole("button", { name: "Create it for me" })).toBeEnabled();
      await look(page, `plugin-note-${id}`, "[role=dialog]");
    }
  });

  test(`plugin window ${tag} ${theme}: no company page yet, the window says so and opens the playbook that creates it`, async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); window.addEventListener("noyau:open-playbook", (event) => { window.openedPlaybook = event.detail.id; }); });
    const server = await mockServer(page);
    const { needs } = ACCESS_SERVICES.linkedin;
    server.setup = { id: "acs-1", service: "linkedin", status: "failed", isMissing: true, error: needs.missing.en, label: null, agentId: "agent-1", origins: [], updatedAt: 1 };
    await page.goto(`/e2e/access-create.html?theme=${theme}&service=linkedin&name=LinkedIn`);
    await expect(page.getByTestId("access-create")).toContainText(needs.missing.en);
    await look(page, "plugin-missing-linkedin", "[role=dialog]");
    await page.getByRole("button", { name: "Open the playbook" }).click();
    expect(await page.evaluate(() => window.openedPlaybook)).toBe("linkedin-page");
    await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  test(`plugin window ${tag} ${theme}: in French, which browser is used is said before the start`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
    const server = await mockServer(page);
    const card = page.getByTestId("access-create");
    const create = card.getByRole("button", { name: "Créer à ma place" });
    const states = [
      ["computer", { computer: true, chrome: true, missing: null }, "L'agent utilise l'écran de cet ordinateur"],
      ["extension", { computer: false, chrome: true, missing: OFF }, "Le contrôle de l'ordinateur est désactivé."],
      ["off", { computer: false, chrome: false, missing: OFF }, "Cet ordinateur n'est pas encore prêt"],
      ["helper", { computer: false, chrome: false, missing: { code: "screenHelper", action: "computer", message: "-" } }, "Il manque l'application Noyau Screen Helper."],
      ["server", { computer: false, chrome: false, missing: { code: "screenUnavailable", action: null, message: "-" } }, "Il manque à cet ordinateur"],
    ];
    for (const [name, browsers, text] of states) {
      server.browsers = browsers;
      await page.goto(`/e2e/access-create.html?theme=${theme}`);
      await expect(card).toContainText(text);
      await expect(create).toBeEnabled({ enabled: browsers.computer || browsers.chrome });
      await expect(card.getByRole("button", { name: "Configurer le contrôle de l'ordinateur" })).toHaveCount(!browsers.computer && browsers.missing?.action ? 1 : 0);
      await look(page, `plugin-fr-${name}`, "[role=dialog]");
    }
  });

  test(`plugin window ${tag} ${theme}: the key the vault holds comes first, and a refused one leads to a new one`, async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const server = await mockServer(page, { browsers: { computer: false, chrome: false, missing: OFF } });
    server.stored = "Zernio";
    await page.goto(`/e2e/access-create.html?theme=${theme}`);
    const card = page.getByTestId("access-create");
    const use = card.getByRole("button", { name: "Use the key in the vault" });
    const fresh = card.getByRole("button", { name: "Create a new one" });
    await expect(card.getByTestId("access-create-stored")).toContainText("Zernio");
    await expect(use).toBeEnabled();
    await expect(fresh).toBeDisabled();
    await look(page, "plugin-stored", "[role=dialog]");
    server.refusedKey = "The key in the vault does not work: HTTP 401";
    await use.click();
    await expect(card).toContainText("The key in the vault was refused");
    await expect(use).toHaveCount(0);
    await look(page, "plugin-stored-refused", "[role=dialog]");
    server.refusedKey = null;
    await page.reload();
    await use.click();
    await expect(card).toHaveAttribute("data-status", "connected");
    expect(server.calls.at(-1).body).toEqual({ service: "zernio", plugin: "social", connection: "zernio", use: "vault", founderLanguage: "en" });
    expect(errors).toEqual([]);
  });

  test(`playbook ${tag} ${theme}: a connected key is offered to the plugin that takes it too, on one tap`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const server = await mockServer(page);
    server.plugins = [{ id: "social", name: "Social", connections: [{ id: "zernio", create: "zernio", title: "Zernio" }] }, { id: "other", name: "Other" }];
    server.stored = "Zernio";
    server.to("connected");
    server.present = true;
    await page.goto(`/e2e/playbook-run.html?theme=${theme}&run=run-1`);
    await page.locator(".pb-tabs").getByRole("tab", { name: /^Access/ }).click();
    await page.locator(".vault-lock input[type=password]").first().fill("correct horse battery");
    await page.locator(".vault-lock button[type=submit]").click();
    // A verified key opens on "I have a key": the offer is there as well as in the creation window.
    const access = page.locator(".pb-access");
    const share = access.getByRole("button", { name: "Also use it in Social" });
    await expect(share).toBeVisible();
    await look(page, "playbook-also-use-verified", ".pb-access");
    await page.getByRole("radiogroup", { name: "How to get the key" }).getByText("Create it for me").click();
    await expect(page.getByTestId("access-create")).toHaveAttribute("data-status", "connected");
    expect(server.calls.filter((call) => call.pathname === SETUPS)).toEqual([]);
    await look(page, "playbook-also-use", ".pb-access");
    await share.click();
    await expect(share).toHaveCount(0);
    expect(server.calls.at(-1).body).toEqual({ service: "zernio", plugin: "social", connection: "zernio", use: "vault", founderLanguage: "en" });
  });
});
