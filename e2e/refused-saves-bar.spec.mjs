// SPDX-License-Identifier: AGPL-3.0-only
// A save refused once its form is gone says so in a message that stays under the top bar while the page scrolls: seen, not only present.
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { runView, validatePlaybook } from "../packages/shared/playbook-plan.js";
import { auditUi } from "./ui-audit.mjs";
import { mockApi, reply } from "./helpers/api-mock.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "en-US", actionTimeout: 8_000 });
test.describe.configure({ mode: "parallel" });

const REFUSED = "The server could not save this.";
const PROJECT = { id: "shop", name: "Shop", cwd: "/test", profileId: "owner", canEdit: true };
const many = (count, make) => Array.from({ length: count }, (_, index) => make(index + 1));
const playbook = (id) => validatePlaybook(JSON.parse(fs.readFileSync(new URL(`../playbooks/${id}.json`, import.meta.url), "utf8")), id);

/** The signed-in app with one request held back, then refused. `answers`: JSON by path. */
async function openApp(page, { url, answers, held }) {
  let arrive, refuse;
  const arrived = new Promise((resolve) => { arrive = resolve; });
  const refused = new Promise((resolve) => { refuse = resolve; });
  await mockApi(page, { profile: { id: "owner", name: "Alex", theme: "noyau", primary: true, isAdmin: true, role: "admin", hasPassword: true }, projects: [PROJECT], respond: async (path, route) => {
    if (route.request().method() !== "GET" && path === held) { arrive(); await refused; return reply(409, { error: REFUSED }); }
    if (path === "/api/todos") return { todos: [], folders: [], columns: [] };
    // Administration on a wide screen draws its other sections too: they say that they could not be read.
    if (/^\/api\/(?:admin|storage|system)\b/.test(path)) return reply(503, { error: "Not in this test" });
    return answers[path];
  } });
  await page.goto(url);
  return { arrived, refuse };
}

/** Scrolls down, then looks at what is painted over the whole message. */
async function expectSeen(page, name, tag) {
  const alert = page.locator(".ny-refused-saves").getByRole("alert");
  // Administration words the reason in its own way.
  await expect(alert).toContainText("not saved");
  await waitForAnimations(page);
  const before = await alert.evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
  // Far enough for the message to have left, had it not stuck.
  await page.evaluate((top) => window.scrollTo(0, top + 150), before);
  await expect.poll(() => page.evaluate(() => window.scrollY), "the page is long enough to scroll the message away").toBeGreaterThan(before + 100);
  const hidden = await alert.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const points = [0.03, 0.25, 0.5, 0.75, 0.97].flatMap((x) => [0.06, 0.3, 0.5, 0.7, 0.94].map((y) => [box.left + box.width * x, box.top + box.height * y]));
    return points.filter(([x, y]) => !node.contains(document.elementFromPoint(x, y))).map(([x, y]) => `${Math.round(x)},${Math.round(y)}: ${document.elementFromPoint(x, y)?.className || "off screen"}`);
  });
  await page.screenshot({ path: shotPath(`refused-bar-${name}-${tag}.png`) });
  expect(hidden, `${name}: nothing covers the message`).toEqual([]);
  expect(await auditUi(page, { scope: ".ny-refused-saves" })).toEqual([]);
}

