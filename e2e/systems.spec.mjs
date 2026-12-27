// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Settings > Import and export: a system saved on one isolated server, loaded on another. Made-up data only.
let source;
let target;
// Built at run time: a key-shaped text in the file would be refused by the publishing checks.
const TOKEN = ["sk", "proj", "Zq7hV2mT9xLw4KpR8sNd1BfY6cGj3AeU"].join("-");

test.describe.configure({ mode: "serial", timeout: 240_000 });
test.beforeAll(async () => {
  source = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  target = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  for (const [name, files] of [
    ["release-check", { "SKILL.md": "---\nname: release-check\ndescription: Checks a release before it goes out\nallowed-tools: Bash(git push *)\n---\n\nRun scripts/check.sh and report what fails.\n\nStatus: !`git status`\n", "scripts/check.sh": "#!/bin/sh\necho ok\n" }],
    ["deploy-notes", { "SKILL.md": "---\nname: deploy-notes\ndescription: Writes deploy notes\n---\n\nWrite to jane@example.net.\n", "env.txt": `API_TOKEN=${TOKEN}\n` }],
  ]) {
    for (const [file, text] of Object.entries(files)) {
      const full = path.join(source.directory, "skills", name, file);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, text);
    }
  }
});
test.afterAll(async () => { await source?.stop(); await target?.stop(); });

