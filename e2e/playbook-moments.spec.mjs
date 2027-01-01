// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { PlaybookService } from "../apps/server/playbooks.js";
import { auditUi } from "./ui-audit.mjs";
import { onPageError } from "./helpers/page-errors.mjs";
import { shotPath } from "./helpers/shots.mjs";

// One rehearsal per playbook: the shipped recipe on the real engine, its run screen, and made-up Reddit and Threads pages. Nothing leaves this machine.
const SHOTS = process.env.NOYAU_SHOTS_DIR || "";
const LANG = process.env.NOYAU_SHOTS_LANG || "en";
const THEME = process.env.NOYAU_SHOTS_THEME || "noyau";
const PHONE = process.env.NOYAU_SHOTS_PHONE === "1";
const VIEWPORT = PHONE ? { width: 390, height: 844 } : { width: 1280, height: 860 };
const POST = { community: "SideProject", title: "We made Atlas & want your opinion", text: "Hello, I speak for Atlas, a small tool that sorts receipts.\n\nWhat would make you trust such a tool with your papers?" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
test.use({ viewport: VIEWPORT, isMobile: PHONE, hasTouch: PHONE, permissions: ["clipboard-read", "clipboard-write"] });

async function rehearse(page, playbookId) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-moments-e2e-"));
  const root = path.join(dir, "repo");
  await fs.mkdir(path.join(root, ".noyau/social/reddit"), { recursive: true });
  const service = new PlaybookService({ file: path.join(dir, "playbooks.json"), catalogDir: path.resolve("playbooks"), deps: {
    project: () => ({ id: "shop", name: "Shop", rootPath: root }), vaultNames: async () => ({ entries: [] }), agents: async () => [], automations: async () => [],
    startAgent: async () => ({ thread: { id: "agent-1" } }), sendAgent: async () => {}, chromeConnected: () => true,
  } });
  await service.load();
  const { run } = await service.apply("me", "shop", playbookId);
  const browser = { ask: null };
  const errors = [];
  onPageError(page, (error) => errors.push(error.message));
  await page.addInitScript(({ lang }) => localStorage.setItem("noyau:lang", lang), { lang: LANG });
  await page.context().route(/^https:\/\//, (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const body = route.request().postDataJSON() || {};
    const own = pathname.match(/\/playbooks\/pbr-\w+(\/.*)?$/);
    const rest = own?.[1] || "";
    const [, kind, id, action] = rest.split("/");
    const answer = async () => {
      if (pathname === "/api/playbooks") return { playbooks: service.catalog() };
      if (pathname.endsWith("/todo-founder")) return { items: [] };
      if (!own) return pathname.endsWith("/playbooks") ? { runs: service.runs("shop") } : {};
      if (rest === "/launch") return service.launch("shop", run.id, { founderLanguage: LANG });
      if (rest === "/browser") return { agents: [{ sessionId: "agent-1", role: "social", title: null, name: "Social", status: "working", open: Boolean(browser.ask), ask: browser.ask }] };
      if (rest === "/inventory") return service.inventory(service.owned("shop", run.id)).then((item) => service.view(item));
      if (kind === "moments" && action === "done") return service.finishMoment("shop", run.id, id, body);
      if (kind === "steps" && action === "file") return service.preparedFile("shop", run.id, id);
      if (kind === "steps") return service.setStep("shop", run.id, id, { ...body, by: "founder" });
      return service.show("shop", run.id);
    };
    try { await route.fulfill({ json: await answer() }); } catch (error) { await route.fulfill({ status: error.statusCode || 500, json: { error: error.message } }); }
  });
  const look = async (name) => {
    await expect(page.getByTestId("playbook-moments")).toBeVisible();
    await page.screenshot({ path: shotPath(`${playbookId}-${name}-${VIEWPORT.width}-${THEME}-${LANG}.png`, SHOTS), fullPage: true });
    expect(await auditUi(page, { scope: ".pb-run" }), name).toEqual([]);
  };
  const open = () => page.goto(`/e2e/playbook-run.html?theme=${THEME}&run=${run.id}`);
  return { service, runId: run.id, root, browser, errors, look, open,
    agent: (step, note = "Done.") => service.setStep("shop", run.id, step, { state: "done", note, by: "agent" }),
    give: (step, values) => service.prepare("shop", run.id, step, values), close: () => fs.rm(dir, { recursive: true, force: true }) };
}

// The link a person opens, on a made-up site that shows what arrived.
async function openFake(page, site, card, html) {
  await page.context().route(site, (route) => route.fulfill({ contentType: "text/html", body: html }));
  const popup = page.waitForEvent("popup");
  await card.getByTestId("playbook-moment-open").click();
  return popup;
}
const copied = (page) => page.evaluate(() => navigator.clipboard.readText());
const FORM = `<form onsubmit="event.preventDefault();document.title='published'"><input name="title"><textarea name="text"></textarea><button>Post</button></form>
  <script>const q=new URLSearchParams(location.search);for(const [k,v] of q){const f=document.querySelector('[name="'+k+'"]');if(f)f.value=v}</script>`;