const entry = (index) => ({ id: `e${index}`, service: `Service ${index}`, username: `user${index}@example.com`, url: `https://service${index}.example.com`, notes: "", secrets: [{ name: "password", filled: true }], files: [], updatedAt: 1, createdAt: 1 });
const network = (id, label, isOn) => ({ id, label, modes: ["copy"], ownModes: [], isOn, handle: isOn ? "atlas" : "", mode: "copy", dailyMax: 2, adviceDailyMax: 3, mostBySpacing: 48, ownAnswersOn: false, ownMode: "copy", ownDailyMax: 20, blocked: null, setup: null });
const provider = (index) => ({ id: `p${index}`, name: `Provider ${index}`, kind: "openai", baseUrl: `https://provider${index}.example.com/v1`, prefix: `p${index}/`, timeoutMs: 300_000, enabled: true, hasApiKey: true, models: [{ id: "small", enabled: true }, { id: "large", enabled: true }] });
const review = (index) => ({ id: `r${index}`, title: `Post ${index}`, kind: "post", status: "pending", runId: "run-1", text: `Text of post ${index}`, comments: many(14, (line) => ({ id: `c${line}`, text: `Comment ${line}`, createdAt: 1, author: { kind: "founder", name: "Alex" } })), revisions: [], createdAt: 1, updatedAt: 1 });
const runOf = (id) => runView(playbook(id), { id: "run-1", playbookId: id, projectId: "shop", status: "active", settings: {}, gates: {}, steps: {}, access: {}, created: [], agentIds: {}, prereqs: {}, quizAt: 3, createdAt: 1, updatedAt: 1 });
const runAnswers = (id, more = {}) => { const run = runOf(id); return { "/api/projects/shop/playbooks": { runs: [run] }, "/api/projects/shop/playbooks/run-1": run, "/api/projects/shop/playbooks/marks": { marks: {}, suggested: [] }, "/api/playbooks": { playbooks: [] }, ...more }; };

const PAGES = {
  vault: {
    url: "/?view=projects", held: "/api/projects/shop/vault/entries",
    answers: { "/api/projects/shop/vault/status": { initialized: true, unlocked: true, idleMs: 900_000, lockAt: "2099-01-01T00:00:00.000Z" }, "/api/projects/shop/vault/entries": { entries: many(20, entry) } },
    async save(page, arrived) {
      await page.locator(".pw-card-open", { hasText: "Shop" }).click();
      await page.getByRole("button", { name: "Vault" }).click();
      const edit = (service) => page.locator(".vault-card").filter({ has: page.getByText(service, { exact: true }) }).getByRole("button", { name: "Edit", exact: true }).click();
      await edit("Service 1");
      await page.locator(".vault-view form").getByRole("button", { name: "Save", exact: true }).click();
      await arrived;
      await edit("Service 2");
    },
  },
  comments: {
    url: "/?view=playbooks&project=shop&run=run-1", held: "/api/projects/shop/comments/networks/youtube",
    answers: runAnswers("useful-comments", {
      "/api/projects/shop/comments": { runStatus: "active", chromeWay: null, computerMissing: null, networks: [["youtube", "YouTube"], ["threads", "Threads"], ["instagram", "Instagram"], ["facebook", "Facebook"], ["tiktok", "TikTok"], ["x", "X"], ["linkedin", "LinkedIn"]].map(([id, label]) => network(id, label, id === "youtube")), senders: {}, topics: ["tmux"], lockedTabs: [], queue: [], communities: [], round: {}, lastRound: null, isRoundOpen: false },
      "/api/projects/shop/comments/accounts": { accounts: {}, socialView: null }, "/api/projects/shop/comments/log": { total: 0, items: [] },
    }),
    async save(page, arrived) {
      const networks = page.getByTestId("comment-networks");
      await networks.getByRole("button", { name: "Edit YouTube" }).click();
      await networks.getByRole("button", { name: "Save", exact: true }).click();
      await arrived;
    },
  },
  gateway: {
    url: "/?view=admin&section=passerelle", held: "/api/gateway/admin/providers",
    answers: {
      "/api/gateway/status": { enabled: true, maxBodyMb: 8, admin: true, rule: { role: "admin", models: null, rpm: null, tokensPerDay: null }, tokensToday: 0, models: [] },
      "/api/gateway/keys": { keys: [] },
      "/api/gateway/admin/overview": { policy: { enabled: true, maxBodyMb: 8, roles: {}, profiles: {} }, providers: many(9, provider), models: [], profiles: [], keys: [] },
    },
    async save(page, arrived) {
      await page.getByRole("tab", { name: "Providers" }).click();
      await page.getByRole("button", { name: "Add a provider" }).click();
      await page.getByRole("textbox", { name: "Provider name" }).fill("Atlas");
      const form = page.locator("form.nya-form");
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await arrived;
      await form.getByRole("button", { name: "Cancel" }).click();
    },
  },
  workers: {
    url: "/?view=settings&section=workers", held: "/api/ai/workers",
    answers: { "/api/ai/workers": { workers: many(14, (index) => ({ id: `w${index}`, name: `Machine ${index}`, rank: index, url: `http://machine${index}.example.com:8790`, ssh: null, enabled: true, online: true, busy: false, capabilities: ["text", "image"] })) }, "/api/ai/jobs": { jobs: [] } },
    async save(page, arrived) {
      await page.locator(".aiw-worker").first().getByRole("button", { name: "Edit", exact: true }).click();
      const form = page.locator(".aiw-form");
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await arrived;
      await form.getByRole("button", { name: "Cancel" }).click();
    },
  },
  reviews: {
    url: "/?view=playbooks&project=shop", held: "/api/projects/shop/reviews/r1/decision",
    answers: runAnswers("connect-social", { "/api/projects/shop/reviews": { items: many(3, review) }, "/api/projects/shop/todo-founder": { items: many(3, (index) => ({ kind: "review", id: `r${index}`, title: `Post ${index}` })) } }),
    async save(page, arrived) {
      await page.locator(".pb-todo button").filter({ hasText: "Post 1" }).click();
      await page.locator(".pb-rv-actions button.primary").click();
      await arrived;
      const other = page.locator(".pb-rv-list button").filter({ hasText: "Post 2" });
      // On a phone the opened review takes the place of the list.
      if (!await other.isVisible()) await page.locator(".pb-rv-detail").getByRole("button").first().click();
      await other.click();
    },
  },
};

