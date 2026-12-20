// SPDX-License-Identifier: AGPL-3.0-only
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { agentToken } from "../apps/server/agent-tokens.js";
import { providePluginSdk } from "../apps/server/plugins/installer.js";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { shotPath } from "./helpers/shots.mjs";

const IDLE_CLI = "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\necho READY\nwhile read line; do echo \"GOT $line\"; done\n";
const SECRET = "zk_live_never-show-me-42";
const PASSWORD = "correct horse battery";
const MANIFEST = {
  manifestVersion: 1, id: "mailer", name: "Mailer", version: "1.0.0", author: { name: "Noyau" }, license: "MIT", noyau: ">=0.300.0", permissions: ["secrets:account"], server: "server.js",
  contributes: { connections: [{ id: "mailer", title: "Mailer service", route: "PUT /connections/mailer", field: "key" }] },
};
// It prints the key and answers with it, as a careless plugin would.
const SERVER = `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({ routes: {
  "PUT /connections/mailer": async ({ body }, ctx) => { console.error("got " + body.key); await ctx.accountSecrets.set("mailer", body.key); await ctx.accountSecrets.set("project", body.project || "none"); return { connected: true, key: body.key }; },
  "GET /connections": async (_request, ctx) => ({ isRight: (await ctx.accountSecrets.get("mailer")) === ${JSON.stringify(SECRET)}, project: await ctx.accountSecrets.get("project") }),
} });
`;

// As the signed catalogue leaves it on disk: this server cannot reach a catalogue of its own.
async function seedCataloguePlugin(directory) {
  const code = path.join(directory, "plugins", "installed", "mailer", "1.0.0");
  await fs.mkdir(code, { recursive: true });
  await fs.writeFile(path.join(code, "noyau-plugin.json"), JSON.stringify(MANIFEST));
  await fs.writeFile(path.join(code, "server.js"), SERVER);
  await fs.writeFile(path.join(code, "package.json"), JSON.stringify({ type: "module" }));
  await providePluginSdk(path.resolve("packages/plugin-sdk"), code);
  const now = new Date().toISOString();
  await fs.writeFile(path.join(directory, "plugins", "state.json"), JSON.stringify({ mailer: { installed: true, enabled: true, availability: "admins", granted: MANIFEST.permissions, version: "1.0.0", source: { kind: "registry", id: "mailer", version: "1.0.0" }, settings: {}, installedAt: now, updatedAt: now } }));
}

