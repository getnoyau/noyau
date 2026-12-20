// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { accountPlan, signupActions } from "../packages/shared/social-account.js";
import { runSignup } from "../apps/server/social-signup.js";
import { onPageError } from "./helpers/page-errors.mjs";

// Brand account playbooks: the before-launch form in the demo (desktop and phone, dark and light), and an assisted sign-up
// dry run against a local fake page. No real network is ever contacted.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel", timeout: 120_000 });

const RUNS = [
  { width: 1280, height: 860, tag: "desktop", theme: "noyau" },
  { width: 1280, height: 860, tag: "desktop", theme: "light" },
  { width: 390, height: 844, tag: "phone", theme: "noyau" },
  { width: 390, height: 844, tag: "phone", theme: "light" },
];

for (const run of RUNS) {
  const phone = run.width < 760;
  test.describe(`${run.tag} · ${run.theme}`, () => {
    test.use({ viewport: { width: run.width, height: run.height }, isMobile: phone, hasTouch: phone, locale: "en" });
    test("brand account form", async ({ page }) => {
      await page.addInitScript(({ theme }) => {
        localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
        localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
      }, run);
      const errors = [];
      onPageError(page, (error) => errors.push(error.message));
      const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/social-${name}-${run.tag}-${run.theme}.png`, fullPage: true }); };
      const audit = async (name) => { expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]); await shot(name); };

      await page.goto("/?demo=1&view=playbooks");
      await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
      await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: "Instagram brand account" }).click();
      const form = page.locator("form.pb-account");
      await expect(form).toBeVisible();
      // Project first, then a proposal drawn from it: only the e-mail is left.
      await expect(form.locator(".pb-account-field").first()).toContainText("Project");
      await expect(form.locator("#pb-account-brand")).not.toHaveValue("");
      await expect(form.locator("#pb-account-email")).toHaveValue("");
      // The avatar opens on the project's own logo, shown at the network's crops (Instagram has no banner).
      const picker = form.getByTestId("pb-avatar-picker");
      await expect(picker.getByTestId("pb-avatar-name")).toHaveText("logo.svg");
      await expect(picker.locator(".pb-avatar-crop img")).toHaveCount(2);
      await expect(picker.getByTestId("pb-avatar-banner")).toHaveCount(0);
      await expect(form.locator(".pb-account-preview code")).toHaveText(/^INSTAGRAM_/);
      await expect(form.locator(".pb-handle").first()).toBeVisible();
      await audit("form");
      // The founder's part is estimated on the card, and the playbook ends connected in Social.
      await expect(page.getByTestId("pb-card-minutes")).toBeVisible();

      // Ready choices: the avatar already made for X fills both crops, no frame inside the round one.
      await expect(picker.getByTestId("pb-avatar-made-item")).toHaveCount(1);
      await picker.getByTestId("pb-avatar-made-item").click();
      await expect(picker.getByTestId("pb-avatar-name")).toHaveText("x-avatar.svg");
      await expect(picker.locator(".pb-avatar-crop.is-round.is-finished")).toHaveCount(1);
      expect(await picker.locator(".pb-avatar-crop.is-round").evaluate((node) => getComputedStyle(node).borderRadius)).toBe("50%");
      // Generated avatars: three variants, one picked.
      await picker.getByTestId("pb-generate-avatar").click();
      await expect(picker.locator("[data-testid=pb-avatar-variant] img")).toHaveCount(3);
      await audit("avatar-generated");
      await picker.getByTestId("pb-avatar-variant").nth(1).click();
      await expect(picker.getByTestId("pb-avatar-name")).toHaveText("instagram-avatar-2-1.svg");
      await expect(picker.getByTestId("pb-avatar-variant").nth(1)).toHaveAttribute("aria-pressed", "true");
      await picker.getByTestId("pb-avatar-reset").click();
      await expect(picker.getByTestId("pb-avatar-name")).toHaveText("logo.svg");

      await form.locator("button[type=submit]").click();
      await expect(form.locator("#pb-account-email")).toHaveAttribute("aria-invalid", "true");
      await expect(form.locator("#pb-account-email-help")).toHaveText(/required/);
      await audit("form-error");

      await form.locator("#pb-account-brand").fill("Noyau");
      await form.locator("#pb-account-email").fill("brand@example.com");
      await form.locator("#pb-account-bio").fill("The command center for your AI agents. Open source, self-hosted, on your machine and your phone, with every agent in one place.");
      await expect(form.locator(".pb-account-preview code")).toHaveText("INSTAGRAM_NOYAU");
      await expect(form.locator(".pb-account-preview")).toContainText("/150");
      await form.locator("button[type=submit]").click();
      await expect(page.locator(".pb-run-head h2")).toHaveText("Instagram brand account");
      await audit("run");

      // The next network reuses these answers.
      await page.locator(".pb-back").click();
      await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: "X brand account" }).click();
      await expect(page.locator(".pb-account-from")).toBeVisible();
      await expect(page.locator("#pb-account-email")).toHaveValue("brand@example.com");
      await expect(page.locator(".pb-account-preview code")).toHaveText("X_NOYAU");
      await audit("form-reused");

      // Avatar and banner: pick another image of the project, upload one, come back to the project logo.
      const picker2 = page.getByTestId("pb-avatar-picker");
      await expect(picker2.getByTestId("pb-avatar-banner")).toBeVisible();
      await expect(picker2.locator(".pb-avatar-banner-name")).toHaveText("Noyau");
      await picker2.getByTestId("pb-avatar-change").click();
      await expect(picker2.locator(".project-logo-thumb-btn")).toHaveCount(3);
      await picker2.locator(".project-logo-thumb-btn", { hasText: "mark-mono.svg" }).click();
      await expect(picker2.getByTestId("pb-avatar-name")).toHaveText("mark-mono.svg");
      await expect(picker2.locator(".project-logo-thumb-btn.selected")).toHaveText(/mark-mono/);
      await expect(picker2.locator(".pb-avatar-crop img").first()).toHaveAttribute("src", /^blob:/);
      await audit("avatar-picker");
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
      await picker2.getByTestId("pb-avatar-file").setInputFiles({ name: "Brand mark.png", mimeType: "image/png", buffer: png });
      await expect(picker2.getByTestId("pb-avatar-name")).toHaveText(/^brand-mark-[0-9a-f]{8}\.png$/);
      await expect(picker2.locator(".project-logo-thumb-btn")).toHaveCount(0);
      await picker2.getByTestId("pb-avatar-reset").click();
      await expect(picker2.getByTestId("pb-avatar-name")).toHaveText("logo.svg");
      await expect(picker2.getByTestId("pb-avatar-reset")).toHaveCount(0);

      // Banner: the one made for X is offered, and three generated ones, drawn again on demand.
      await expect(picker2.getByTestId("pb-avatar-made-item")).toHaveCount(2);
      await picker2.getByTestId("pb-generate-banner").click();
      await expect(picker2.locator("[data-testid=pb-avatar-variant] img")).toHaveCount(3);
      await picker2.getByTestId("pb-generate-again").click();
      await expect(picker2.locator("[data-testid=pb-avatar-variant] img").first()).toHaveAttribute("alt", "Variant 1");
      await picker2.getByTestId("pb-avatar-variant").first().click();
      await expect(picker2.locator(".pb-avatar-banner.has-image img")).toHaveCount(1);
      await expect(picker2.locator(".pb-avatar-overlap")).toHaveCount(1);
      await audit("banner-generated");
      await picker2.getByTestId("pb-banner-reset").click();
      await expect(picker2.locator(".pb-avatar-banner.has-image")).toHaveCount(0);

      // The Facebook Page form works the same way: its cover, generated at Facebook's size.
      await page.locator(".pb-back").click();
      await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: "Facebook brand Page" }).click();
      const picker3 = page.getByTestId("pb-avatar-picker");
      await expect(picker3.getByTestId("pb-avatar-banner")).toHaveAttribute("style", /1640 \/ 624/);
      await picker3.getByTestId("pb-generate-banner").click();
      await expect(picker3.locator("[data-testid=pb-avatar-variant] img")).toHaveCount(3);
      await audit("facebook-form");
      expect(errors).toEqual([]);
    });
  });
}

// A sign-up page shaped like the networks' own: a cookie banner, labels, a terms checkbox and a captcha box only a person may tick.
const FAKE = `<!doctype html><html><body>
<div id="banner">We use cookies. <button id="cookies-all" type="button" onclick="window.cookieChoice='all'; this.parentNode.hidden=true">Accept all</button>
  <button id="cookies-necessary" type="button" onclick="window.cookieChoice='necessary'; this.parentNode.hidden=true">Reject optional cookies</button></div>
<form id="signup" onsubmit="event.preventDefault(); document.body.innerHTML = '<h1>Welcome ' + document.getElementById('username').value + '</h1><p id=sent>' + new URLSearchParams(new FormData(this)).toString() + '</p>';">
  <label>E-mail address <input id="email" name="email" type="email" required></label>
  <label>Full name <input id="name" name="name"></label>
  <label>Username <input id="username" name="username"></label>
  <label>Password <input id="password" name="password" type="password"></label>
  <label><input id="captcha" type="checkbox" required> I am not a robot</label>
  <label><input id="terms" name="terms" type="checkbox" required> I accept the terms</label>
  <button id="go" type="submit">Sign up</button>
</form></body></html>`;

test("assisted sign-up dry run on a local fake page: cookies refused and terms ticked by the agent, only the captcha and code left to the founder", async ({ page }) => {
  await page.route("https://signup.fake.test/**", (route) => route.fulfill({ contentType: "text/html", body: FAKE }));
  await page.route(/^https:\/\/(?!signup\.fake\.test)/, (route) => route.abort());
  const plan = { ...accountPlan("instagram", { brand: "Noyau", email: "brand@example.com", handles: "getnoyau" }), signupUrl: "https://signup.fake.test/" };
  const log = [];
  const asks = [];
  // Page driver: the same calls the mission browser CLI makes, against Playwright.
  const driver = {
    open: (url) => page.goto(url),
    controls: () => page.locator("input:visible, button:visible").evaluateAll((nodes) => nodes.map((node) => ({ tag: node.tagName.toLowerCase(), type: node.getAttribute("type") || "", label: (node.closest("label")?.innerText || node.innerText || "").trim(), selector: `#${node.id}` }))),
    type: (selector, text) => page.fill(selector, text),
    click: (selector) => page.click(selector),
    // Stands in for the server: the value never comes back to the runner.
    fillSecret: async ({ name, generate, selector }) => { log.push({ name, generate }); await page.fill(selector, "x".repeat(20)); return { name, filled: true }; },
    // Stands in for the founder taking over: ticks what only a person may tick.
    ask: async (reason) => {
      asks.push(reason);
      if (asks.length === 1) { await page.check("#captcha"); await page.click("#go"); }
      return { status: "done", note: "" };
    },
  };
  const result = await runSignup(signupActions(plan), driver, { plan });
  expect(result.ok).toBe(true);
  await expect(page.locator("h1")).toHaveText("Welcome getnoyau");
  await expect(page.locator("#sent")).toContainText("email=brand%40example.com");
  await expect(page.locator("#sent")).toContainText("name=Noyau");
  expect(log).toEqual([{ name: "INSTAGRAM_NOYAU", generate: true }]);
  await expect(page.locator("#sent")).toContainText("terms=on");
  expect(await page.evaluate(() => window.cookieChoice)).toBe("necessary");
  expect(asks).toHaveLength(1);
  expect(asks[0]).toMatch(/captcha.*code/);
  expect(asks[0]).not.toMatch(/terms/);
  expect(log.length).toBe(1);
});
