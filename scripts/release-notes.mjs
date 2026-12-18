#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// GitHub release notes for a version, taken from its entry in apps/site/changelog.mjs.
//   node scripts/release-notes.mjs 0.305.3 > notes.md   # exits 1 when the release has no changelog entry, or an untranslated one
import { pathToFileURL } from "node:url";
import { CHANGELOG } from "../apps/site/changelog.mjs";
import { RELEASE_LANGUAGES } from "./changelog-fragments.mjs";

// GitHub lists assets alphabetically, so the update feeds (latest*.yml) come first: point people to the right installer up front.
export function downloadTable(version) {
  const base = `https://github.com/getnoyau/noyau/releases/download/v${version}/Noyau-${version}`;
  const rows = [
    ["Windows", `[Installer x64](${base}-setup-x64.exe) · [ARM64](${base}-setup-arm64.exe) · [Portable](${base}-portable.exe)`],
    ["macOS", `[Apple silicon](${base}-mac-arm64.dmg) · [Intel](${base}-mac-x64.dmg)`],
    ["Linux", `[AppImage x64](${base}-linux-x86_64.AppImage) · [ARM64](${base}-linux-arm64.AppImage) · [.deb x64](${base}-amd64.deb) · [.deb ARM64](${base}-arm64.deb)`],
    ["Android", `[APK](${base}-android.apk)`],
  ];
  return [
    "## Download",
    "",
    "| System | Files |",
    "|---|---|",
    ...rows.map(([system, links]) => `| ${system} | ${links} |`),
    "",
    "Server install (script, npx, Docker): [getnoyau.com/download](https://getnoyau.com/download/). The `latest*.yml`, `.blockmap` and `SHA256SUMS` files are used by automatic updates and checksum checks: no need to download them.",
    "",
  ];
}

/** Languages the version's entry still lacks: between releases the merge queue writes it in English only. */
export function missingLanguages(version, changelog = CHANGELOG) {
  const entry = changelog.find((item) => item.to === version);
  return RELEASE_LANGUAGES.filter((lang) => !entry?.[lang]?.title || entry[lang].items.length !== entry.en.items.length);
}

// GitHub turns "@name" into a mention and lists that account among the release's contributors.
export const unmention = (text) => text.replace(/(^|[^\w`])@([A-Za-z0-9][\w-]*)/g, "$1`@$2`");

export function releaseNotes(version, changelog = CHANGELOG) {
  const entry = changelog.find((item) => item.to === version);
  if (!entry) return null;
  const range = entry.from === entry.to ? entry.to : `${entry.from} → ${entry.to}`;
  const link = `https://getnoyau.com/changelog/#v${entry.to.replace(/\./g, "-")}`;
  return [...downloadTable(entry.to), `## ${entry.en.title}`, "", ...entry.en.items.map((item) => `- ${unmention(item)}`), "", `Versions ${range} · [Changelog](${link})`, ""].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const version = String(process.argv[2] || "").replace(/^v/, "");
  const notes = releaseNotes(version);
  if (!notes) {
    console.error(`No changelog entry ends at ${version || "(no version given)"}: add one at the top of apps/site/changelog.mjs before releasing.`);
    process.exit(1);
  }
  const missing = missingLanguages(version);
  if (missing.length) {
    console.error(`The changelog entry of ${version} is not translated (${missing.join(", ")}): translate it in apps/site/changelog.mjs before releasing.`);
    process.exit(1);
  }
  process.stdout.write(notes);
}