async function open(browser, noyau, viewport) {
  // A service worker taking over reloads the page in the middle of the steps.
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport, hasTouch: viewport.width < 760, acceptDownloads: true });
  await noyau.login(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${noyau.url}/?view=settings&section=import&lang=en`);
  const section = page.locator("#reglages-import");
  // The address usually opens the section; when it shows the list or General instead, click it as a person would.
  const entry = page.getByRole("button", { name: "Import and export" });
  const systems = section.getByTestId("systems");
  await expect(entry.or(systems).filter({ visible: true }).first()).toBeVisible();
  if (!(await systems.isVisible())) await entry.click();
  await expect(section.getByTestId("systems")).toBeVisible();
  // Pictures of the window only: a picture of more than the window resizes the page and the section is rebuilt.
  const shot = async (locator, file, info) => {
    await locator.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(file) });
  };
  return { context, page, section, errors, shot };
}
const audit = (page, phone) => auditUi(page, { scope: "#reglages-import .nysy", touchMin: phone ? 40 : 36 });

let file;
for (const [label, viewport] of [["desktop", { width: 1280, height: 1000 }], ["phone", { width: 390, height: 844 }]]) {
  const phone = viewport.width < 760;

  test(`save a system, ${label}`, async ({ browser }, info) => {
    const { context, page, section, errors, shot } = await open(browser, source, viewport);
    if (!phone) {
      await source.api(context, "POST", "/api/projects", { name: "Atlas", rootPath: source.directory });
      await source.api(context, "POST", "/api/automations", { name: "Morning report", prompt: "Summarise what changed since yesterday.", trigger: { type: "cron", cron: "0 8 * * 1-5" }, destination: { mode: "new", assistant: "claude" } });
      await source.api(context, "POST", "/api/sessions", { name: "Reviewer", assistant: "claude", cwd: source.directory });
      await page.reload();
    }
    const panel = section.getByTestId("system-export");
    await panel.getByTestId("system-choose").click();
    await expect(panel.getByRole("checkbox", { name: /Reviewer/ })).not.toBeChecked();
    for (const name of [/Reviewer/, /release-check/, /deploy-notes/, /Morning report/]) await panel.getByRole("checkbox", { name }).check();
    expect(await audit(page, phone)).toEqual([]);
    await shot(panel.getByTestId("system-review"), `${label}-1-choose.png`, info);
    await panel.getByTestId("system-review").click();
    await expect(panel.getByTestId("system-findings")).toContainText("Looks like a secret");
    await expect(panel.getByTestId("system-findings")).not.toContainText(TOKEN);
    await expect(panel.getByTestId("system-save")).toBeDisabled();
    expect(await audit(page, phone)).toEqual([]);
    await shot(panel.getByTestId("system-findings"), `${label}-2-secret.png`, info);
    await panel.getByTestId("system-findings").getByRole("button", { name: "Leave it out" }).first().click();
    await expect(panel.getByTestId("system-save")).toBeEnabled();
    await panel.locator("details", { hasText: "release-check" }).first().locator("summary").click();
    expect(await audit(page, phone)).toEqual([]);
    await shot(panel.getByTestId("system-save"), `${label}-3-review.png`, info);
    const [download] = await Promise.all([page.waitForEvent("download"), panel.getByTestId("system-save").click()]);
    file = info.outputPath("system.json");
    await download.saveAs(file);
    const raw = await fs.readFile(file, "utf8");
    expect(raw).not.toContain(TOKEN);
    expect(JSON.parse(raw).skills.map((skill) => skill.name)).toEqual(["release-check"]);
    await expect(panel.getByRole("status")).toContainText("Saved as");
    // Nothing was saved in Settings: its own "Saved" notice stays away.
    await expect(page.getByText("Saved", { exact: true })).toBeHidden();
    expect(errors).toEqual([]);
    await context.close();
  });

  test(`load it on another Noyau, ${label}`, async ({ browser }, info) => {
    const { context, page, section, errors, shot } = await open(browser, target, viewport);
    const panel = section.getByTestId("system-import");
    await panel.getByTestId("system-file").setInputFiles(file);
    const agents = panel.getByTestId("system-import-group-agents");
    const skills = panel.getByTestId("system-import-group-skills");
    await expect(skills.getByRole("checkbox", { name: /release-check/ })).toBeVisible();
    await panel.getByTestId("system-import-group-automations").getByText("Show the content").click();
    await expect(panel).toContainText("Summarise what changed since yesterday.");
    if (!phone) {
      await expect(agents.getByRole("checkbox", { name: /Reviewer/ })).not.toBeChecked();
      await agents.getByRole("checkbox", { name: /Reviewer/ }).check();
    } else {
      // The same file a second time: everything is already there.
      await expect(skills.getByRole("checkbox", { name: /release-check/ })).toBeDisabled();
      await expect(agents.getByRole("checkbox", { name: /Reviewer/ })).toBeDisabled();
    }
    // The skill asked for rights: the screen says they are gone and shows the text as it will be written.
    if (!phone) {
      const skill = skills.locator(".nysy-arrival", { hasText: "release-check" });
      await expect(skill.getByTestId("system-removed")).toBeVisible();
      await skill.getByText("Show the content").click();
      await expect(skill).toContainText("Removed, because it could act without asking: allowed-tools, !`command`");
      await expect(skill.locator("pre").first()).not.toContainText("git push");
      expect(await audit(page, phone)).toEqual([]);
      await shot(skill.locator("pre").first(), `${label}-4b-removed.png`, info);
    }
    expect(await audit(page, phone)).toEqual([]);
    await shot(agents, `${label}-4-preview.png`, info);
    await shot(panel.getByTestId("system-apply"), `${label}-5-preview-end.png`, info);
    if (!phone) {
      await panel.getByTestId("system-apply").click();
      await expect(panel.getByTestId("system-result").getByRole("status")).toContainText("3", { timeout: 90_000 });
      expect(await audit(page, phone)).toEqual([]);
      await shot(panel.getByTestId("system-result"), `${label}-6-done.png`, info);
      const { tasks } = await target.api(context, "GET", "/api/automations");
      expect(tasks.map((task) => [task.name, task.enabled])).toEqual([["Morning report", false]]);
      expect(await fs.readFile(path.join(target.directory, "skills/release-check/scripts/check.sh"), "utf8")).toContain("echo ok");
      expect(await fs.readFile(path.join(target.directory, "skills/release-check/SKILL.md"), "utf8")).not.toMatch(/allowed-tools|!`/);
    } else {
      await expect(panel.getByTestId("system-apply")).toBeDisabled();
    }
    expect(errors).toEqual([]);
    await context.close();
  });
}
