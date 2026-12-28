// SPDX-License-Identifier: AGPL-3.0-only
// The founder opens something else before a save is answered: what they opened stays, and a refused save loses nothing.
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { catalogCard, runView, validatePlaybook } from "../packages/shared/playbook-plan.js";
import { ACCESS_SERVICES, publicService } from "../packages/shared/access-services.js";
import { auditUi } from "./ui-audit.mjs";
import { mockApi, reply } from "./helpers/api-mock.mjs";
import { onPageError } from "./helpers/page-errors.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US", actionTimeout: 8_000 });
test.describe.configure({ mode: "parallel" });
test.beforeEach(({ page }) => seedStorage(page, { lang: "en" }));

const BOOK = validatePlaybook(JSON.parse(fs.readFileSync(new URL("../playbooks/connect-social.json", import.meta.url), "utf8")), "connect-social");
const REFUSED = "The server could not save this.";

/** One answer kept back: `arrived` resolves once the request is there, `release()` lets it be answered. */
function heldAnswer() {
  let release, arrive;
  const held = new Promise((resolve) => { release = resolve; });
  const arrived = new Promise((resolve) => { arrive = resolve; });
  return { arrived, release, wait: () => { arrive(); return held; } };
}

async function openPlaybooks(page, { isRefused = false, isStarted = true, quizAt = null, reviews = [] } = {}) {
  const save = heldAnswer(), start = heldAnswer(), decision = heldAnswer();
  const server = { settings: { networks: ["instagram"] }, quizAt, isStarted, isRefused, items: reviews };
  const run = () => runView(BOOK, { id: "run-1", playbookId: BOOK.id, projectId: "shop", status: "active", settings: server.settings, gates: {}, steps: {}, access: {}, created: [], agentIds: {}, prereqs: { "social-plugin": true }, startedAt: 1, updatedAt: 7, launchedAt: null, quizAt: server.quizAt });
  const base = "/api/projects/shop/playbooks";
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname === "/api/playbooks") return json({ playbooks: [catalogCard(BOOK)] });
    if (pathname === `${base}/marks`) return json({ marks: {}, suggested: [] });
    if (pathname === base && method === "POST") { await start.wait(); server.isStarted = true; return json({ run: run(), resumed: false }); }
    if (pathname === base) return json({ runs: server.isStarted ? [run()] : [] });
    if (pathname === `${base}/run-1` && method === "PATCH") {
      await save.wait();
      if (server.isRefused) return json({ error: REFUSED }, 500);
      Object.assign(server, { settings: route.request().postDataJSON().settings, quizAt: 3 });
      return json(run());
    }
    if (pathname === `${base}/run-1`) return json(run());
    if (pathname.endsWith("/decision")) {
      await decision.wait();
      if (server.isRefused) return json({ error: REFUSED }, 500);
      const id = pathname.split("/").at(-2);
      server.items = server.items.map((item) => (item.id === id ? { ...item, status: "approved", decidedAt: 2 } : item));
      return json(server.items.find((item) => item.id === id));
    }
    if (pathname === "/api/projects/shop/reviews") return json({ items: server.items });
    if (pathname === "/api/projects/shop/vault/status") return json({ initialized: true, unlocked: false });
    if (pathname === "/api/projects/shop/access-setups") return json({ services: Object.values(ACCESS_SERVICES).map(publicService), setups: [], browsers: { computer: true, chrome: false, missing: null } });
    if (pathname === "/api/projects/shop/todo-founder") return json({ items: server.items.filter((item) => item.status === "pending").map((item) => ({ kind: "review", id: item.id, title: item.title })) });
    return json({});
  });
  return { save, start, decision, server };
}