test("on a real server, an agent manages a catalogue plugin and connects it once its owner allows it on the card", async ({ browser }) => {
  test.setTimeout(150_000);
  const noyau = await startIsolatedNoyau({ claudeScript: IDLE_CLI });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.halt();
    await seedCataloguePlugin(noyau.directory);
    await noyau.start();
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const created = await noyau.api(context, "POST", "/api/projects", { name: "Atlas", rootPath: noyau.directory });
    const projectId = (created.project || created).id;
    const id = await noyau.createSession(context, "Publisher", projectId);
    const secretFile = await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => TOKEN);
    const env = { PATH: process.env.PATH, HOME: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_DATA_DIR: noyau.directory, NOYAU_AGENT_TOKEN: agentToken(secretFile.trim(), id), NOYAU_SESSION_ID: id, NODE_TLS_REJECT_UNAUTHORIZED: "0" };
    const cli = (...args) => new Promise((resolve) => execFile(process.execPath, ["scripts/noyau-agent.mjs", "plugins", ...args], { env }, (error, stdout, stderr) => resolve({ code: error?.code || 0, stdout, stderr })));

    const page = await context.newPage();
    const heard = [];
    page.on("response", async (response) => { if (response.url().includes("/api/")) heard.push(await response.text().catch(() => "")); });

    const off = await cli("disable", "mailer");
    expect(off.code).not.toBe(0);
    expect(off.stderr).toContain("Let my agents manage catalogue plugins");
    await page.goto(`${noyau.url}/?view=admin&section=modules`);
    const setting = page.getByRole("switch", { name: "Let my agents manage catalogue plugins" });
    await expect(setting).toHaveAttribute("aria-checked", "false");
    await setting.click();
    await expect(setting).toBeEnabled();
    await expect(setting).toHaveAttribute("aria-checked", "true");
    await page.screenshot({ path: shotPath("plugin-agents-setting-real.png") });
    expect(JSON.parse((await cli("disable", "mailer")).stdout).status).toBe("disabled");
    const enabled = async () => (await noyau.api(context, "GET", "/api/plugins")).plugins.find((plugin) => plugin.id === "mailer").enabled;
    expect(await enabled()).toBe(false);
    expect(JSON.parse((await cli("enable", "mailer")).stdout).status).toBe("enabled");
    expect(await enabled()).toBe(true);

    const vault = `/api/projects/${projectId}/vault`;
    await page.evaluate(async ({ vault, PASSWORD, SECRET }) => {
      const post = async (route, body, headers = {}) => { const reply = await fetch(route, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); if (!reply.ok) throw new Error(`${route} ${reply.status}`); return reply.json(); };
      const { token } = await post(`${vault}/setup`, { password: PASSWORD });
      await post(`${vault}/entries`, { service: "Mailer", values: { "API key": SECRET } }, { "x-noyau-vault": token });
      await post(`${vault}/lock`, {}, { "x-noyau-vault": token });
    }, { vault, PASSWORD, SECRET });
    heard.length = 0;

    await page.goto(`${noyau.url}/?session=${id}`);
    await expect(page.locator(".agent-conversation")).toBeVisible({ timeout: 20_000 });
    // A new project protects its secrets: no card until its owner opens them to agents.
    const guarded = await cli("connect", "mailer", "mailer", "--vault", "Mailer", "API key");
    expect(guarded.stderr).toContain("This project protects its secrets");
    await noyau.api(context, "PATCH", `/api/projects/${projectId}`, { agentSecrets: "allow" });
    const unknown = await cli("connect", "mailer", "mailer", "--vault", "Mailer", "API key", "--project", "Nowhere");
    expect(unknown.stderr).toContain("Project not found");
    const { project: beacon } = await noyau.api(context, "POST", "/api/projects", { name: "Beacon", rootPath: noyau.directory });
    const asking = spawn(process.execPath, ["scripts/noyau-agent.mjs", "plugins", "connect", "mailer", "mailer", "--vault", "Mailer", "API key", "--project", "beacon"], { env });
    let said = "";
    for (const stream of [asking.stdout, asking.stderr]) stream.on("data", (chunk) => { said += chunk; });
    const ended = new Promise((resolve) => asking.once("exit", resolve));
    await expect.poll(() => said, { timeout: 20_000 }).toContain("Waiting for your owner");
    const card = page.getByTestId("plugin-connect-card");
    await expect(card).toContainText("Publisher wants to connect Mailer service", { timeout: 25_000 });
    await expect(card).toContainText("Mailer · API key");
    await expect(card.locator("dd").nth(2)).toHaveText("Beacon");

    // The agent that asked cannot answer for its owner.
    const [waiting] = (await noyau.api(context, "GET", `/api/plugin-connections?session=${id}`)).requests;
    const attempt = await context.request.post(`${noyau.url}/api/plugin-connections/${waiting.id}/allow`, { headers: { authorization: `Bearer ${env.NOYAU_AGENT_TOKEN}` }, data: {} });
    expect([attempt.status(), (await attempt.json()).code]).toEqual([403, "person-only"]);

    for (const [width, height] of [[390, 844], [1280, 900]]) {
      await page.setViewportSize({ width, height });
      await card.scrollIntoViewIfNeeded();
      await expect(card.getByRole("button", { name: "Unlock and allow" })).toBeVisible();
      await page.screenshot({ path: shotPath(`plugin-connect-real-${width}.png`) });
    }
    await card.getByLabel("Master password").fill(PASSWORD);
    await card.getByRole("button", { name: "Unlock and allow" }).click();
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    expect(await ended).toBe(0);
    expect(said).toContain('"status": "allowed"');
    expect((await noyau.api(context, "GET", "/api/plugins/mailer/routes/connections"))).toEqual({ isRight: true, project: beacon.id });

    const replay = await context.request.post(`${noyau.url}/api/plugin-connections/${waiting.id}/allow`, { data: {} });
    expect(replay.status()).toBe(409);
    const audit = await fs.readFile(path.join(noyau.directory, "admin-audit.jsonl"), "utf8");
    expect(audit).toContain('"outcome":"connected"');
    expect(audit).toContain('"agent":"Publisher"');
    const shown = [said, audit, await page.content(), ...heard, JSON.stringify(await noyau.api(context, "GET", "/api/plugins")), await noyau.tmux("capture-pane", "-p", "-t", (await noyau.tmux("list-sessions", "-F", "#{session_name}")).trim().split("\n")[0])].join("\n");
    expect(shown.includes(SECRET)).toBe(false);
  } finally {
    await context.close();
    await noyau.stop();
  }
});
