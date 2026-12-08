// SPDX-License-Identifier: AGPL-3.0-only
// Recognizes a bot-check page (Cloudflare challenge, hCaptcha or reCAPTCHA interstitial) so nobody loops on it:
// these checkers flag the automated browser and refuse even a person's click. Detection only, never a bypass.

const MAX_HTML_CHARS = 200_000;
const CLOUDFLARE_TITLE = /^\s*(?:just a moment|attention required|one more step)\b/i;
const CLOUDFLARE_TEXT = /performing security verification|verify(?:ing)? you are (?:a )?human|checking (?:if the site connection is secure|your browser before accessing)/i;
const CLOUDFLARE_MARKUP = /challenges\.cloudflare\.com|\bcf[-_]chl[-_]|\bcf-turnstile\b|\/cdn-cgi\/challenge-platform\//i;
const HCAPTCHA_FRAME = /(?:^|\.)hcaptcha\.com\/captcha\//i;
const HCAPTCHA_MARKUP = /\bh-captcha\b|hcaptcha\.com\/1\/api\.js/i;
// Invisible reCAPTCHA (v3, size=invisible) scores pages silently: only a visible challenge counts.
const RECAPTCHA_FRAME = /(?:google\.com|recaptcha\.net)\/recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)/i;
const RECAPTCHA_MARKUP = /\bg-recaptcha\b/i;

// title, text: the page's title and visible text; html: its markup; frameUrls: the URLs of its frames.
// Returns "cloudflare", "hcaptcha", "recaptcha" or null.
export function detectBotCheck({ title = "", text = "", html = "", frameUrls = [] } = {}) {
  const markup = String(html || "").slice(0, MAX_HTML_CHARS);
  const frames = (frameUrls || []).map(String);
  if (frames.some((url) => /challenges\.cloudflare\.com/i.test(url)) || CLOUDFLARE_MARKUP.test(markup) || CLOUDFLARE_TITLE.test(title) || CLOUDFLARE_TEXT.test(text)) return "cloudflare";
  if (frames.some((url) => HCAPTCHA_FRAME.test(url)) || HCAPTCHA_MARKUP.test(markup)) return "hcaptcha";
  const visibleRecaptcha = frames.some((url) => RECAPTCHA_FRAME.test(url) && !/[?&]size=invisible\b/i.test(url));
  if (visibleRecaptcha || (RECAPTCHA_MARKUP.test(markup) && !/data-size=["']?invisible/i.test(markup))) return "recaptcha";
  return null;
}

export const BOT_CHECK_HINT = "This page is a bot check: the site blocks automated browsers and refuses even the user's click here, so do not ask again in a loop. Prefer the site's CLI or device web login (e.g. npm login --auth-type=web), or ask the user to do this step in their own browser.";
