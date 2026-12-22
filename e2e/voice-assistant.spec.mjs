// SPDX-License-Identifier: AGPL-3.0-only
// The model behind the voice table: a request the table does not know is read, navigated and answered with tools.
// The model itself is a scripted stand-in behind the llm-proxy URL: what is tested is the loop, the screen and the privacy switch.
import http from "node:http";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const pad = (value) => String(value).padStart(2, "0");
const tomorrow = new Date(Date.now() + 86_400_000);
const TOMORROW = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;

let noyau;
let model;
let seen;

// One JSON tool call per reply, chosen from the conversation like a model would: first a read, then an answer from the result.
function scriptedModel() {
  seen = [];
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      // No /health here: the room of the model is unknown and the call is tried.
      if (request.method === "GET") { response.writeHead(404).end(); return; }
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        seen.push({ headers: request.headers, body });
        const messages = body.messages || [];
        const asked = messages.find((message) => message.role === "user")?.content || "";
        const last = messages.at(-1);
        const reply = (call) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(call) } }] })); };
        const delayed = (call) => setTimeout(() => reply(call), 500);
        if (asked.includes("impossible")) { response.statusCode = 500; response.end("{}"); return; }
        if (last.role === "user" && last.content.startsWith("TOOL_RESULT")) {
          const data = JSON.parse(last.content.replace(/^[^{]*/, ""));
          if (data.tasks) return delayed({ tool: "answer", args: { text: `Demain : ${data.tasks.map((task) => task.title).join(", ") || "rien"}.` } });
          return delayed({ tool: "answer", args: { text: "Le projet Harbor est ouvert." } });
        }
        if (asked.includes("Harbour")) return delayed({ tool: "navigate", args: { project: "Harbour" } });
        return delayed({ tool: "tasks_list", args: { from: TOMORROW, to: TOMORROW, status: "open" } });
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
  const project = (await noyau.api(context, "POST", "/api/projects", { name: "Harbor" })).project;
  await noyau.api(context, "POST", "/api/todos", { text: "Send the invoice", projectId: project.id, dueDate: TOMORROW, priority: "medium" });
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); await new Promise((resolve) => model?.close(resolve)); });

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`a request the table does not know is answered from the person's data, ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    // A sentence said before the page listens to the voice events is lost, not queued.
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=todos`);
    await expect(page.getByRole("heading", { name: "Tasks" }).first()).toBeVisible({ timeout: 20_000 });
    await voiceEvents;
    const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
    const card = page.getByTestId("voice-answer");

    // The screen reacts at once ("Thinking…"), then the answer comes from the tool result, not from the model's memory.
    const pending = say("qu'est-ce que j'ai de prévu demain ?");
    await expect(card).toContainText("Thinking");
    const result = await pending;
    expect(result.action).toBe("answer");
    await expect(card).toContainText("Demain : Send the invoice.");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-answer-card-${label}.png`) });
    expect(await auditUi(page, { scope: ".voice-answer" })).toEqual([]);
    // Only the cheap tier first, tagged as voice, and only names and the sentence were sent.
    expect(seen[0].headers["x-llm-client"]).toBe("noyau/voice");
    expect(seen[0].headers["x-llm-tier"]).toBe("mini");
    expect(JSON.stringify(seen[0].body)).not.toContain("Send the invoice");

    // A navigation happens before the answer, resolved on the server from a misheard name.
    await say("résume-moi où en est Harbour");
    await expect(card).toContainText("Le projet Harbor est ouvert.");
    if (label === "desktop") await expect(page.getByRole("main").getByRole("heading", { name: "Harbor", level: 2 })).toBeVisible();
    await expect(page.locator(".view-skeleton")).toHaveCount(0, { timeout: 15_000 });

    // A model that fails never leaves a stuck "Thinking…": the sentence is reported as not understood, as without a model.
    const failed = await say("fais quelque chose d'impossible");
    expect(failed.action).toBe("unknown");
    await expect(card).toBeHidden();

    // The owner can keep every request local: nothing reaches the model, the sentence is reported as before.
    await page.evaluate(async () => { await fetch("/api/voice/assistant", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: false }) }); });
    const calls = seen.length;
    expect((await say("qu'est-ce que j'ai de prévu demain ?")).action).toBe("unknown");
    expect(seen.length).toBe(calls);
    await page.evaluate(async () => { await fetch("/api/voice/assistant", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true }) }); });
    await context.close();
  });
}

test("the setting is shown to the owner and switches the model path off", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: DESKTOP_VIEWPORT });
  await noyau.login(context);
  await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=settings&section=machine`);
  const row = page.locator("article[data-setting='voice-assistant']");
  await expect(row).toContainText("Let Noyau use a model for other voice requests", { timeout: 20_000 });
  await row.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("voice-assistant-setting-desktop.png") });
  expect(await auditUi(page, { scope: "article[data-setting='voice-assistant']" })).toEqual([]);
  const toggle = row.getByRole("switch");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect((await (await page.request.get(`${noyau.url}/api/voice/assistant`)).json()).enabled).toBe(false);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await context.close();
});
