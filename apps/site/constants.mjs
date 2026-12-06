// SPDX-License-Identifier: AGPL-3.0-only
export const SITE = "https://getnoyau.com";
export const DEMO = "/demo/";
export const REPO = "https://github.com/getnoyau/noyau";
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
  unix: "curl -fsSL https://getnoyau.com/install.sh | sh",
  docker: "docker run -d --name noyau -p 4242:4242 -v noyau-data:/data -v noyau-home:/home/noyau --restart unless-stopped ghcr.io/getnoyau/noyau:latest",
  npx: "npx github:getnoyau/noyau start",
  windows: "irm https://getnoyau.com/install.ps1 | iex",
};
// Desktop installers attached to the GitHub release v<version>: [file suffix, label]. null = not published yet.
// Each OS can ship from its own release, so versions are per OS.
export const DESKTOP = {
  versions: { windows: "0.282.0", linux: "0.282.0", macos: "0.283.0" },
  files: {
    windows: [["setup-x64.exe", "Windows x64"], ["setup-arm64.exe", "ARM64"], ["portable.exe", "Portable"]],
    linux: [["linux-x86_64.AppImage", "AppImage x64"]],
    macos: [["mac-universal.dmg", "macOS (Apple Silicon + Intel)"], ["mac-universal.zip", "Zip"]],
  },
};
export const desktopUrl = (os, suffix) => {
  const v = DESKTOP.versions[os];
  return `${REPO}/releases/download/v${v}/Noyau-${v}-${suffix}`;
};
export const waitlist =(subject) => `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}`;
// Langues du site vitrine ; la doc, le journal et la page mobile n'existent qu'en EN et FR.
export const LANGS = ["en", "fr", "es", "de"];
export const DOC_LANGS = ["en", "fr"];
