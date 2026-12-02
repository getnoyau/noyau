// SPDX-License-Identifier: AGPL-3.0-only
export const SITE = "https://getnoyau.com";
export const DEMO = "/demo/";
export const REPO = "https://github.com/gniax/noyau";
export const CONTACT = "contact@getnoyau.com";
export const INDEXNOW_KEY = "8f4c2a9e7b1d6f035c8e4a2b9d7f1e30";
export const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "Bingbot",
];
export const INSTALL = {
  unix: "curl -fsSL https://raw.githubusercontent.com/gniax/noyau/main/scripts/install.sh | sh",
  windows: "irm https://raw.githubusercontent.com/gniax/noyau/main/scripts/install.ps1 | iex",
  npx: "npx github:gniax/noyau start",
};
export const waitlist = (subject) => `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}`;
// Langues du site vitrine ; la doc, le journal et la page mobile n'existent qu'en EN et FR.
export const LANGS = ["en", "fr", "es", "de"];
export const DOC_LANGS = ["en", "fr"];