test("Reddit rehearsal: sign up with the copied username, publish the filled form, leave the profile for later", async ({ page }) => {
  const run = await rehearse(page, "reddit-account");
  try {
    await run.open();
    await expect(page.locator("[data-moment]")).toHaveCount(2);
    await expect(page.getByTestId("playbook-agent-work")).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".pb-step")).toHaveCount(0);
    await run.look("1-start");
    await page.getByTestId("playbook-launch").click();
    await expect(page.getByTestId("playbook-launch")).toHaveCount(0);

    await run.give("signup", { username: ["Atlas", "Atlas_App", "Atlas-HQ"] });
    await run.agent("handles");
    await run.give("profile", { displayName: "Atlas", description: "The official account of Atlas, which sorts your receipts.", link: "https://example.com" });
    await run.agent("bio");
    await fs.writeFile(path.join(run.root, ".noyau/social/reddit/reddit-avatar.png"), PNG);
    await run.agent("communities");
    await run.give("first-post", POST);
    await run.agent("post");
    await page.getByTestId("playbook-recheck").click();
    const signup = page.locator('[data-moment="signup"]');
    await expect(signup.getByTestId("playbook-moment-open")).toBeVisible();
    await expect(signup.getByTestId("playbook-moment-done")).toHaveCount(0);
    await run.look("2-signup");
    const register = await openFake(page, "https://www.reddit.com/register/", signup, "<button>Continue with Google</button><input name=username>");
    expect(register.url()).toBe("https://www.reddit.com/register/");
    await page.bringToFront();
    expect(await copied(page)).toBe("Atlas");
    await signup.locator(".pb-mo-answer input").fill("Atlas_App");
    await run.look("3-signed-up");
    await signup.getByTestId("playbook-moment-done").click();
    await expect(signup).toHaveClass(/is-done/);

    const post = page.locator('[data-moment="first-post"]');
    await expect(post.getByTestId("playbook-moment-open")).toBeVisible();
    await run.look("4-first-post");
    const form = await openFake(page, /^https:\/\/www\.reddit\.com\/r\//, post, FORM);
    await expect(form.locator("[name=title]")).toHaveValue(POST.title);
    await expect(form.locator("[name=text]")).toHaveValue(POST.text);
    await form.getByRole("button", { name: "Post" }).click();
    await expect(form).toHaveTitle("published");
    await page.bringToFront();
    expect(await copied(page), "the text is at hand if the site ignores it in the link").toBe(POST.text);
    await post.getByTestId("playbook-moment-done").click();
    await expect(post).toHaveClass(/is-done/);

    const profile = page.locator('[data-later="profile"]');
    await profile.locator("summary").click();
    await expect(profile.locator(".pb-mo-values > div")).toHaveCount(3);
    await run.look("5-later");
    await page.getByTestId("playbook-agent-work").click();
    await expect(page.locator(".pb-step[data-step=signup], .pb-step[data-step=profile]")).toHaveCount(0);
    await expect(page.locator(".pb-step[data-step=handles]")).toBeVisible();
    await run.look("6-agent-work");
    expect(run.service.view(run.service.owned("shop", run.runId)).steps.find((step) => step.id === "signup").note).toBe("Atlas_App");
    expect(run.errors).toEqual([]);
  } finally { await run.close(); }
});

test("Threads rehearsal: the agent stops before Join and the person presses it, then the post Threads opens already written", async ({ page }) => {
  const run = await rehearse(page, "threads-account");
  try {
    await run.service.update("shop", run.runId, { prerequisites: { account: true } });
    await run.service.launch("shop", run.runId);
    await run.open();
    await expect(page.locator("[data-moment]")).toHaveCount(2);
    const signup = page.locator('[data-moment="signup"]');
    await expect(signup.getByTestId("playbook-moment-ask")).toHaveCount(0);
    await run.look("1-start");
    await run.agent("instagram", "@atlas");
    run.browser.ask = { id: "ask-1", reason: "The account on screen is @atlas: press Join Threads, then tap Done.", stepId: "signup" };
    await expect(signup.getByTestId("playbook-moment-ask")).toBeVisible({ timeout: 20_000 });
    await run.look("2-join");
    run.browser.ask = null;
    await run.agent("signup", "The profile is open.");
    await run.agent("bio");
    await run.give("first-post", { text: POST.text });
    await run.agent("post");
    await page.getByTestId("playbook-recheck").click();
    const post = page.locator('[data-moment="first-post"]');
    await expect(post.getByTestId("playbook-moment-open")).toBeVisible();
    await run.look("3-first-post");
    const form = await openFake(page, /^https:\/\/www\.threads\.com\/intent\//, post, FORM);
    await expect(form.locator("[name=text]")).toHaveValue(POST.text);
    await page.bringToFront();
    await post.getByTestId("playbook-moment-done").click();
    await expect(page.locator("[data-moment].is-done")).toHaveCount(2);
    expect(run.errors).toEqual([]);
  } finally { await run.close(); }
});
