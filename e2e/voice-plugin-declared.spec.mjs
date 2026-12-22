// SPDX-License-Identifier: AGPL-3.0-only
// A plugin that declares contributes.voice: its deep links open its page with the params, its query answers the assistant.
// The plugin is a neutral fixture: the host knows no plugin, only what the manifest declares. The model is a scripted stand-in.
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

let noyau;
let model;
let source;
let seen;
let harborId;
// What the proxy says of its room: null = no /health at all, as another proxy.
let health = null;

const PAGE = `<!doctype html><html><body><h1>Charts page</h1><output id="params">none</output><output id="link">none</output>
<script>
let next = 0; const waiting = {};
const call = (message) => new Promise((resolve) => { const id = ++next; waiting[id] = resolve; parent.postMessage({ ...message, id }, "*"); });
const ask = async () => { const item = await call({ type: "noyau:item" }); if (!item || !item.link) return; document.getElementById("params").textContent = JSON.stringify(item.params); document.getElementById("link").textContent = item.link; if (item.link !== "silent") call({ type: "noyau:opened", link: item.link === "wrong" ? "overview" : item.link, showing: item.link === "wrong" ? "Overview" : "Shown " + item.link }); };
addEventListener("message", ({ source, data }) => {
  if (source !== parent) return;
  if (data.type === "noyau:item") ask();
  if (data.type === "noyau:result") waiting[data.id]?.(data.error ? "error: " + data.error : data.result);
});
ask();
</script></body></html>`;
const SERVER = `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({ routes: { "GET /voice/figures": async (request) => ({ metric: request.query.metric, project: request.query.project, from: request.query.from, to: request.query.to, days: request.query.days, value: 1200, previous: 1100, delta: 100 }) } });
`;

