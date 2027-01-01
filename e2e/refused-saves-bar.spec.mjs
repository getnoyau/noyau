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
};

for (const { tag, ...viewport } of [{ tag: "desktop", width: 1280, height: 860 }]) test.describe(tag, () => {
  test.use({ viewport, isMobile: tag === "phone", hasTouch: tag === "phone" });
  for (const [name, { url, answers, held, save }] of Object.entries(PAGES)) test(`${name}: a refused save stays in sight under the top bar`, async ({ page }) => {
    await seedStorage(page, { lang: "en" });
    const { arrived, refuse } = await openApp(page, { url, answers, held });
    await save(page, arrived);
    refuse();
    await expectSeen(page, name, tag);
  });

});
