#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// GitHub release notes for a version, taken from its entry in apps/site/changelog.mjs.
//   node scripts/release-notes.mjs 0.305.3 > notes.md   # exits 1 when the release has no changelog entry
import { pathToFileURL } from "node:url";
import { CHANGELOG } from "../apps/site/changelog.mjs";

export function releaseNotes(version, changelog = CHANGELOG) {
  const entry = changelog.find((item) => item.to === version);
  if (!entry) return null;
  const range = entry.from === entry.to ? entry.to : `${entry.from} → ${entry.to}`;
  const link = `https://getnoyau.com/changelog/#v${entry.to.replace(/\./g, "-")}`;
  return [`## ${entry.en.title}`, "", ...entry.en.items.map((item) => `- ${item}`), "", `Versions ${range} · [Changelog](${link})`, ""].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const version = String(process.argv[2] || "").replace(/^v/, "");
  const notes = releaseNotes(version);
  if (!notes) {
    console.error(`No changelog entry ends at ${version || "(no version given)"}: add one at the top of apps/site/changelog.mjs before releasing.`);
    process.exit(1);
  }
  process.stdout.write(notes);
}