// One JSON tool call per reply, chosen from the conversation like a model would: open the page, read the figure, answer from it.
function scriptedModel() {
  seen = [];
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      if (request.method === "GET") { response.writeHead(health ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(health || {})); return; }
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        seen.push(body);
        const messages = body.messages || [];
        const asked = messages.find((message) => message.role === "user")?.content || "";
        const last = messages.at(-1);
        const reply = (call) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(call) } }] })); };
        if (last.role === "user" && last.content.startsWith("TOOL_RESULT")) {
          const data = JSON.parse(last.content.replace(/^[^{]*/, ""));
          if (data.asked && asked.includes("followers")) return reply({ tool: "charts_figures", args: { project: "Harbor", metric: "followers", range: { days: 7 } } });
          if (data.value !== undefined) return reply({ tool: "answer", args: { text: `Harbor: ${data.value} followers, ${data.delta >= 0 ? "+" : ""}${data.delta} over ${data.days} days.`, sources: ["Charts"] } });
          return reply({ tool: "answer", args: { text: "The page is open." } });
        }
        // A model that only reads the figure and never opens the page.
        if (asked.includes("abonnés")) return reply({ tool: "charts_figures", args: { project: "Harbor", metric: "followers", range: { days: 7 } } });
        for (const link of ["agenda", "silent", "wrong"]) if (asked.includes(link)) return reply({ tool: `open_charts_${link}`, args: {} });
        if (asked.includes("calendrier")) return reply({ tool: "open_charts_calendar", args: { tab: "calendar" } });
        return reply({ tool: "open_charts_overview", args: { project: "Harbour", metric: "followers", range: { days: 7 } } });
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  model = await scriptedModel();
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-voice-declared-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "charts", name: "Charts", version: "1.0.0", description: "Figures by project.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: ["voice:read"], server: "server.js",
    contributes: {
      views: [{ id: "main", title: "Charts", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }],
      voice: {
        links: [
          { id: "overview", view: "main", title: "Overview", params: { project: "project", metric: ["followers", "impressions"], range: "range?" } },
          { id: "calendar", view: "main", title: "Calendar", aliases: ["agenda"], params: { tab: ["overview", "calendar"] } },
          { id: "figures", view: "main", title: "Figures", params: { project: "project?", metric: ["followers", "impressions"], range: "range?" } },
          { id: "agenda", view: "main", title: "Agenda", params: { project: "project?" } },
          { id: "silent", view: "main", title: "Silent", params: {} },
          { id: "wrong", view: "main", title: "Trends", params: {} },
        ],
        queries: [{ id: "figures", description: "Value of a metric for a project over a range and its change.", route: "GET /voice/figures", params: { project: "project", metric: ["followers", "impressions"], range: "range" }, returns: "{ value, previous, delta }" }],
      },
    },
  }));
  await fs.writeFile(path.join(source, "server.js"), SERVER);
  await fs.writeFile(path.join(source, "ui", "index.html"), PAGE);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", env: { NOYAU_LLM_PROXY_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions` } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: ["voice:read"] });
  await noyau.api(context, "PATCH", "/api/plugins/charts", { enabled: true });
  harborId = (await noyau.api(context, "POST", "/api/projects", { name: "Harbor" })).project.id;
  await context.close();
});
test.afterAll(async () => {
  await noyau?.stop();
  await new Promise((resolve) => model?.close(resolve));
  if (source) await fs.rm(source, { recursive: true, force: true });
});

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`a declared deep link opens the plugin page with its params and a declared query answers, ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=todos`);
    await expect(page.getByRole("heading", { name: "Tasks" }).first()).toBeVisible({ timeout: 20_000 });
    await voiceEvents;
    const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
    const frame = page.frameLocator("iframe.nyplug-frame");
    const answer = page.getByTestId("voice-answer");

    // A link with a tab only.
    await say("ouvre le calendrier dans Charts");
    await expect(frame.locator("#params")).toHaveText('{"tab":"calendar"}', { timeout: 20_000 });
    expect(seen[0].messages[0].content).toContain("open_charts_overview");
    expect(seen[0].messages[0].content).toContain("charts_figures");

    // Project, metric and range said as people say them: the host resolves the project id and the range.
    seen.length = 0;
    const result = await say("pour le projet Harbor, affiche-moi l'évolution du nombre de followers depuis 7 jours");
    expect(result.action).toBe("answer");
    await expect(answer).toContainText("Harbor: 1200 followers, +100 over 7 days.");
    await expect(answer).toContainText("Charts");
    await expect(frame.locator("#params")).toContainText(`"project":"${harborId}"`);
    const params = JSON.parse(await frame.locator("#params").textContent());
    expect(params).toMatchObject({ metric: "followers", days: "7" });
    expect(params.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params.from < params.to).toBe(true);
    // The query result the model read came from the plugin's route with the same checked values.
    const read = seen.at(-1).messages.at(-1).content;
    expect(read).toContain(`"project":"${harborId}"`);
    expect(read).toContain('"days":"7"');
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-plugin-declared-${label}.png`) });
    expect(await auditUi(page, { scope: ".voice-answer" })).toEqual([]);
    await context.close();
  });
}

test("a link without params opens its page, and the answer claims it only when the page confirms it", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: DESKTOP_VIEWPORT });
  await noyau.login(context);
  await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  const page = await context.newPage();
  const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
  await page.goto(`${noyau.url}/?view=todos`);
  await voiceEvents;
  const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
  const link = page.frameLocator("iframe.nyplug-frame").locator("#link");
  const answer = page.getByTestId("voice-answer");

  // A plain question is answered where the person is; "show me" also opens the page of the figure, though this model does not.
  expect((await say("combien d'abonnés pour Harbor ?")).text).toContain("1200");
  await expect(page.getByRole("heading", { name: "Tasks" }).first()).toBeVisible();
  await expect(page.locator("iframe.nyplug-frame")).toHaveCount(0);
  expect((await say("affiche-moi les abonnés de Harbor")).text).toContain("1200");
  await expect(link).toHaveText("figures");
  await expect(page.frameLocator("iframe.nyplug-frame").locator("#params")).toContainText(`"project":"${harborId}"`);

  expect((await say("montre la page agenda de Charts")).text).toBe("The page is open.");
  expect(seen.at(-1).messages.at(-1).content).toContain('"confirmed":true,"showing":"Shown agenda"');
  await expect(link).toHaveText("agenda");
  await expect(answer).toContainText("The page is open.");

  expect((await say("montre la page silent de Charts")).opened).toMatchObject({ confirmed: false });
  await expect(link).toHaveText("silent");
  await expect(answer).toContainText("Charts opened, but it did not confirm that “Silent” is shown.");
  await expect(answer).not.toContainText("The page is open.");

  await say("montre la page wrong de Charts");
  await expect(answer).toContainText("Charts opened on “Overview”, not on “Trends”.");
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("voice-plugin-unconfirmed-desktop.png") });
  expect(await auditUi(page, { scope: ".voice-answer" })).toEqual([]);
  await context.close();
});

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`over the model's limit the card says so at once, with the wait, and never "not understood", ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=todos`);
    await voiceEvents;
    const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
    const answer = page.getByTestId("voice-answer");
    seen.length = 0;
    try {
      health = { backends: [{ id: "claude", available: true, requestsLastHour: 60, hourlyLimit: 60, hourlyFreeAt: new Date(Date.now() + 11.5 * 60_000).toISOString() }] };
      const started = Date.now();
      expect((await say("ouvre le calendrier dans Charts")).busy).toEqual({ minutes: 12 });
      expect(Date.now() - started).toBeLessThan(5000);
      await expect(answer).toContainText("The AI is busy: its limit is reached. Try again in 12 min.");
      await expect(page.getByText("Not understood")).toHaveCount(0);
      expect(seen).toEqual([]);
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`voice-busy-${label}.png`) });
      expect(await auditUi(page, { scope: ".voice-answer" })).toEqual([]);
      delete health.backends[0].hourlyFreeAt;
      await say("ouvre le calendrier dans Charts");
      await expect(answer).toContainText("The AI is busy. Try again in a few minutes.");
    } finally { health = null; }
    await context.close();
  });
}
