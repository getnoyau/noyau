// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";

export const SITE = "https://getnoyau.com";
export const DEMO = "/demo/";
export const REPO = "https://github.com/getnoyau/noyau";
export const CONTACT = "contact@getnoyau.com";
// Published Android app; iOS is not on the App Store yet.
export const PLAY_STORE = "https://play.google.com/store/apps/details?id=com.getnoyau.app";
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
// Desktop installers on GitHub releases: [file suffix, label]. versions = fallback when the release lookup at build
// time fails; resolveDesktopReleases() points each OS at the newest release that carries its files.
export const DESKTOP = {
  versions: { windows: "0.282.0", linux: "0.282.0", macos: "0.283.0", android: "0.282.0" },
  files: {
    windows: [["setup-x64.exe", "Windows x64"], ["setup-arm64.exe", "ARM64"], ["portable.exe", "Portable"], ["win-x64.zip", "Zip x64"], ["win-arm64.zip", "Zip ARM64"]],
    linux: [["linux-x86_64.AppImage", "AppImage x64"], ["linux-arm64.AppImage", "AppImage ARM64"], ["amd64.deb", ".deb x64"], ["arm64.deb", ".deb ARM64"], ["linux-x64.tar.gz", "tar.gz x64"], ["linux-arm64.tar.gz", "tar.gz ARM64"]],
    macos: [["mac-arm64.dmg", "Apple Silicon"], ["mac-x64.dmg", "Intel"], ["mac-universal.dmg", "macOS (Apple Silicon + Intel)"], ["mac-arm64.zip", "Zip Apple Silicon"], ["mac-x64.zip", "Zip Intel"], ["mac-universal.zip", "Zip"]],
    android: [["android.apk", "APK"]],
  },
};
const PINNED_FILES = { windows: ["setup-x64.exe", "setup-arm64.exe", "portable.exe"], linux: ["linux-x86_64.AppImage"], macos: ["mac-universal.dmg", "mac-universal.zip"], android: [] };
const keepPinned = (os) => { DESKTOP.files[os] = DESKTOP.files[os].filter(([suffix]) => PINNED_FILES[os].includes(suffix)); };
export const hasDesktopFile = (os, suffix) => DESKTOP.files[os].some(([name]) => name === suffix);
export const desktopUrl = (os, suffix) => {
  const v = DESKTOP.versions[os];
  return `${REPO}/releases/download/v${v}/Noyau-${v}-${suffix}`;
};
// Per OS, the newest published release holding one of its installers; files missing from that release are dropped.
export function applyDesktopReleases(releases) {
  const found = {};
  for (const [os, files] of Object.entries(DESKTOP.files)) {
    for (const release of releases) {
      if (release.draft || release.prerelease) continue;
      const v = String(release.tag_name || "").replace(/^v/, "");
      const names = new Set((release.assets || []).map((asset) => asset.name));
      if (!files.some(([suffix]) => names.has(`Noyau-${v}-${suffix}`))) continue;
      DESKTOP.versions[os] = v;
      DESKTOP.files[os] = files.filter(([suffix]) => names.has(`Noyau-${v}-${suffix}`));
      found[os] = v;
      break;
    }
    if (!found[os]) keepPinned(os);
  }
  return found;
}
export async function resolveDesktopReleases({ fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const api = REPO.replace("https://github.com/", "https://api.github.com/repos/");
  try {
    // A build without a token (the deploy's CI machine) gets the list fetched by the deploying machine.
    const file = process.env.NOYAU_RELEASES_FILE;
    if (file && fs.existsSync(file)) return applyDesktopReleases(JSON.parse(fs.readFileSync(file, "utf8")));
    // Anonymous calls share a 60/hour quota per IP: a token (CI or `gh auth token`) keeps the lookup from failing.
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    const headers = { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    const response = await fetchImpl(`${api}/releases?per_page=30`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return applyDesktopReleases(await response.json());
  } catch (error) {
    // Without the lookup, links stay on the pinned fallback versions, whose original file lists are all published.
    for (const os of Object.keys(PINNED_FILES)) keepPinned(os);
    return { error: error.message };
  }
}
export const waitlist =(subject) => `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}`;
// Marketing site languages (URL prefixes); the docs, changelog and mobile page exist only in EN and FR.
export const LANGS = ["en", "fr", "es", "de", "it", "pt", "nl", "pl", "ja", "ko", "zh"];
// BCP 47 tag of a site language, for lang, hreflang and inLanguage: /pt/ is Brazilian, /zh/ Simplified Chinese.
const LANG_TAGS = { pt: "pt-BR", zh: "zh-CN" };
export const langTag = (lang) => LANG_TAGS[lang] || lang;
export const DOC_LANGS = ["en", "fr"];
