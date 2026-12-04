// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Long agent lists render in lazy blocks; long chats open on their tail and read older pages from the server on demand.
// Give lazy blocks time to mount after each scroll.
const LAZY_BLOCK_WAIT_MS = 150;
const AGENTS = 120, CHAT = 400;
const stored = Object.fromEntries(Array.from({ length: AGENTS }, (_, i) => [`idle-agent-${i}`, { profileId: "admin", name: `Idle agent ${i + 1}`, assistant: "claude", createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }]));
Object.assign(stored["idle-agent-0"], { name: "Long chat", agentSessionId: "long-chat", cwd: "/tmp" });
// Padded tool results keep the file large enough that the server reads only its tail at first.
const transcript = Array.from({ length: CHAT }, (_, i) => {
  const timestamp = new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString();
  return (i % 2 ? [
    { type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "tool_use", id: `tool-${i}`, name: "Read", input: { file_path: `/tmp/file-${i}.js` } }] } },
    { type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tool-${i}`, content: "x".repeat(30_000) }] } },
    { type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "text", text: `Answer ${i + 1}: done.` }] } },
  ] : [{ type: "user", timestamp, message: { role: "user", content: `Message ${i + 1}: please continue` } }]).map((line) => JSON.stringify(line)).join("\n");
}).join("\n") + "\n";

let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(150_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", files: { "sessions.json": JSON.stringify(stored) } });
  // Only agents with a running tmux session are listed.
  for (const id of Object.keys(stored)) await noyau.tmux("new-session", "-d", "-s", id, "-c", noyau.directory, "sleep 86400");
  await fs.mkdir(path.join(noyau.directory, ".claude", "projects", "-tmp"), { recursive: true });
  await fs.writeFile(path.join(noyau.directory, ".claude", "projects", "-tmp", "long-chat.jsonl"), transcript);
});
test.afterAll(async () => { await noyau?.stop(); });

async function open(browser, url, viewport = { width: 1280, height: 800 }, theme = "noyau") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  await noyau.api(context, "PUT", "/api/setup", { completed: true });
  await seedStorage(context, { theme });
  const page = await context.newPage();
  await page.goto(`${noyau.url}${url}`);
  return { context, page };
}

test("long agent list: lazy blocks mount on scroll and keep the active agent", async ({ browser }) => {
  const last = `idle-agent-${AGENTS - 1}`;
  const { context, page } = await open(browser, `/?session=${last}`);
  const sidebar = page.locator(".ny-thread-row").first();
  await expect(sidebar).toBeVisible({ timeout: 30_000 });
  // The active agent sits far down the list but is rendered at once.
  await expect(page.locator(".ny-thread-row", { hasText: `Idle agent ${AGENTS}` }).first()).toBeAttached();
  const rows = await page.locator(".ny-thread-row").count();
  expect(rows).toBeLessThan(AGENTS);
  expect(await page.locator(".lazy-list-spacer").count()).toBeGreaterThan(0);
  // Scrolling to the end mounts every block.
  for (let i = 0; i < 40 && await page.locator(".lazy-list-spacer").count(); i++) {
    await page.locator(".ny-thread-row").last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(LAZY_BLOCK_WAIT_MS);
  }
  expect(await page.locator(".ny-thread-row").count()).toBeGreaterThanOrEqual(AGENTS);
  await context.close();
});

test("long chat: opens on the tail, then reads older pages from the server", async ({ browser }) => {
  const { context, page } = await open(browser, "/?session=idle-agent-0");
  const chat = page.locator(".agent-chat-markdown", { hasText: `Answer ${CHAT}: done.` });
  await expect(chat).toBeVisible({ timeout: 30_000 });
  const first = await noyau.api(context, "GET", "/api/sessions/idle-agent-0/conversation?limit=20");
  expect(first.more).toBe(true);
  expect(first.messages.length).toBeLessThan(80);
  const older = page.locator(".agent-chat-older");
  // Past the first tail read, the button keeps fetching deeper pages.
  for (let i = 0; i < 4; i++) {
    await expect(older).toBeVisible();
    await older.click();
  }
  await expect(page.locator(".agent-chat-markdown", { hasText: `Answer ${CHAT - 48}: done.` })).toBeAttached({ timeout: 30_000 });
  await context.close();
});

for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`ui audit with a long list and a long chat, ${label}, ${theme}`, async ({ browser }) => {
      const { context, page } = await open(browser, "/", viewport, theme);
      if (viewport.width >= 760) {
        await expect(page.locator(".ny-thread-row").first()).toBeVisible({ timeout: 30_000 });
        // Let the theme and entry transitions finish: contrast is measured on settled colours.
        await waitForAnimations(page);
        expect(await auditUi(page)).toEqual([]);
      }
      await page.goto(`${noyau.url}/?session=idle-agent-0`);
      await expect(page.locator(".agent-chat-markdown", { hasText: `Answer ${CHAT}: done.` })).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(".agent-chat-older")).toBeVisible();
      await waitForAnimations(page);
      expect(await auditUi(page)).toEqual([]);
      await context.close();
    });
  }
}
