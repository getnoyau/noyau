// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { agentToken } from "../apps/server/agent-tokens.js";
import { providePluginSdk } from "../apps/server/plugins/installer.js";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// A brand account playbook ends connected in Social: the founder only authorizes the account in Zernio (and holds the key);
// the agent links it through the connection request (the owner's card) and Social then reads the account. Zernio here is a fake
// plugin route inside the isolated server: no real network, no real post.
const IDLE_CLI = "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\necho READY\nwhile read line; do echo \"GOT $line\"; done\n";
const KEY = "zk_fake_never-show-me-7";
const PASSWORD = "correct horse battery";
const MANIFEST = {
  manifestVersion: 1, id: "noyau-social", name: "Social", version: "1.0.0", author: { name: "Noyau" }, license: "MIT", noyau: ">=0.300.0", permissions: ["secrets:account"], server: "server.js",
  contributes: { connections: [{ id: "zernio", title: "Zernio", route: "PUT /connections/zernio", field: "key", create: "zernio" }] },
};
// The fake Zernio: it knows one connected X account and shows it only to the right key.
const SERVER = `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({ routes: {
  "PUT /connections/zernio": async ({ body }, ctx) => { await ctx.accountSecrets.set("zernio", body.key); await ctx.accountSecrets.set("project", body.project || "none"); return { connected: true }; },
  "GET /accounts": async (_request, ctx) => ((await ctx.accountSecrets.get("zernio")) === ${JSON.stringify(KEY)} ? { project: await ctx.accountSecrets.get("project"), accounts: [{ network: "x", handle: "fakebrand", followers: 12 }] } : { accounts: [] }),
} });
`;

async function seedSocialPlugin(directory) {
  const code = path.join(directory, "plugins", "installed", "noyau-social", "1.0.0");
  await fs.mkdir(code, { recursive: true });
  await fs.writeFile(path.join(code, "noyau-plugin.json"), JSON.stringify(MANIFEST));
  await fs.writeFile(path.join(code, "server.js"), SERVER);
  await fs.writeFile(path.join(code, "package.json"), JSON.stringify({ type: "module" }));
  await providePluginSdk(path.resolve("packages/plugin-sdk"), code);
  const now = new Date().toISOString();
  await fs.writeFile(path.join(directory, "plugins", "state.json"), JSON.stringify({ "noyau-social": { installed: true, enabled: true, availability: "admins", granted: MANIFEST.permissions, version: "1.0.0", source: { kind: "registry", id: "noyau-social", version: "1.0.0" }, installedAt: now, updatedAt: now } }));
}