for (const { tag, ...viewport } of [{ tag: "desktop", width: 1280, height: 860 }, { tag: "phone", width: 390, height: 844 }]) test.describe(`quiz ${tag}`, () => {
  test.use({ viewport, isMobile: tag === "phone", hasTouch: tag === "phone" });
  const tab = (page, name) => page.locator(".pb-tabs").getByRole("tab", { name });
  const option = (page, name) => page.locator(".pb-quiz .pb-option").filter({ has: page.getByText(name, { exact: true }) });
  const look = async (page, name) => {
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`late-save-${name}-${tag}.png`) });
    expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]);
  };
  const answerQuiz = async (page) => {
    await page.goto("/e2e/playbook-run.html?run=run-1");
    await option(page, "TikTok").click();
    await page.getByRole("button", { name: "Confirm my answer" }).click();
  };

  test("the tab opened during the save stays open", async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    const { save } = await openPlaybooks(page);
    await answerQuiz(page);
    await save.arrived;
    await tab(page, /^Access/).click();
    const isSaved = page.waitForResponse((response) => response.request().method() === "PATCH");
    save.release();
    await isSaved;
    // The answer tab loses its badge once the save is taken in: the page has settled by then.
    await expect(tab(page, /^Your answer/)).toHaveText("Your answer");
    await expect(tab(page, /^Access/)).toHaveAttribute("aria-selected", "true");
    await look(page, "access");
    expect(errors).toEqual([]);
  });

  test("the quiz still closes after a save when it is the open tab", async ({ page }) => {
    const { save } = await openPlaybooks(page);
    save.release();
    await answerQuiz(page);
    await expect(tab(page, /^Steps/)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".pb-quiz")).toHaveCount(0);
  });

  test("a refused save shows its error and keeps the answers, even from another tab", async ({ page }) => {
    const { save, server } = await openPlaybooks(page, { isRefused: true });
    await answerQuiz(page);
    await save.arrived;
    await tab(page, /^Access/).click();
    save.release();
    await expect(page.getByRole("alert")).toHaveText(REFUSED);
    await expect(page.getByRole("alert")).toBeInViewport();
    await expect(tab(page, /^Access/)).toHaveAttribute("aria-selected", "true");
    await look(page, "refused");
    await tab(page, /^Your answer/).click();
    await expect(option(page, "TikTok")).toHaveAttribute("aria-pressed", "true");
    server.isRefused = false;
    await page.getByRole("button", { name: "Confirm my answer" }).click();
    await expect(page.locator(".pb-quiz")).toHaveCount(0);
    expect(server.settings.networks).toEqual(["instagram", "tiktok"]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("a save refused while the quiz is open: the error is on screen", async ({ page }) => {
    const { save } = await openPlaybooks(page, { isRefused: true });
    save.release();
    await answerQuiz(page);
    await expect(page.getByRole("alert")).toHaveText(REFUSED);
    await expect(page.getByRole("alert")).toBeInViewport();
    await expect(option(page, "TikTok")).toHaveAttribute("aria-pressed", "true");
    await look(page, "refused-quiz");
  });

  test("a save refused after leaving the run: the answers and the error are there on return", async ({ page }) => {
    const { save } = await openPlaybooks(page, { isRefused: true });
    await answerQuiz(page);
    await save.arrived;
    await page.locator(".pb-back").click();
    const isRefused = page.waitForResponse((response) => response.request().method() === "PATCH");
    save.release();
    await isRefused;
    await page.locator(".pb-runcard").click();
    await expect(page.getByRole("alert")).toHaveText(REFUSED);
    await expect(option(page, "TikTok")).toHaveAttribute("aria-pressed", "true");
  });
});

test("a playbook left while it starts does not open its run", async ({ page }) => {
  const { start } = await openPlaybooks(page, { isStarted: false });
  await page.goto("/e2e/playbook-run.html");
  await page.locator(".pb-card").first().click();
  await page.locator(".pb-apply button.primary").click();
  await start.arrived;
  await page.locator(".pb-back").click();
  start.release();
  await expect(page.locator(".pb-runcard")).toBeVisible();
  await expect(page.locator(".pb-run")).toHaveCount(0);
});

const review = (id, title) => ({ id, title, kind: "post", status: "pending", runId: "run-1", text: `Text of ${title}`, comments: [], revisions: [], createdAt: 1, updatedAt: 1 });

test("a decision refused after opening another review names the first one", async ({ page }) => {
  const { decision } = await openPlaybooks(page, { isRefused: true, reviews: [review("r1", "First post"), review("r2", "Second post")] });
  await page.goto("/e2e/playbook-run.html");
  await page.locator(".pb-todo button").filter({ hasText: "First post" }).click();
  await page.locator(".pb-rv-actions button.primary").click();
  await decision.arrived;
  await page.locator(".pb-rv-list button").filter({ hasText: "Second post" }).click();
  decision.release();
  await expect(page.getByRole("alert")).toContainText("First post: not saved");
  await expect(page.getByRole("alert")).toContainText(REFUSED);
  await expect(page.locator(".pb-rv-detail h3")).toHaveText("Second post");
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("late-save-review-refused.png") });
  expect(await auditUi(page, { scope: ".pb-view" })).toEqual([]);
});

