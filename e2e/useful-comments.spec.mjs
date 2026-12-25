// SPDX-License-Identifier: AGPL-3.0-only
// The "Useful comments" playbook on a real isolated Noyau: a person turns networks on, the agent proposes with its own tool,
// the person copies, opens the post and says what happened. No real site is reached: every outside address answers a blank page.
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { onPageError } from "./helpers/page-errors.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

const exec = promisify(execFile);
test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";
const FIRST = "Running each agent in its own worktree stopped the merge conflicts for us, even with five of them at once.";
const SECOND = "Try a lock file around the test suite: two parallel runs were fighting for the same port on our side.";
let noyau;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: AGENT });
});
test.afterAll(async () => { await noyau?.stop(); });

// The agent's own tool, as the agent runs it.
const cli = (agentId, args) => exec(process.execPath, [path.resolve("scripts/noyau-comments.mjs"), ...args], {
  cwd: noyau.directory, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId },
}).then(({ stdout }) => stdout, (error) => { throw new Error(error.stderr || error.message); });

const propose = (agentId, extra) => {
  const card = { network: "youtube", url: "https://www.youtube.com/watch?v=first1", author: "Ana Dev", title: "Running five coding agents at once: what breaks first?", published: new Date(Date.now() - 86_400_000).toISOString(), score: "88", reason: "Asks how to avoid conflicts between agents.", text: FIRST, ...extra };
  return cli(agentId, ["propose", ...Object.entries(card).flatMap(([name, value]) => [`--${name}`, value])]);
};

