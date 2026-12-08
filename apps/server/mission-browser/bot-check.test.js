// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectBotCheck } from "./bot-check.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
// The fields the page probe gives: title, visible text (tags stripped) and markup.
async function page(name, frameUrls = []) {
  const html = await fs.readFile(path.join(fixtures, name), "utf8");
  const title = html.match(/<title>([^<]*)<\/title>/i)?.[1] || "";
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  return { title, text, html, frameUrls };
}

test("detectBotCheck recognizes a Cloudflare challenge, an hCaptcha and a reCAPTCHA interstitial", async () => {
  assert.equal(detectBotCheck(await page("cloudflare-challenge.html")), "cloudflare");
  assert.equal(detectBotCheck(await page("hcaptcha-interstitial.html")), "hcaptcha");
  assert.equal(detectBotCheck(await page("recaptcha-interstitial.html")), "recaptcha");
});

test("detectBotCheck reads the Turnstile and captcha frames, and each Cloudflare sign alone", () => {
  assert.equal(detectBotCheck({ frameUrls: ["https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/if/ov2/av0/rcv/abc"] }), "cloudflare");
  assert.equal(detectBotCheck({ title: "Just a moment..." }), "cloudflare");
  assert.equal(detectBotCheck({ text: "www.npmjs.com\nVerify you are human by completing the action below." }), "cloudflare");
  assert.equal(detectBotCheck({ frameUrls: ["https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=checkbox"] }), "hcaptcha");
  assert.equal(detectBotCheck({ frameUrls: ["https://www.google.com/recaptcha/api2/anchor?ar=1&k=6Le&size=normal"] }), "recaptcha");
});

test("detectBotCheck leaves ordinary pages and invisible reCAPTCHA alone", async () => {
  assert.equal(detectBotCheck(await page("plain-login.html", ["https://www.google.com/recaptcha/api2/anchor?ar=1&k=6Le-v3&size=invisible"])), null);
  assert.equal(detectBotCheck({ title: "Moment.js docs", text: "Just a moment, parsing dates is easy." }), null);
  assert.equal(detectBotCheck({ html: '<div class="g-recaptcha" data-size="invisible"></div>' }), null);
  assert.equal(detectBotCheck(), null);
});
