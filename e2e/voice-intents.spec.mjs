// SPDX-License-Identifier: AGPL-3.0-only
// Driving Noyau by voice: pages by name, a project by a badly heard name, and a task created only after Confirm.
// The sentences go through the same entry as the recogniser's (/api/voice/simulate); the screen reacts to the pushed events.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

let noyau;
let projectId;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  projectId = (await noyau.api(context, "POST", "/api/projects", { name: "Harbor" })).project.id;
  await noyau.api(context, "POST", "/api/projects", { name: "Lantern" });
  await noyau.createSession(context, "Atlas");
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`pages and projects by voice, and a task only after Confirm, ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    await page.goto(`${noyau.url}/?view=todos`);
    const tasksHeading = page.getByRole("heading", { name: "Tasks" });
    await expect(tasksHeading.first()).toBeVisible({ timeout: 20_000 });
    const say = (text) => page.evaluate(async (spoken) => { await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) }); }, text);

    await say("va sur l'accueil");
    // The phone has no page heading: the task steps below prove the rest there.
    if (label === "desktop") await expect(page.getByRole("heading", { name: "Home" }).first()).toBeVisible();
    await say("va dans le projet harbour");
    if (label === "desktop") await expect(page.getByRole("heading", { name: "Harbor" }).first()).toBeVisible();

    await say("crée une nouvelle tâche pour le projet Harbour appeler Paul");
    const card = page.getByTestId("voice-card");
    await expect(card).toContainText("Create this task?");
    await expect(card).toContainText("appeler Paul");
    await expect(card).toContainText("Harbor");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-confirm-card-${label}.png`) });
    expect(await auditUi(page, { scope: ".voice-card" })).toEqual([]);

    // Nothing exists yet; a page change by voice keeps the card.
    const tasks = () => page.evaluate(async () => (await (await fetch("/api/todos")).json()).todos.map((todo) => ({ text: todo.text, projectId: todo.projectId })));
    const before = await tasks();
    await say("va sur les tâches");
    await expect(card).toBeVisible();
    await say("oui");
    await expect(card).toBeHidden();
    await expect.poll(async () => (await tasks()).length).toBe(before.length + 1);
    expect((await tasks()).filter((task) => task.text === "appeler Paul" && task.projectId === projectId)).not.toHaveLength(0);

    // The buttons answer too, and cancelling creates nothing.
    await say("add a task call Anna in the Lantern project");
    await expect(card).toContainText("call Anna");
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toBeHidden();
    expect(await tasks()).toHaveLength(before.length + 1);
    await context.close();
  });
}
