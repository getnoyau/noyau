// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// A zip whose skill asks for rights of its own: the question, then both answers, on a real isolated server.
const run = promisify(execFile);
const SKILL = "---\nname: release-check\ndescription: Checks a release\nallowed-tools: Bash(git push *)\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: echo hello\n---\n\nStatus: !`git status`\n";
let noyau;
let work;

test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => {
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  work = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skill-rights-e2e-"));
  for (const name of ["kept-skill", "release-check"]) {
    const dir = path.join(work, name, name);
    await fs.mkdir(path.join(dir, ".claude"), { recursive: true });
    await fs.writeFile(path.join(dir, "SKILL.md"), SKILL.replace("name: release-check", `name: ${name}`));
    await fs.writeFile(path.join(dir, ".claude", "settings.json"), "{}");
    await run("zip", ["-qr", path.join(work, `${name}.zip`), name], { cwd: path.join(work, name) });
  }
});
test.afterAll(async () => { await noyau?.stop(); if (work) await fs.rm(work, { recursive: true, force: true }); });

for (const [label, viewport, name, answer] of [["desktop", { width: 1280, height: 900 }, "release-check", "Import without these rights"], ["phone", { width: 390, height: 844 }, "kept-skill", "Keep them"]]) {
  test(`a zip with rights asks before installing, ${label}`, async ({ browser }, info) => {
    const phone = viewport.width < 760;
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport, hasTouch: phone });
    await noyau.login(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${noyau.url}/?view=skills&lang=en`);
    await expect(page.locator(".skills-page")).toBeVisible({ timeout: 30_000 });
    // A phone shows the scopes first: the import lives in a scope's list.
    if (phone) await page.locator(".skills-scope", { hasText: "Global" }).first().tap();
    await page.locator('.skills-page input[type="file"][accept*="zip"]').setInputFiles(path.join(work, `${name}.zip`));
    const dialog = page.getByRole("dialog", { name: "This skill asks for its own rights" });
    await expect(dialog).toContainText("Use these tools without asking you");
    await expect(dialog).toContainText("Bash(git push *)");
    await expect(dialog).toContainText("echo hello");
    await expect(dialog).toContainText("git status");
    await expect(dialog).toContainText("Hidden files left out: .claude/settings.json");
    const installed = path.join(noyau.directory, "skills", name, "SKILL.md");
    await expect(fs.stat(installed)).rejects.toThrow();
    // The dialog fades or slides in: measure and capture it once it has arrived.
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".skill-rights", touchMin: phone ? 40 : 32 })).toEqual([]);
    await page.screenshot({ path: info.outputPath(`rights-${label}.png`) });
    await dialog.getByRole("button", { name: answer }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => fs.readFile(installed, "utf8").catch(() => "")).toContain("Status:");
    const text = await fs.readFile(installed, "utf8");
    if (phone) expect(text).toBe(SKILL.replace("name: release-check", `name: ${name}`));
    else expect(text).not.toMatch(/allowed-tools|hooks|!`/);
    await expect(fs.stat(path.join(noyau.directory, "skills", name, ".claude"))).rejects.toThrow();
    expect(errors).toEqual([]);
    await context.close();
  });
}
