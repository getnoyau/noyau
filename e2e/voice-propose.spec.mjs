// SPDX-License-Identifier: AGPL-3.0-only
// Requests the table cannot parse become cards through the assistant's tools: task, task done, reminder. Cancel changes
// nothing; Confirm creates it. The model is a scripted stand-in that picks the tool from the sentence.
import http from "node:http";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const pad = (value) => String(value).padStart(2, "0");
const dayAfter = (days) => { const date = new Date(Date.now() + days * 86_400_000); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; };
let noyau;
let model;

const CALLS = [
  [/relancer le comptable/, () => ({ tool: "task_create", args: { text: "Relancer le comptable", project: "Harbor", date: dayAfter(1) } })],
  [/devis est bouclé/, () => ({ tool: "task_complete", args: { task: "Relancer le comptable" } })],
  [/appeler la banque/, () => ({ tool: "reminder_create", args: { title: "Appeler la banque", date: dayAfter(2), time: "09:00" } })],
];
const scriptedModel = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      const asked = (body.messages || []).find((message) => message.role === "user")?.content || "";
      const call = CALLS.find(([pattern]) => pattern.test(asked))?.[1]() || { tool: "answer", args: { text: "Nothing to do." } };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(call) } }] }));
    });
  });
  server.listen(0, "127.0.0.1", () => resolve(server));
});

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  model = await scriptedModel();
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", env: { NOYAU_LLM_PROXY_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions` } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  await noyau.api(context, "POST", "/api/projects", { name: "Harbor" });
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); await new Promise((resolve) => model?.close(resolve)); });

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`task, done and reminder cards from the assistant: cancel changes nothing, confirm does it, ${label}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=todos`);
    await expect(page.getByRole("heading", { name: "Tasks" }).first()).toBeVisible({ timeout: 20_000 });
    await voiceEvents;
    const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
    const card = page.getByTestId("voice-card");
    const todos = async () => (await (await page.request.get(`${noyau.url}/api/todos`)).json()).todos || [];
    const reminders = async () => (await (await page.request.get(`${noyau.url}/api/reminders`)).json()).reminders || [];
    const suffix = label === "desktop" ? "" : " bis";
    const first = (await todos()).length;
    const firstReminders = (await reminders()).length;

    expect((await say(`note qu'il faut relancer le comptable demain${suffix}`)).action).toBe("confirm-request");
    await expect(card).toContainText("Relancer le comptable");
    await expect(card).toContainText("Harbor");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-propose-task-${label}.png`) });
    expect(await auditUi(page, { scope: "[data-testid='voice-card']" })).toEqual([]);
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toBeHidden();
    expect((await todos()).length).toBe(first);
    expect((await say(`note qu'il faut relancer le comptable demain${suffix}`)).action).toBe("confirm-request");
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect(card).toBeHidden();
    await expect.poll(async () => (await todos()).length, { timeout: 20_000 }).toBe(first + 1);

    expect((await say(`le devis est bouclé, c'est fait${suffix}`)).action).toBe("confirm-request");
    await expect(card).toContainText("Relancer le comptable");
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(async () => (await todos()).filter((todo) => todo.status === "done" || todo.completed).length, { timeout: 20_000 }).toBeGreaterThan(0);

    expect((await say(`rappelle-moi après-demain à 9h d'appeler la banque${suffix}`)).action).toBe("confirm-request");
    await expect(card).toContainText("Appeler la banque");
    await expect(card).toContainText("09:00");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-propose-reminder-${label}.png`) });
    expect(await auditUi(page, { scope: "[data-testid='voice-card']" })).toEqual([]);
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(async () => (await reminders()).length, { timeout: 20_000 }).toBe(firstReminders + 1);
    await context.close();
  });
}
