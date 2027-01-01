// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import https from "node:https";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { auditUi } from "./ui-audit.mjs";
import { shortTmpDir } from "../apps/server/test-support/short-tmp.js";
import { killTmuxServer } from "../apps/server/test-support/killed.js";

// A Codex install broken like on 2026-12-09: new agents must not vanish, they fall back or stay with the error.
const exec = promisify(execFile);
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const BROKEN = "Error: Missing optional dependency @openai/codex-linux-x64. Reinstall Codex: npm install -g @openai/codex@latest";

async function port() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const number = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return number;
}
async function ready(portNumber) {
  return new Promise((resolve) => {
    const request = https.get({ hostname: "127.0.0.1", port: portNumber, path: "/version.json", rejectUnauthorized: false, timeout: 500 }, (response) => { response.resume(); resolve(response.statusCode === 200); });
    request.on("error", () => resolve(false));
    request.on("timeout", () => request.destroy());
  });
}

test("a CLI that dies at launch: fallback reported, strict agent kept with its error, CLI waits", async ({ browser }) => {
  test.setTimeout(300_000);
  const directory = await shortTmpDir("noyau-launch-e2e-");
  const claude = path.join(directory, "fake-claude");
  await fs.writeFile(claude, '#!/bin/sh\n[ "$1" = "--version" ] && { echo "9.9.9 (fake)"; exit 0; }\nprintf "? for shortcuts\\n"\nexec cat\n', { mode: 0o700 });
  // First version check passes (the engine looks fine), then every start fails like the broken install.
  // Laid out like a global npm install, with a fake npm that puts a working version in its place.
  const npmPrefix = path.join(directory, "npm");
  const packageBin = path.join(npmPrefix, "lib/node_modules/@openai/codex/bin");
  const codex = path.join(npmPrefix, "bin/codex");
  await fs.mkdir(packageBin, { recursive: true });
  await fs.mkdir(path.join(npmPrefix, "bin"));
  await fs.writeFile(path.join(packageBin, "../package.json"), '{"version":"0.99.0"}');
  await fs.symlink("../lib/node_modules/@openai/codex/bin/codex.js", codex);
  await fs.writeFile(path.join(npmPrefix, "bin/npm"), `#!/bin/sh
while [ $# -gt 0 ]; do [ "$1" = "--prefix" ] && prefix=$2; shift; done
package="$prefix/lib/node_modules/@openai/codex"
mkdir -p "$package/bin" "$prefix/bin"
echo '{"version":"0.99.0"}' > "$package/package.json"
printf '#!/bin/sh\\n[ "$1" = "--version" ] && { echo 0.99.0; exit 0; }\\nprintf "? for shortcuts\\\\n"\\nexec cat\\n' > "$package/bin/codex.js"
chmod 755 "$package/bin/codex.js"
ln -s ../lib/node_modules/@openai/codex/bin/codex.js "$prefix/bin/codex"
`, { mode: 0o755 });
  await fs.writeFile(path.join(packageBin, "codex.js"), `#!/bin/sh\nfail() { printf '%s\\n' "file:///usr/lib/node_modules/@openai/codex/bin/codex.js:100" "    throw new Error(" "${BROKEN}" >&2; exit 1; }\nif [ "$1" = "--version" ]; then [ -f "${directory}/checked" ] && fail; touch "${directory}/checked"; echo "0.99.0"; exit 0; fi\nfail\n`, { mode: 0o700 });
  await fs.writeFile(path.join(directory, "access-token"), "isolated-test-only");
  await fs.writeFile(path.join(directory, "profiles.json"), JSON.stringify({ admin: { name: "Test", primary: true, theme: "noyau", setupPending: false } }));
  const bin = path.join(directory, "bin");
  await fs.mkdir(bin);
  await fs.symlink(process.execPath, path.join(bin, "node"));
  const mainPort = await port();
  let securePort = await port();
  while (securePort === mainPort) securePort = await port();
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: directory, TMUX_TMPDIR: directory, NOYAU_WORKSPACE_ROOT: directory, NOYAU_POWER: "off", NOYAU_AUTO_ENGINE_UPDATE: "0", NOYAU_DATA_DIR: directory, NOYAU_TOKEN: "isolated-test-only", NOYAU_URL: `https://127.0.0.1:${mainPort}`, PORT: String(mainPort), HOST: "127.0.0.1", NOYAU_HTTPS_PORT: String(securePort), CLAUDE_BIN: claude, CODEX_BIN: codex, NODE_ENV: "production" };
  for (const key of ["TMUX", "TMUX_PANE", "NOYAU_TLS_CERT", "NOYAU_TLS_KEY", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "NOYAU_AGENT_TOKEN", "NOYAU_SESSION_ID"]) delete env[key];
  const server = spawn(process.execPath, ["apps/server/index.js"], { cwd: process.cwd(), env, stdio: "ignore" });
  const cli = async (...args) => {
    try { const { stdout, stderr } = await exec(process.execPath, ["scripts/noyau-agent.mjs", ...args], { env: { ...env, NOYAU_API_URL: `https://127.0.0.1:${mainPort}` } }); return { code: 0, stdout, stderr }; }
    catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
  };
  try {
    await expect.poll(() => ready(mainPort), { timeout: 15_000 }).toBe(true);

    // No engine named: codex is preferred, dies at launch, the agent is started again on claude and the CLI says so.
    const first = await cli("create", "--name", "Helper", "--cwd", directory, "--prompt", "hello", "--local");
    const created = JSON.parse(first.stdout);
    expect(created.success).toBe(true);
    expect(created.agent.assistant).toBe("claude");
    expect(created.engineFallback).toEqual({ from: "codex", to: "claude", reason: `engine failed to start: ${BROKEN}` });
    expect(first.stderr).toContain("Engine fallback for Helper: codex -> claude");

    // The founder named codex: kept, never silently gone, with the CLI's error line; the CLI fails.
    const strict = await cli("create", "--name", "Pinned", "--assistant", "codex", "--engine-strict", "--cwd", directory, "--prompt", "hello", "--local");
    expect(strict.code).toBe(1);
    const kept = JSON.parse(strict.stdout);
    expect(kept.success).toBe(false);
    expect(kept.agent.state).toBe("error");
    expect(kept.launchError).toEqual({ engine: "codex", message: BROKEN });
    expect(strict.stderr).toContain(`Launch failed: codex did not start (${BROKEN})`);
    const listed = JSON.parse((await cli("list")).stdout);
    const pinned = listed.find((agent) => agent.name === "Pinned");
    expect(pinned).toMatchObject({ assistant: "codex", status: "error", statusLabel: "Failed to start", launchError: BROKEN });
    expect(listed.find((agent) => agent.name === "Helper")?.assistant).toBe("claude");
    const screen = (await exec("tmux", ["capture-pane", "-pJ", "-t", kept.agent.sessionId], { env })).stdout;
    expect(screen).toContain("codex failed to start:");
    expect(screen).toContain(BROKEN);

    // The interface shows the error state and line.
    for (const [width, height, theme] of [[1280, 800, "dark"], [390, 844, "light"]]) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, locale: "en-US" });
      const themeId = theme === "light" ? "light" : "noyau";
      await context.addInitScript((value) => localStorage.setItem("noyau:theme", value), themeId);
      const page = await context.newPage();
      await page.goto(`https://127.0.0.1:${mainPort}/`);
      await page.evaluate(async () => { await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "isolated-test-only" }) }); });
      // The profile's theme replaces the stored one after sign-in: set both, or the light run is dark.
      const themed = await page.evaluate(async (value) => (await fetch("/api/profiles/admin", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ theme: value }) })).status, themeId);
      expect(themed).toBe(200);
      const status = await page.evaluate(async (id) => (await (await fetch("/api/sessions")).json()).sessions.find((session) => session.id === id)?.agentStatus, kept.agent.sessionId);
      expect(status).toMatchObject({ state: "error", label: "Failed to start", detail: BROKEN });
      await page.goto(`https://127.0.0.1:${mainPort}/?session=${kept.agent.sessionId}`);
      // Under load the session view and terminal replay are slow: wait on each explicitly (getByText could match the aria-hidden xterm rows; the terminal wraps the long line).
      await expect(page.locator(".agent-launch-error")).toBeVisible({ timeout: 60_000 });
      await expect(page.locator(".agent-launch-error")).toContainText("Missing optional dependency @openai/codex-linux-x64", { timeout: 60_000 });
      await expect(page.locator(".agent-launch-error")).not.toContainText("npm install");
      await expect(page.getByRole("button", { name: "Repair engine" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", themeId);
      // The fake CLI's version also raises the (unrelated) engine-update bar: audit the new line only.
      expect(await auditUi(page, { scope: ".agent-launch-error" })).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/launch-failed-${width}-${theme}.png`, animations: "disabled" });
      // Nothing is sent to the terminal while it is hidden behind the conversation: show it first.
      const terminal = width > 760 ? page.getByRole("complementary", { name: "Side panel" }).getByRole("button", { name: "Terminal", exact: true }) : page.getByRole("button", { name: "Show terminal" }).filter({ visible: true }).first();
      await terminal.click({ timeout: 30_000 });
      await expect(page.locator(".xterm-rows").first()).toContainText("Reinstall Codex", { timeout: 60_000 });
      if (theme === "light") {
        // One click reinstalls the engine and starts the agent again.
        await page.reload();
        await page.getByRole("button", { name: "Repair engine" }).click();
        await expect.poll(() => page.evaluate(async (id) => (await (await fetch("/api/sessions")).json()).sessions.find((session) => session.id === id)?.agentStatus?.launchError ?? null, kept.agent.sessionId), { timeout: 60_000 }).toBe(null);
        await expect(page.getByRole("button", { name: "Repair engine" })).toHaveCount(0);
        expect((await exec(codex, ["--version"])).stdout).toContain("0.99.0");
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/launch-repaired-${width}-${theme}.png`, animations: "disabled" });
      }
      await context.close();
    }
  } finally {
    server.kill("SIGTERM");
    killTmuxServer(env);
    await fs.rm(directory, { recursive: true, force: true });
  }
});
