// SPDX-License-Identifier: AGPL-3.0-only
import http from "node:http";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// The brand account form's AI requests on a real server, with a scripted model in place of the proxy: the bio rewritten
// in the chosen language and taken back, and an instruction for the generated banner.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const BIOS = { French: "Le centre de commande de vos agents IA, libre et auto-hébergé.", English: "The command center for your AI agents, open and self-hosted." };
test.describe.configure({ mode: "serial", timeout: 120_000 });
let noyau;
let model;
const asked = [];

test.beforeAll(async () => {
  model = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      if (!body) return response.end("{}");
      const [system, user] = JSON.parse(body).messages.map((message) => message.content);
      asked.push({ system, user });
      const language = /in (French|English)/.exec(system)?.[1] || "English";
      const content = system.includes("profile bio") ? BIOS[language]
        : JSON.stringify({ accent: "#ff7a1a", accent2: "#ffb347", background: "#140b06", tagline: language === "French" ? "Vos agents, chez vous" : "Your agents, your machine", picture: user.includes("rocket") ? "a small rocket" : "" });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((resolve) => { model.listen(0, "127.0.0.1", resolve); });
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", env: { NOYAU_LLM_PROXY_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions` } });
});
test.afterAll(async () => { await noyau?.stop(); await new Promise((resolve) => { model?.close(resolve); }); });

for (const { width, height } of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
  test(`bio and banner asked from the account form (${width})`, async ({ browser }) => {
    const phone = width < 760;
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, isMobile: phone, hasTouch: phone, locale: "en-US" });
    try {
      await noyau.login(context);
      const created = await noyau.api(context, "POST", "/api/projects", { name: `Rocket ${width}` });
      const id = (created.project || created).id;
      await context.addInitScript((value) => {
        localStorage.setItem("noyau:playbooks-project", value);
        localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
      }, id);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${noyau.url}/?view=playbooks&project=${id}`);
      await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: /YouTube/ }).first().click();
      const form = page.locator(".pb-account");
      const bio = form.locator("#pb-account-bio");
      const writer = form.getByTestId("pb-bio-writer");
      const picker = form.getByTestId("pb-avatar-picker");
      const audit = async (name, target) => {
        expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]);
        if (SHOTS) { await target.evaluate((node) => node.scrollIntoView({ block: "center" })); await page.screenshot({ path: `${SHOTS}/playbook-form-ai-${name}-${width}.png` }); }
      };

      await bio.fill("Typed by hand.");
      await form.locator("#pb-account-language").selectOption("en");
      // Changing the language only offers.
      await expect(writer.getByTestId("pb-bio-stale")).toContainText("English");
      await expect(bio).toHaveValue("Typed by hand.");
      await audit("offer", writer);
      await writer.getByTestId("pb-bio-instruction").fill("mention the free trial");
      await writer.getByTestId("pb-bio-rewrite").click();
      await expect(bio).toHaveValue(BIOS.English);
      await expect(writer.getByTestId("pb-bio-stale")).toHaveCount(0);
      expect(asked.at(-1).user).toContain("mention the free trial");
      await audit("bio", writer);
      await writer.getByTestId("pb-bio-restore").click();
      await expect(bio).toHaveValue("Typed by hand.");

      await picker.getByTestId("pb-image-instruction").fill("warm orange, with a rocket");
      await picker.getByTestId("pb-generate-banner").click();
      await expect(picker.locator("[data-testid=pb-avatar-variant] img")).toHaveCount(3, { timeout: 45_000 });
      // This machine has no image AI: it says so instead of offering a button.
      await expect(picker.getByTestId("pb-no-picture")).toBeVisible();
      await expect.poll(() => picker.locator("[data-testid=pb-avatar-variant] img").evaluateAll((images) => images.every((image) => image.naturalWidth > 0))).toBe(true);
      await audit("banner", picker.getByTestId("pb-avatar-generated"));

      await page.route("**/playbooks/form/*/bio", (route) => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "No AI account with quota is available." }) }));
      await writer.getByTestId("pb-bio-rewrite").click();
      await expect(writer.getByRole("alert")).toContainText("by hand");
      await expect(bio).toHaveValue("Typed by hand.");
      await bio.fill("Still typing.");
      await audit("refused", writer);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });
}
