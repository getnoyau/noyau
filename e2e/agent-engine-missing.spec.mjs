// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// A sleeping agent whose engine was removed (moved to a computer without it): kept, says why, never loses its conversation.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const CLI = '#!/bin/sh\n[ "$1" = "--version" ] && { echo "9.9.9 (fake)"; exit 0; }\nprintf "› \\n? for shortcuts\\n"\nexec cat\n';
const QUESTION = "Please draw the launch page.";
const ANSWER = "The launch page is drawn.";

test("a sleeping agent with a missing engine stays with its conversation, through a switch and an archive", async ({ browser }) => {
  test.setTimeout(300_000);
  const tools = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-missing-engine-"));
  const codex = path.join(tools, "codex");
  await fs.writeFile(codex, CLI, { mode: 0o700 });
  const noyau = await startIsolatedNoyau({ claudeScript: CLI, env: { CODEX_BIN: codex }, isolateNode: true });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
    await noyau.login(context);
    context.setDefaultTimeout(45_000);
    const { session } = await noyau.api(context, "POST", "/api/sessions", { name: "Painter", assistant: "codex", cwd: noyau.directory });
    // Put to sleep with a conversation, then the engine is gone from the computer.
    await noyau.halt();
    await noyau.tmux("kill-server").catch(() => {});
    const file = path.join(noyau.directory, "sessions.json");
    const stored = JSON.parse(await fs.readFile(file, "utf8"));
    const at = new Date().toISOString();
    Object.assign(stored[session.id], { hibernatedAt: at, conversationHistory: [{ role: "user", text: QUESTION, at }, { role: "assistant", text: ANSWER, at }] });
    await fs.writeFile(file, JSON.stringify(stored));
    await fs.rm(codex);
    await noyau.start();

    const listed = async (id) => (await noyau.api(context, "GET", "/api/sessions")).sessions.find((item) => item.id === id);
    const page = await context.newPage();
    const card = page.locator(".agent-launch-error");
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${noyau.url}/?session=${session.id}`);
      await expect(card).toContainText("Codex n'est pas installé sur cet ordinateur", { timeout: 60_000 });
      await expect(card.getByRole("button", { name: "Installer Codex" })).toBeVisible();
      await expect(card.getByRole("button", { name: "Continuer avec Claude" })).toBeVisible();
      await expect(page.getByText(ANSWER).filter({ visible: true }).first()).toBeVisible();
      expect(await auditUi(page, { scope: ".agent-launch-error" })).toEqual([]);
      // The card keeps the usual gap above the message box.
      const [above, below] = await Promise.all([card.boundingBox(), page.locator(".agent-chat-compose").boundingBox()]);
      expect(below.y - above.y - above.height).toBeGreaterThanOrEqual(6);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/engine-missing-${width}.png`, animations: "disabled" });
    }
    expect((await listed(session.id)).agentStatus.launchError).toMatchObject({ code: "engine_not_installed", engine: "codex" });

    // Closed then restored while the engine is still missing: the agent comes back, with every message.
    const closing = await context.newPage();
    await closing.goto(`${noyau.url}/version.json`);
    expect(await closing.evaluate(async (id) => (await fetch(`/api/sessions/${id}`, { method: "DELETE" })).status, session.id)).toBe(204);
    await closing.close();
    const { session: restored } = await noyau.api(context, "POST", `/api/agents/archives/${session.id}/restore`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${noyau.url}/?session=${restored.id}`);
    await expect(card).toContainText("Codex n'est pas installé sur cet ordinateur", { timeout: 60_000 });
    await expect(page.getByText(QUESTION).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(ANSWER).filter({ visible: true }).first()).toBeVisible();

    // Moved to the engine that is there: it receives the conversation.
    await card.getByRole("button", { name: "Continuer avec Claude" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Basculer", exact: true }).click();
    await expect.poll(async () => (await listed(restored.id))?.assistant, { timeout: 60_000 }).toBe("claude");
    expect((await listed(restored.id)).agentStatus.launchError).toBeUndefined();
    await expect(card).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByText(ANSWER).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("Aucun historique", { exact: false })).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/engine-missing-switched.png`, animations: "disabled" });
    await context.close();
  } finally {
    await noyau.stop();
    await fs.rm(tools, { recursive: true, force: true });
  }
});
