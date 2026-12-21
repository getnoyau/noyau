// SPDX-License-Identifier: AGPL-3.0-only
// A request with no view or data source proposes an agent on a confirmation card; the model is a scripted stand-in.
import http from "node:http";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const MIN_TOUCH_PX = 36;
let noyau;
let model;

// The model answers every sentence with one delegate call carrying that sentence; "page" asks for html, "Quivote" names a project.
function scriptedModel() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        const asked = (body.messages || []).find((message) => message.role === "user")?.content || "";
        const args = { goal: asked, output: /page/.test(asked) ? "html" : "report", ...(/Quivote/.test(asked) ? { project: "Quivote" } : {}) };
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ tool: "delegate", args }) } }] }));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  model = await scriptedModel();
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", env: { NOYAU_LLM_PROXY_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions` } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  for (const name of ["Harbor", "Quivote"]) await noyau.api(context, "POST", "/api/projects", { name });
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); await new Promise((resolve) => model?.close(resolve)); });

const agentsOf = async (page) => (await (await page.request.get(`${noyau.url}/api/sessions`)).json()).sessions || [];

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`a request with no source proposes an agent: cancel creates none, confirm creates one and opens it, ${label}`, async ({ browser }) => {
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
    const before = (await agentsOf(page)).length;

    expect((await say("affiche-moi les prévisions de vente dans une semaine")).action).toBe("confirm-request");
    await expect(card).toContainText("Start an agent for this?");
    await expect(card).toContainText("affiche-moi les prévisions de vente dans une semaine");
    await expect(card.getByLabel("Project")).toHaveValue("");
    await expect(card.getByLabel("Engine")).toHaveValue("claude");
    await expect(card.getByLabel("Deliver as")).toHaveValue("report");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-delegate-card-${label}.png`) });
    expect(await auditUi(page, { scope: "[data-testid='voice-card']" })).toEqual([]);
    const small = [];
    for (const control of await card.locator("button, select").all()) { const { height } = await control.boundingBox(); if (height < MIN_TOUCH_PX) small.push(`${await control.innerText().catch(() => "")}:${Math.round(height)}`); }
    expect(small).toEqual([]);

    // Cancel: nothing is created.
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toBeHidden();
    expect((await agentsOf(page)).length).toBe(before);

    // Named project and a page: resolved by the host, changed on the card, created once in that project, and its conversation opens.
    expect((await say("build me a page about the margin per customer in the Quivote project")).action).toBe("confirm-request");
    await expect(card.getByLabel("Project")).toHaveText(/Quivote/);
    await expect(card.getByLabel("Deliver as")).toHaveValue("html");
    await card.getByLabel("Deliver as").selectOption("dashboard");
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect(card).toBeHidden();
    await expect.poll(async () => (await agentsOf(page)).length, { timeout: 20_000 }).toBe(before + 1);
    const created = (await agentsOf(page)).find((agent) => /Started by voice/.test(agent.description || ""));
    expect(created.assistant).toBe("claude");
    expect(created.projectId).toBeTruthy();
    await expect(page.getByText(created.name).locator("visible=true").first()).toBeVisible({ timeout: 20_000 });
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-delegate-opened-${label}.png`) });
    await context.close();
  });
}

test("after five voice-started agents in a day the card says the limit is reached and offers no Confirm", async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: DESKTOP_VIEWPORT });
  await noyau.login(context);
  await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  const page = await context.newPage();
  const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
  await page.goto(`${noyau.url}/?view=todos`);
  await voiceEvents;
  const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
  const existing = (await agentsOf(page)).filter((agent) => /Started by voice/.test(agent.description || "")).length;
  for (let index = existing; index < 5; index += 1) {
    await noyau.api(context, "POST", "/api/sessions", { assistant: "claude", name: `Voice filler ${index}`, description: "Started by voice: filler" });
  }
  const card = page.getByTestId("voice-card");
  expect((await say("fais-moi un tableau des désabonnements")).action).toBe("confirm-request");
  await expect(card).toContainText("Voice agent limit reached");
  await expect(card.getByRole("alert")).toContainText("Limit reached");
  await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("voice-delegate-limit-desktop.png") });
  expect(await auditUi(page, { scope: "[data-testid='voice-card']" })).toEqual([]);
  await context.close();
});