for (const view of [{ tag: "desktop", width: 1280, height: 900, phone: false }, { tag: "phone", width: 390, height: 844, phone: true }]) {
  test(`useful comments ${view.tag}: turn a network on, copy and open, sent, pause, history`, async ({ browser }, info) => {
    test.setTimeout(180_000);
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone, permissions: ["clipboard-read", "clipboard-write"] });
    const outside = [];
    await context.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname), (route) => { outside.push(route.request().url()); return route.fulfill({ contentType: "text/html", body: "<title>post</title>" }); });
    await noyau.login(context);
    await context.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: `Comments ${view.tag}`, rootPath: noyau.directory });
    const base = `/api/projects/${project.id}/playbooks`;
    const { run } = await noyau.api(context, "POST", base, { playbookId: "useful-comments" });
    await noyau.api(context, "POST", `${base}/${run.id}/launch`, { founderLanguage: "en" });
    const readRun = () => noyau.api(context, "GET", `${base}/${run.id}`);
    const agentId = Object.values((await readRun()).agentIds)[0];
    const automation = (await readRun()).created.find((item) => item.kind === "automation");
    expect(automation).toBeTruthy();
    const page = await context.newPage();
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    const shot = async (name) => { await page.screenshot({ path: info.outputPath(`${view.tag}-${name}.png`), fullPage: true }); };
    const audit = async () => expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);

    // Nothing chosen: the agent is told so, and what it proposes is dropped.
    await page.goto(`${noyau.url}/?view=playbooks&project=${project.id}&run=${run.id}`);
    const panel = page.getByTestId("comments-panel");
    await expect(panel).toContainText("No network turned on", { timeout: 30_000 });
    await audit(); await shot("empty");
    await expect.poll(() => cli(agentId, ["status"]).catch(() => ""), { timeout: 20_000 }).toContain("No network is on");
    await cli(agentId, ["start"]);
    expect(await propose(agentId, {})).toContain("Refused: This network is off");

    // Turning a network on asks for the account; the setup step closes by itself.
    const networks = page.getByTestId("comment-networks");
    await networks.getByRole("switch", { name: "YouTube" }).click();
    await networks.getByRole("button", { name: "Turn on" }).click();
    await expect(networks.getByRole("alert")).toHaveText("Enter the account you comment from.");
    await audit(); await shot("network-form");
    await networks.getByLabel("Your YouTube account").fill("@acme");
    await networks.getByRole("button", { name: "Turn on" }).click();
    await expect(networks).toContainText("From acme · 2 comments a day at most");
    await networks.getByRole("switch", { name: "Reddit" }).click();
    await networks.getByLabel("Your Reddit account").fill("acme");
    await networks.getByRole("button", { name: "Turn on" }).click();
    await expect.poll(async () => (await readRun()).steps.find((step) => step.id === "networks").state).toBe("done");

    // Opt-in 100% automatic browser publishing: shows platform risk and requires explicit checkbox confirmation.
    await networks.getByRole("switch", { name: "Instagram" }).click();
    await networks.getByLabel("Your Instagram account").fill("@acme_ig");
    await networks.getByRole("radio", { name: "Auto in browser" }).click();
    await expect(networks).toContainText("Automatic browser publishing risk");
    await networks.getByRole("button", { name: "Turn on" }).click();
    await expect(networks.getByRole("alert")).toHaveText("Confirm the risk warning to enable automatic browser publishing.");
    await audit(); await shot("browser-auto-form");
    await networks.getByRole("checkbox", { name: /I understand this account could be restricted/ }).check();
    await networks.getByRole("button", { name: "Turn on" }).click();
    await expect(networks).toContainText("From acme_ig · Auto in browser · 2 comments a day at most");

    // The round: subjects, a subreddit to allow, two copy comments + one browserAuto comment claimed and sent by the agent.
    await cli(agentId, ["topics", "coding agents", "tmux"]);
    await cli(agentId, ["community", "selfhosted"]);
    expect(await propose(agentId, {})).toContain("Waiting for the person");
    expect(await propose(agentId, { url: "https://youtu.be/second2", author: "Sam", title: "My test suite fails only when two agents run it", text: SECOND })).toContain("Waiting for the person");
    expect(await propose(agentId, { url: "https://youtu.be/third3", author: "Lee", text: `${SECOND} Really.` })).toContain("Refused: This text, or almost the same one");
    const igProposed = await propose(agentId, { network: "instagram", url: "https://www.instagram.com/reel/Cx-auto1/", author: "Dev Builder", title: "Best way to automate project updates?", text: "We split each workflow into small verifiable steps with a hard daily cap so nothing spams." });
    expect(igProposed).toContain("Ready for automatic browser send");
    const igCardId = igProposed.match(/cc_[a-f0-9]+/)[0];
    expect(await cli(agentId, ["claim", igCardId])).toContain("Required signed-in account: acme_ig");
    expect(await cli(agentId, ["result", igCardId, "sent"])).toContain(`${igCardId}: sent`);
    expect(await cli(agentId, ["end", "--found", "14", "--dropped", "11"])).toContain("1 sent, 2 waiting for the person");
    await page.reload();
    const cards = page.getByTestId("comment-card");
    await expect(cards).toHaveCount(2);
    await expect(panel).toContainText("2 comments ready to send");
    await expect(panel).toContainText("14 posts found, 11 dropped, 1 sent automatically, 3 proposed");
    await expect(page.locator(".pb-tabs .pb-tab-badge").first()).toHaveText("2");
    await audit(); await shot("queue");

    // Reddit rules come from a person; the agent reads them as data and answers.
    const communities = page.getByTestId("comment-communities");
    await communities.getByRole("button", { name: "Paste rules" }).click();
    await communities.getByLabel("Rules of r/selfhosted").fill("1. Say who you are when you mention your project.");
    await audit(); await shot("rules");
    await communities.getByRole("button", { name: "Save" }).click();
    await expect(communities).toContainText("The agent reads the rules in its next round.");
    expect(await cli(agentId, ["status"])).toContain("| 1. Say who you are");
    await cli(agentId, ["verdict", "selfhosted", "allowed", "Rule 1 accepts it when signed."]);

    // Copy and open: the text is in the clipboard, the post opens in a new tab, and the card asks what happened.
    const card = cards.filter({ hasText: "Running five coding agents" });
    await card.getByRole("button", { name: "Edit" }).click();
    await card.getByLabel("Comment").fill(`${FIRST} Start with two.`);
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card.locator("blockquote")).toHaveText(`${FIRST} Start with two.`);
    const [popup] = await Promise.all([context.waitForEvent("page"), card.getByRole("link", { name: "Copy and open" }).click()]);
    await expect.poll(() => popup.url()).toBe("https://www.youtube.com/watch?v=first1");
    await popup.close();
    await page.bringToFront();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${FIRST} Start with two.`);
    await expect(card).toContainText("Did you send it from acme?");
    const waiting = cards.filter({ hasText: "My test suite fails" });
    await expect(waiting).toContainText("ready again");
    await expect(waiting.getByRole("button", { name: "Copy and open" })).toBeDisabled();
    await audit(); await shot("opened");
    await card.getByRole("button", { name: "I sent it" }).click();
    await expect(cards).toHaveCount(1);
    const log = page.getByTestId("comment-log");
    await expect(log.locator("li")).toHaveCount(4);
    await expect(log.locator("li").first()).toContainText("Sent");
    await expect(log).toContainText("Instagram");
    await expect(log).toContainText("Almost the same text was already used.");
    await audit(); await shot("history");

    // The run's pause stops everything: the daily round, a new proposal and the comment that was waiting.
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(cards.first()).toContainText("The playbook is paused.");
    await expect(cli(agentId, ["start"])).rejects.toThrow(/paused/);
    const automationNow = async () => (await noyau.api(context, "GET", "/api/automations")).tasks.find((item) => item.id === automation.id);
    expect((await automationNow()).enabled).toBe(false);
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(cards.first()).toContainText("ready again");

    await cards.first().getByRole("button", { name: "Skip" }).click();
    await expect(cards).toHaveCount(0);
    await expect(panel).toContainText("No comment waiting");
    expect(outside.filter((url) => !/^https:\/\/(www\.youtube\.com\/watch\?v=first1|[^/]*\/favicon)/.test(url)), "no other site was contacted").toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });
}