test("on a real server, the X account playbook ends linked in Social with one human step", async ({ browser }) => {
  test.setTimeout(180_000);
  const noyau = await startIsolatedNoyau({ claudeScript: IDLE_CLI });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.halt();
    await seedSocialPlugin(noyau.directory);
    await noyau.start();
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const created = await noyau.api(context, "POST", "/api/projects", { name: "Atlas", rootPath: noyau.directory });
    const projectId = (created.project || created).id;
    await noyau.api(context, "PATCH", `/api/projects/${projectId}`, { agentSecrets: "allow" });
    const id = await noyau.createSession(context, "Publisher", projectId);
    const secretFile = await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => "");
    const env = { PATH: process.env.PATH, HOME: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_DATA_DIR: noyau.directory, NOYAU_AGENT_TOKEN: agentToken(secretFile.trim(), id), NOYAU_SESSION_ID: id, NODE_TLS_REJECT_UNAUTHORIZED: "0" };
    const page = await context.newPage();
    const base = `/api/projects/${projectId}/playbooks`;

    // The run, with the Connect to Social stage on (its default answer).
    const started = await noyau.api(context, "POST", base, { playbookId: "x-account", inputs: { brand: "Fake Brand", email: "brand@example.test", handles: "fakebrand", language: "en" } });
    const run = started.run;
    expect(run.settings.connectSocial).toBe("yes");
    expect(run.stages.at(-1).id).toBe("connect");
    expect(run.founder.minutes).toBeGreaterThan(0);

    // The agent's side of the account steps, then the only human step of the stage.
    const steps = (await noyau.api(context, "GET", `${base}/${run.id}`)).steps;
    for (const step of steps.filter((item) => item.kind !== "access" && item.stage !== "connect")) await noyau.api(context, "POST", `${base}/${run.id}/steps/${step.id}`, { state: "done" });
    await noyau.api(context, "POST", `${base}/${run.id}/steps/social-route`, { state: "done" });

    // The key goes to the vault by the founder, never through chat; the playbook then asks for nothing else.
    await page.goto(`${noyau.url}/?session=${id}`);
    await expect(page.locator(".agent-conversation")).toBeVisible({ timeout: 20_000 });
    await page.evaluate(async ({ vault, PASSWORD, KEY }) => {
      const post = async (route, body, headers = {}) => { const reply = await fetch(route, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); if (!reply.ok) throw new Error(`${route} ${reply.status}`); return reply.json(); };
      const { token } = await post(`${vault}/setup`, { password: PASSWORD });
      await post(`${vault}/entries`, { service: "Zernio", values: { ZERNIO_API_KEY: KEY } }, { "x-noyau-vault": token });
      await post(`${vault}/lock`, {}, { "x-noyau-vault": token });
    }, { vault: `/api/projects/${projectId}/vault`, PASSWORD, KEY });
    await noyau.api(context, "POST", base, { playbookId: "x-account" });
    const todo = (await noyau.api(context, "GET", `/api/projects/${projectId}/todo-founder`)).items.filter((item) => item.runId === run.id);
    expect(todo.map((item) => item.id), "the key is in the vault: only the human authorization is left").toEqual(["zernio-account"]);

    // "Connect your social accounts" waits for the same key in Social: it is in the vault, not given yet.
    const { run: accounts } = await noyau.api(context, "POST", base, { playbookId: "connect-social" });
    const linkState = async () => (await noyau.api(context, "GET", `${base}/${accounts.id}`)).steps.find((step) => step.id === "social-link").state;
    expect(await linkState()).toBe("todo");

    // The founder authorizes the account in Zernio, then the agent links it: the owner allows on the card.
    await noyau.api(context, "POST", `${base}/${run.id}/steps/zernio-account`, { state: "done" });
    const asking = spawn(process.execPath, ["scripts/noyau-agent.mjs", "plugins", "connect", "noyau-social", "zernio", "--vault", "Zernio", "ZERNIO_API_KEY", "--project", "Atlas"], { env });
    let said = "";
    for (const stream of [asking.stdout, asking.stderr]) stream.on("data", (chunk) => { said += chunk; });
    const ended = new Promise((resolve) => asking.once("exit", resolve));
    await expect.poll(() => said, { timeout: 20_000 }).toContain("Waiting for your owner");
    const card = page.getByTestId("plugin-connect-card");
    await expect(card).toContainText("Zernio", { timeout: 25_000 });
    await card.getByLabel("Master password").fill(PASSWORD);
    await card.getByRole("button", { name: "Unlock and allow" }).click();
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    expect(await ended).toBe(0);
    await expect.poll(linkState, { message: "the owner's OK gave the key to Social" }).toBe("done");
    await noyau.api(context, "POST", `${base}/${run.id}/steps/social-link`, { state: "done" });

    // Social reads the account: the figures appear, then the agent closes the run.
    const social = await noyau.api(context, "GET", "/api/plugins/noyau-social/routes/accounts");
    expect(social.accounts).toEqual([{ network: "x", handle: "fakebrand", followers: 12 }]);
    await noyau.api(context, "POST", `${base}/${run.id}/steps/social-verify`, { state: "done" });
    const done = await noyau.api(context, "GET", `${base}/${run.id}`);
    expect(done.founder.left).toBe(0);
    expect(done.steps.filter((step) => step.stage === "connect").every((step) => ["done", "skipped"].includes(step.state))).toBe(true);
    expect(JSON.stringify([said, await page.content()]).includes(KEY)).toBe(false);

    // The run page: who does each step and the founder's time, clean at both widths.
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${noyau.url}/?view=playbooks`);
      await expect(page.locator(".pb-view")).toBeVisible({ timeout: 20_000 });
      await page.locator(".pb-runcard").filter({ hasText: "X brand account" }).first().click();
      await expect(page.getByRole("region", { name: "Progress" })).toContainText(/Connect to Social\s*5\/5/);
      await page.getByRole("tab", { name: "Steps" }).click();
      // Every step of the stage depends on one answer: its button shows once, at the heading.
      await expect(page.getByTestId("playbook-stage-answer")).toHaveCount(1);
      const connect = page.locator(".pb-plan-stage").filter({ hasText: "Connect to Social" });
      await expect(connect.getByTestId("playbook-stage-answer")).toHaveCount(1);
      await expect(connect.getByTestId("playbook-step-answer")).toHaveCount(0);
      await expect(page.locator(".pb-who").first()).toBeVisible({ timeout: 20_000 });
      expect(await auditUi(page, { scope: ".pb-view" }), `${width}px`).toEqual([]);
      await page.screenshot({ path: shotPath(`playbook-social-connect-${width}.png`, process.env.NOYAU_SHOTS_DIR), fullPage: true });
    }
  } finally {
    await context.close();
    await noyau.stop();
  }
});
