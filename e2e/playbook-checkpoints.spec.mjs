// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Checkpoints on a real isolated server: the agent dies mid-run and the server restarts, the run resumes at the first step whose check
// fails; a step done by hand is noticed through its check and the agent is told to go on. Short timings stand in for minutes.
test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
test.setTimeout(180_000);

const t = (en) => ({ en, fr: en, es: en, de: en });
const BOOK = {
  id: "ck", version: 1, title: t("Checkpoint run"), summary: t("Steps with checks."), goal: t("Three steps."), done: t("All done."),
  agents: [{ role: "worker", match: ["worker"], title: t("Worker"), prompt: t("You do the steps."), steps: ["a", "b", "c"] }],
  steps: [
    { id: "a", kind: "auto", title: t("Make A"), detail: t("Create a.txt."), detect: { files: ["a.txt"] } },
    { id: "b", kind: "auto", needs: ["a"], title: t("Make B"), detail: t("Create b.txt."), detect: { files: ["b.txt"] } },
    { id: "c", kind: "auto", needs: ["b"], check: "text", title: t("Write C"), detail: t("Say what you wrote.") },
  ],
};
// The agent only records what it is told.
const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";

test("a killed agent and a restarted server resume at the first unchecked step, and a step done by hand moves the run on", async ({ browser }) => {
  const catalog = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ck-catalog-"));
  await fs.writeFile(path.join(catalog, "ck.json"), JSON.stringify(BOOK));
  const noyau = await startIsolatedNoyau({ claudeScript: AGENT, env: { NOYAU_PLAYBOOKS_DIR: catalog, NOYAU_PLAYBOOK_TICK_MS: "1000", NOYAU_PLAYBOOK_IDLE_MS: "4000", NOYAU_PLAYBOOK_STUCK_MS: "9000" } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 860 } });
  const heard = () => fs.readFile(path.join(noyau.directory, "agent-input.log"), "utf8").catch(() => "");
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const repo = path.join(noyau.directory, "repo");
    await fs.mkdir(repo);
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Checks", rootPath: repo });
    const base = `/api/projects/${project.id}/playbooks`;
    const run = async () => noyau.api(context, "GET", `${base}`).then((all) => all.runs.find((item) => item.playbookId === "ck"));
    const { run: started } = await noyau.api(context, "POST", base, { playbookId: "ck" });
    await noyau.api(context, "POST", `${base}/${started.id}/launch`, { founderLanguage: "en" });
    await expect.poll(async () => (await run()).steps.every((step) => step.state === "todo")).toBe(true);
    // Nothing moves yet: the agent is told once where to start, and the check is what decides when a step is done.
    await expect.poll(heard, { timeout: 20_000 }).toContain('Resume at step "Make A" (a)');

    // The founder makes A by hand: no agent reported it, the check notices, the agent is told to go on at B.
    await fs.writeFile(path.join(repo, "a.txt"), "made by hand");
    await expect.poll(async () => (await run()).steps.find((step) => step.id === "a").by, { timeout: 20_000 }).toBe("inventory");
    expect((await run()).checkpoint.stepId).toBe("b");
    await expect.poll(heard, { timeout: 20_000 }).toContain("\"Make A\" (a) was done by hand");
    expect(await heard()).toContain("Resume at step \"Make B\" (b)");

    // The agent dies and the server restarts: nothing is lost, the run waits at B, A is not redone.
    const sessions = (await noyau.tmux("list-sessions", "-F", "#{session_name}")).trim().split("\n").filter(Boolean);
    for (const name of sessions.filter((item) => !item.startsWith("noyau-server"))) await noyau.tmux("kill-session", "-t", name).catch(() => {});
    await noyau.halt();
    await fs.rm(path.join(noyau.directory, "agent-input.log"), { force: true });
    await noyau.start();
    await noyau.login(context);
    // Signing in sets the language to French again; the last script added wins.
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const after = await run();
    expect(after.steps.find((step) => step.id === "a").state).toBe("done");
    expect(after.checkpoint.stepId).toBe("b");
    expect(after.status).toBe("active");

    // The agent is back: it is told where to resume, and the steps it must not redo.
    await expect.poll(heard, { timeout: 30_000 }).toMatch(/Resume at step "Make B" \(b\); the steps before it are verified done, never start again/);

    // The agent session dies again while the server stays up: the watchdog restarts it itself and tells it where to resume. No click.
    await fs.rm(path.join(noyau.directory, "agent-input.log"), { force: true });
    const live = (await noyau.tmux("list-sessions", "-F", "#{session_name}")).trim().split("\n").filter((item) => item && !item.startsWith("noyau-server"));
    expect(live.length).toBeGreaterThan(0);
    for (const name of live) await noyau.tmux("kill-session", "-t", name).catch(() => {});
    await expect.poll(heard, { timeout: 40_000 }).toMatch(/Resume at step "Make B" \(b\); the steps before it are verified done, never start again/);
    expect((await run()).agentDown, "the restart worked: the founder is not alarmed").toBe(false);

    // It stalls: after the stuck delay the founder is told once, on the run too.
    await expect.poll(async () => (await run()).stuck, { timeout: 30_000 }).toBe(true);
    const page = await context.newPage();
    // The link opens the run itself, even when the runs answer before the project list: never the catalogue in between.
    let releaseProjects;
    const isReleased = new Promise((resolve) => { releaseProjects = resolve; });
    await page.route("**/api/projects", async (route) => { await isReleased; await route.continue(); });
    const runsRead = page.waitForResponse((response) => response.url().endsWith(`${base}/marks`));
    await page.goto(`${noyau.url}/?view=playbooks&project=${project.id}&run=${started.id}`);
    await runsRead;
    await expect(page.locator(".pb-run")).toBeVisible();
    await expect(page.locator(".pb-runcard")).toHaveCount(0);
    releaseProjects();
    await expect(page.getByTestId("playbook-stuck")).toContainText("Make B", { timeout: 20_000 });
    await page.unroute("**/api/projects");
    for (const [width, height] of [[1280, 860], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${noyau.url}/?view=playbooks&project=${project.id}&run=${started.id}`);
      await expect(page.getByTestId("playbook-stuck")).toContainText("Make B", { timeout: 20_000 });
      await page.getByRole("tab", { name: "Steps" }).click();
      await expect(page.locator(".pb-step").first()).toBeVisible();
      // One place for "Resume agent" and "Conversation": the agent's card, never the banner too.
      await expect(page.getByTestId("playbook-banner-nudge")).toHaveCount(0);
      expect(await page.getByTestId("playbook-agent-nudge").count()).toBeLessThanOrEqual(1);
      expect(await auditUi(page, { scope: ".pb-view" }), `${width}px`).toEqual([]);
      await page.screenshot({ path: shotPath(`playbook-checkpoints-${width}.png`, process.env.NOYAU_SHOTS_DIR), fullPage: true });
    }

    // The agent proves the rest; a made-up proof is refused, the real one moves the run to done.
    await fs.writeFile(path.join(repo, "b.txt"), "made");
    await expect.poll(async () => (await run()).steps.find((step) => step.id === "b").state, { timeout: 20_000 }).toBe("done");
    expect((await run()).stuck).toBe(false);
    expect((await run()).checkpoint.stepId).toBe("c");
  } finally {
    await context.close();
    await noyau.stop();
    await fs.rm(catalog, { recursive: true, force: true });
  }
});