for (const { tag, ...viewport } of [{ tag: "desktop", width: 1280, height: 860 }, { tag: "phone", width: 390, height: 844 }]) test.describe(tag, () => {
  test.use({ viewport, isMobile: tag === "phone", hasTouch: tag === "phone" });
  for (const [name, { url, answers, held, save }] of Object.entries(PAGES)) test(`${name}: a refused save stays in sight under the top bar`, async ({ page }) => {
    await seedStorage(page, { lang: "en" });
    const { arrived, refuse } = await openApp(page, { url, answers, held });
    await save(page, arrived);
    refuse();
    await expectSeen(page, name, tag);
  });

  // A window scrolls inside itself: no bar covers its top.
  test("usage: in its own window the message sticks to the top of the window", async ({ page }) => {
    await seedStorage(page, { lang: "en" });
    await page.goto("/e2e/usage.html");
    const prices = page.locator(".nyu-table .nyu-icon");
    await prices.first().click();
    await page.evaluate(() => { window.holdApi = (method, url) => (method === "PUT" && url.includes("/api/usage/prices/") ? new Promise((resolve, reject) => { window.refuseApi = reject; }) : undefined); });
    await page.locator(".nyu-editor button[type=submit]").click();
    await page.waitForFunction(() => window.refuseApi);
    await prices.nth(1).click();
    await page.evaluate((reason) => window.refuseApi(new Error(reason)), REFUSED);
    const alert = page.locator(".ny-refused-saves").getByRole("alert");
    await expect(alert).toContainText(REFUSED);
    await waitForAnimations(page);
    await page.locator(".nyu-body").evaluate((body) => { body.scrollTop = body.scrollHeight; });
    const gap = await alert.evaluate((node) => { const body = node.closest(".nyu-body"); return { scrolled: body.scrollTop, gap: node.getBoundingClientRect().top - body.getBoundingClientRect().top, isOnTop: node.contains(document.elementFromPoint(node.getBoundingClientRect().left + 40, node.getBoundingClientRect().top + 8)) }; });
    await page.screenshot({ path: shotPath(`refused-bar-usage-${tag}.png`) });
    expect(gap.scrolled).toBeGreaterThan(100);
    expect(gap.gap).toBeLessThan(8);
    expect(gap.isOnTop).toBe(true);
  });
});
