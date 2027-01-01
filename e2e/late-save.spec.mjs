// SPDX-License-Identifier: AGPL-3.0-only
// The founder opens something else before a save is answered: what they opened stays, and a refused save loses nothing.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { mockApi, reply } from "./helpers/api-mock.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US", actionTimeout: 8_000 });
test.describe.configure({ mode: "parallel" });
test.beforeEach(({ page }) => seedStorage(page, { lang: "en" }));

/** One answer kept back: `arrived` resolves once the request is there, `release()` lets it be answered. */
function heldAnswer() {
  let release, arrive;
  const held = new Promise((resolve) => { release = resolve; });
  const arrived = new Promise((resolve) => { arrive = resolve; });
  return { arrived, release, wait: () => { arrive(); return held; } };
}

const SECRET = "made-up-Value-42";
const vaultEntry = (id, service, secrets) => ({ id, service, username: `${id}@example.com`, url: `https://${id}.example.com`, notes: `Notes of ${service}`, secrets: secrets.map((name) => ({ name, filled: true })), files: [] });

/** The project's vault with two made-up entries: GitHub (password) and Stripe (api key, webhook). */
async function openVault(page, { save = heldAnswer(), refusal = null } = {}) {
  const entries = [vaultEntry("e1", "GitHub", ["password"]), vaultEntry("e2", "Stripe", ["api key", "webhook"])];
  const base = "/api/projects/p1/vault";
  const seen = { reads: 0, sent: [] };
  await mockApi(page, { projects: [{ id: "p1", name: "Noyau", cwd: "/test" }], respond: async (path, route) => {
    if (path === "/api/todos") return { todos: [] };
    if (path === `${base}/status`) return { initialized: true, unlocked: true, idleMs: 900_000, lockAt: new Date(Date.now() + 900_000).toISOString() };
    if (path === `${base}/entries` && route.request().method() === "POST") {
      seen.sent.push(route.request().postDataJSON());
      await save.wait();
      return refusal ? reply(refusal.status, { error: refusal.error }) : { id: seen.sent.at(-1).id };
    }
    if (path === `${base}/entries`) { seen.reads += 1; return { entries }; }
    return undefined;
  } });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Noyau" }).click();
  await page.getByRole("button", { name: "Vault" }).click();
  const form = page.locator(".vault-view form");
  return {
    form, seen,
    edit: (service) => page.locator(".vault-card", { hasText: service }).getByRole("button", { name: "Edit", exact: true }).click(),
    submit: () => form.getByRole("button", { name: "Save", exact: true }).click(),
  };
}

test("vault: the entry opened during a save stays open, with its own values", async ({ page }) => {
  const save = heldAnswer();
  const { form, seen, edit, submit } = await openVault(page, { save });
  await edit("GitHub");
  await submit();
  await save.arrived;
  await edit("Stripe");
  const readsBefore = seen.reads;
  save.release();
  await expect.poll(() => seen.reads).toBeGreaterThan(readsBefore);
  await expect(form.locator("input").first()).toHaveValue("Stripe");
});

test("vault: an entry opened over another one is saved with its own values only", async ({ page }) => {
  const save = heldAnswer();
  save.release();
  const { form, seen, edit, submit } = await openVault(page, { save });
  await edit("GitHub");
  await form.locator(".vault-secret-input").fill(SECRET);
  await edit("Stripe");
  await submit();
  await expect.poll(() => seen.sent.length).toBe(1);
  expect(seen.sent[0]).toEqual({ id: "e2", service: "Stripe", username: "e2@example.com", url: "https://e2.example.com", notes: "Notes of Stripe", values: { "api key": "", webhook: "" }, remove: [], files: [], removeFiles: [] });
});

for (const { tag, width } of [{ tag: "desktop", width: 1280 }]) test(`vault: a save refused after opening another entry names it, without its value, ${tag}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  const save = heldAnswer();
  const { form, edit, submit } = await openVault(page, { save, refusal: { status: 500, error: `Could not store ${SECRET}.` } });
  await edit("GitHub");
  await form.locator(".vault-secret-input").fill(SECRET);
  await submit();
  await save.arrived;
  await edit("Stripe");
  save.release();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("GitHub: not saved");
  await expect(alert).toContainText("Could not store •••.");
  await expect(alert).toBeInViewport();
  await expect(page.locator("body")).not.toContainText(SECRET);
  await expect(form.locator("input").first()).toHaveValue("Stripe");
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`late-save-vault-refused-${tag}.png`) });
  expect(await auditUi(page, { scope: ".vault-view" })).toEqual([]);
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);
});
