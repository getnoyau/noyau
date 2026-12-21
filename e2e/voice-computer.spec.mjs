// SPDX-License-Identifier: AGPL-3.0-only
// "Do this on my computer": the assistant proposes a card; Confirm turns computer control on when it is off and starts a
// computer task whose agent opens. Private virtual screen (Xvfb); the model is a scripted stand-in.
import { test, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const BUS_CONFIG = `<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`;
test.skip(process.platform !== "linux" || !["Xvfb", "dbus-daemon"].every(has), "needs Xvfb and D-Bus");
test.describe.configure({ mode: "serial" });

const processes = [];
let noyau;
let model;
const MINUTE_MS = 60_000;

const scriptedModel = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      const asked = (body.messages || []).find((message) => message.role === "user")?.content || "";
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ tool: "computer", args: { goal: asked } }) } }] }));
    });
  });
  server.listen(0, "127.0.0.1", () => resolve(server));
});

const spawnOne = async (command, args, stream) => {
  const child = spawn(command, args, { stdio: ["ignore", stream === 1 ? "pipe" : "ignore", "ignore", "pipe"] });
  processes.push(child);
  return String((await once(child.stdio[stream], "data"))[0]).trim();
};

test.beforeAll(async () => {
  test.setTimeout(MINUTE_MS);
  model = await scriptedModel();
  const display = `:${await spawnOne("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], 3)}`;
  const busConfig = test.info().outputPath("bus.conf");
  await fs.writeFile(busConfig, BUS_CONFIG);
  const bus = await spawnOne("dbus-daemon", [`--config-file=${busConfig}`, "--nofork", "--print-address"], 1);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", env: { NOYAU_LLM_PROXY_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions`, DISPLAY: display, XAUTHORITY: "/dev/null", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: null, DBUS_SESSION_BUS_ADDRESS: bus, GTK_USE_PORTAL: "0" } });
});
test.afterAll(async () => {
  await noyau?.stop();
  await new Promise((resolve) => model?.close(resolve));
  for (const child of processes.reverse()) child.kill();
});

const agentsOf = async (page) => (await (await page.request.get(`${noyau.url}/api/sessions`)).json()).sessions || [];

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`a computer goal proposes a card: cancel starts nothing, confirm turns control on and opens the task, ${label}`, async ({ browser }) => {
    test.setTimeout(2 * MINUTE_MS);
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
    // The agent the first run creates is named after its goal, so each run asks for something else.
    const goal = label === "desktop" ? "passe le mac en mode sombre" : "rends l'écran plus lumineux";
    const enabled = async () => (await (await page.request.get(`${noyau.url}/api/screen-control`)).json()).computer?.enabled;

    expect((await say(goal)).action).toBe("confirm-request");
    await expect(card).toContainText("Do this on your computer?");
    await expect(card).toContainText(goal);
    await expect(card).toContainText("Off: Confirm turns it on");
    await expect(card.getByLabel("Mode")).toHaveValue("supervised");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-computer-card-${label}.png`) });
    expect(await auditUi(page, { scope: "[data-testid='voice-card']" })).toEqual([]);

    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toBeHidden();
    expect((await agentsOf(page)).length).toBe(before);
    expect(await enabled()).toBe(false);

    expect((await say(goal)).action).toBe("confirm-request");
    await card.getByLabel("Mode").selectOption("autonomous");
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect(card).toBeHidden();
    await expect.poll(async () => (await agentsOf(page)).length, { timeout: 30_000 }).toBe(before + 1);
    expect(await enabled()).toBe(true);
    const created = (await agentsOf(page)).find((agent) => /^Computer:/.test(agent.name || ""));
    expect(created).toBeTruthy();
    await expect(page.getByText(created.name).locator("visible=true").first()).toBeVisible({ timeout: 20_000 });
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-computer-opened-${label}.png`) });
    await noyau.api(context, "PUT", "/api/screen-control/enabled", { enabled: false });
    await context.close();
  });
}
