// SPDX-License-Identifier: AGPL-3.0-only
// Crossed queries by date: the agenda tool reads tasks, reminders and automations of the real isolated server for one day.
// The model is a scripted stand-in behind the llm-proxy URL; what is tested is the data read, the sources named and the answer card.
import http from "node:http";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const pad = (value) => String(value).padStart(2, "0");
const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const tomorrow = new Date(Date.now() + 86_400_000);
tomorrow.setHours(15, 0, 0, 0);
const TOMORROW = iso(tomorrow);

let noyau;
let model;

function scriptedModel() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      // No /health here: the room of the model is unknown and the call is tried.
      if (request.method === "GET") { response.writeHead(404).end(); return; }
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const messages = JSON.parse(Buffer.concat(chunks).toString() || "{}").messages || [];
        const asked = messages.find((message) => message.role === "user")?.content || "";
        const last = messages.at(-1);
        const reply = (call) => setTimeout(() => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(call) } }] })); }, 300);
        if (last.role === "user" && last.content.startsWith("TOOL_RESULT")) {
          const data = JSON.parse(last.content.replace(/^[^{]*/, ""));
          if (data.automations) return reply({ tool: "answer", args: { text: `Next: ${data.automations.map((item) => `${item.name} on ${item.next.date}`).join(", ")}.`, sources: ["Automations"] } });
          const lines = data.sources.map((entry) => `${entry.source}: ${entry.items.map((item) => item.title).join(", ")}`);
          return reply({ tool: "answer", args: { text: `${data.from} (${data.weekday}) - ${lines.join(" | ")}. Empty: ${data.empty.join(", ") || "none"}. Unavailable: ${(data.unavailable || []).join(", ") || "none"}.`, sources: data.sources.map((entry) => entry.source) } });
        }
        if (asked.includes("automatisation")) return reply({ tool: "automations_next", args: { project: "Harbor" } });
        return reply({ tool: "agenda_list", args: { from: TOMORROW, to: TOMORROW } });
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
  await noyau.api(context, "POST", "/api/todos", { text: "Far away task", projectId: project.id, dueDate: iso(new Date(Date.now() + 9 * 86_400_000)), priority: "medium" });
  // A reminder is attached to a task; its label is the task's text.
  const { todo: bank } = await noyau.api(context, "POST", "/api/todos", { text: "Call the bank", priority: "medium" });
  await noyau.api(context, "POST", "/api/reminders", { target: { kind: "todo", id: bank.id }, at: tomorrow.getTime(), repeat: "none" });
  await noyau.api(context, "POST", "/api/automations", { name: "Weekly digest", prompt: "Write the digest.", trigger: { type: "once", at: tomorrow.getTime() + 3_600_000 }, destination: { mode: "new", project: "Harbor" } });
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); await new Promise((resolve) => model?.close(resolve)); });

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`what is planned tomorrow comes from every source with its name, ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=todos`);
    await expect(page.getByRole("heading", { name: "Tasks" }).first()).toBeVisible({ timeout: 20_000 });
    await voiceEvents;
    const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
    const card = page.getByTestId("voice-answer");

    expect((await say("qu'est-ce que j'ai de prévu demain ?")).action).toBe("answer");
    await expect(card).toContainText(`${TOMORROW}`);
    await expect(card).toContainText("Tasks: Send the invoice");
    await expect(card).toContainText("Reminders: Call the bank");
    await expect(card).toContainText("Automations: Weekly digest");
    await expect(card).toContainText("Empty: Playbook runs");
    await expect(card).toContainText("Unavailable: Social planned posts");
    await expect(card).not.toContainText("Far away task");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-agenda-${label}.png`) });
    expect(await auditUi(page, { scope: ".voice-answer" })).toEqual([]);

    expect((await say("quand est la prochaine automatisation du projet Harbor ?")).action).toBe("answer");
    await expect(card).toContainText(`Weekly digest on ${TOMORROW}`);
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".voice-answer" })).toEqual([]);
    await context.close();
  });
}