test("the review opened during a decision stays open", async ({ page }) => {
  const { decision } = await openPlaybooks(page, { reviews: [review("r1", "First post"), review("r2", "Second post"), review("r3", "Third post")] });
  await page.goto("/e2e/playbook-run.html");
  await page.locator(".pb-todo button").filter({ hasText: "First post" }).click();
  const row = (title) => page.locator(".pb-rv-list button").filter({ hasText: title });
  await row("First post").click();
  await page.locator(".pb-rv-actions button.primary").click();
  await decision.arrived;
  await row("Third post").click();
  decision.release();
  await expect(row("First post")).toHaveCount(0);
  await expect(page.locator(".pb-rv-detail h3")).toHaveText("Third post");
});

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

for (const { tag, width } of [{ tag: "desktop", width: 1280 }, { tag: "phone", width: 390 }]) test(`vault: a save refused after opening another entry names it, without its value, ${tag}`, async ({ page }) => {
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

test("vault: a save refused because the vault locked itself is named on the lock screen", async ({ page }) => {
  const save = heldAnswer();
  save.release();
  const { form, edit, submit } = await openVault(page, { save, refusal: { status: 423, error: "Vault locked." } });
  await edit("GitHub");
  await form.locator(".vault-secret-input").fill(SECRET);
  await submit();
  await expect(page.locator(".vault-lock")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("GitHub: not saved");
});

test("gallery: the item opened during a deletion stays open", async ({ page }) => {
  const removal = heldAnswer();
  const tracker = { label: "Videos", itemLabel: "video", titleField: "title", view: "gallery", archive: null, fields: [{ id: "title", label: "Title", type: "text", required: true }] };
  let items = ["Welcome aboard", "Slow down"].map((title, position) => ({ id: `i${position}`, title, manual: [], position, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T10:00:00Z" }));
  await mockApi(page, { projects: [{ id: "p1", name: "Shop", profileId: "owner", canEdit: true }], respond: async (path, route) => {
    if (path === "/api/todos") return { todos: [], folders: [] };
    if (path === "/api/modules") return { modules: [{ id: "mod-video", projectId: "p1", name: "Video", description: "", glyph: "V", environment: "development", enabled: true, tracker }], proposals: [] };
    if (path === "/api/modules/mod-video/tracker") return { tracker, items, tags: {} };
    if (route.request().method() === "DELETE") { await removal.wait(); items = items.slice(1); return { removed: "i0" }; }
    return undefined;
  } });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Shop" }).click();
  const workspace = page.locator(".pw-workspace");
  await workspace.getByRole("button", { name: /^Modules/ }).click();
  if (!(await workspace.locator(".module-gallery").isVisible())) await workspace.locator(".project-module summary").first().click();
  const cards = workspace.locator(".module-gallery-card");
  await cards.first().click();
  await page.locator(".module-gallery-delete").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await removal.arrived;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await cards.nth(1).click();
  removal.release();
  await expect(cards).toHaveCount(1);
  await expect(page.locator(".module-gallery-detail")).toContainText("Slow down");
});

// Component benches answer inside the page: window.holdApi keeps back the matching request.
async function holdBench(page, method, part) {
  await page.evaluate(([wanted, text]) => {
    window.isHeld = false;
    window.holdApi = (used, url) => (used === wanted && url.includes(text) ? new Promise((resolve, reject) => { window.isHeld = true; window.releaseApi = resolve; window.refuseApi = (reason) => reject(new Error(reason)); }) : null);
  }, [method, part]);
  return { arrived: () => page.waitForFunction(() => window.isHeld), release: () => page.evaluate(() => { window.holdApi = null; window.releaseApi(); }), refuse: (reason) => page.evaluate((text) => { window.holdApi = null; window.refuseApi(text); }, reason) };
}

test("git: the file opened during a save stays on screen", async ({ page }) => {
  await page.goto("/e2e/git-panel.html?tab=files&path=src/cart.js");
  const viewer = page.locator(".git-viewer");
  await viewer.getByRole("button", { name: "Edit", exact: true }).click();
  await viewer.locator("textarea").first().fill("saved text of the first file\n");
  const save = await holdBench(page, "PUT", "/file");
  await viewer.getByRole("button", { name: "Save", exact: true }).click();
  await save.arrived();
  const picker = viewer.locator(".git-picker-list");
  if (!(await picker.isVisible())) await viewer.locator(".git-viewer-bar button").first().click();
  const other = picker.getByRole("option").filter({ hasNotText: "cart.js" }).first();
  await other.click();
  await viewer.getByRole("button", { name: "Edit", exact: true }).click();
  const shown = await viewer.locator("textarea").first().inputValue();
  await save.release();
  await expect(viewer.getByRole("button", { name: "Saving…" })).toHaveCount(0);
  await expect(viewer.locator("textarea").first()).toHaveValue(shown);
  expect(shown).not.toContain("saved text of the first file");
});

test("usage: the price opened during a save stays open", async ({ page }) => {
  await page.goto("/e2e/usage.html");
  const prices = page.locator(".nyu-table .nyu-icon");
  await prices.first().click();
  const save = await holdBench(page, "PUT", "/api/usage/prices/");
  await page.locator(".nyu-editor button[type=submit]").click();
  await save.arrived();
  await prices.nth(1).click();
  await save.release();
  await expect(page.locator(".nyu-table")).toContainText("custom price");
  await expect(page.locator(".nyu-editor")).toHaveCount(1);
});

test("usage: a price refused after opening another one names its model", async ({ page }) => {
  await page.goto("/e2e/usage.html");
  const prices = page.locator(".nyu-table .nyu-icon");
  await prices.first().click();
  const save = await holdBench(page, "PUT", "/api/usage/prices/");
  await page.locator(".nyu-editor button[type=submit]").click();
  await save.arrived();
  await prices.nth(1).click();
  await save.refuse(REFUSED);
  await expect(page.getByRole("alert")).toContainText(`not saved${REFUSED}`);
  await expect(page.getByRole("alert")).toBeInViewport();
  const covered = await page.getByRole("alert").evaluate((alert) => {
    const box = alert.getBoundingClientRect();
    return Array.from({ length: 20 }, (_, index) => document.elementFromPoint(box.left + (box.width * (index + 0.5)) / 20, box.bottom - 8)).filter((element) => !alert.contains(element)).length;
  });
  expect(covered, "the chart must not paint over the message").toBe(0);
  await expect(page.locator(".nyu-editor")).toHaveCount(1);
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("late-save-usage-refused.png") });
  expect(await auditUi(page, { scope: ".usage-modal" })).toEqual([]);
});

test("plans: the plan opened during a deletion stays open", async ({ page }) => {
  await page.goto("/e2e/plans.html");
  await page.locator("#npl-request").fill("Add a CSV export, then write the tests");
  await page.getByRole("button", { name: "Propose a plan" }).click();
  const rows = page.locator(".npl-list button");
  await expect(rows).toHaveCount(4);
  const removal = await holdBench(page, "POST", "/plan-new/cancel");
  await page.locator(".npl-editor").getByRole("button", { name: "Discard", exact: true }).click();
  await removal.arrived();
  await rows.nth(1).click();
  await removal.release();
  await expect(rows).toHaveCount(3);
  await expect(page.locator(".npl-intro")).toHaveCount(0);
});

test("agents: the agent opened during a deletion stays open", async ({ page }) => {
  const removal = heldAnswer();
  await page.setViewportSize({ width: 1280, height: 860 });
  const project = { id: "p1", name: "Shop", profileId: "owner", canEdit: true };
  const agent = (id, name) => ({ id, name, assistant: "claude", projectId: "p1", project: { name: "Shop" }, state: "available", canEdit: true, owner: true, lastActivityAt: new Date().toISOString() });
  let sessions = [agent("noyau-first", "First agent"), agent("noyau-second", "Second agent")];
  await mockApi(page, { projects: [project], respond: async (path, route) => {
    if (path === "/api/todos") return { todos: [], folders: [], columns: [] };
    if (path === "/api/sessions") return { sessions, quotas: {}, assistants: {} };
    if (path === "/api/sessions/noyau-first" && route.request().method() === "DELETE") { await removal.wait(); sessions = sessions.slice(1); return { ok: true }; }
    return undefined;
  } });
  await page.goto("/?session=noyau-first");
  const row = (name) => page.locator(".sidebar, nav, aside").getByText(name, { exact: true }).first();
  await row("First agent").click({ button: "right" });
  await page.locator(".ny-tmenu, [role=menu], [role=dialog]").getByText("Delete", { exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await removal.arrived;
  await row("Second agent").click();
  await expect(page.getByRole("region", { name: "Conversation with Second agent" })).toBeVisible();
  removal.release();
  await expect(row("First agent")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Conversation with Second agent" })).toBeVisible();
});
