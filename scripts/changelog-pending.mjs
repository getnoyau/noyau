#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Lists user-visible git commits since the latest entry in apps/site/changelog.mjs.
// Used by the weekly changelog automation to skip quietly when no new work landed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHANGELOG } from "../apps/site/changelog.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const latest = CHANGELOG[0] || {};
const sinceDate = latest.end || "2026-12-01";

// Find the last commit that touched apps/site/changelog.mjs so we only inspect newer commits.
const lastChangelogCommit = execFileSync(
  "git",
  ["log", "-n", "1", "--format=%H", "--", "apps/site/changelog.mjs"],
  { cwd: root, encoding: "utf8" },
).trim();

const range = lastChangelogCommit ? `${lastChangelogCommit}..HEAD` : "HEAD";
const raw = execFileSync(
  "git",
  ["log", range, "--no-merges", "--format=%h\t%ad\t%s", "--date=short"],
  { cwd: root, encoding: "utf8" },
).trim();

const USER_VISIBLE = /^(feat|fix|perf)(\([^)]+\))?:/i;
const commits = raw
  ? raw
      .split("\n")
      .map((line) => {
        const [hash, date, ...rest] = line.split("\t");
        return { hash, date, subject: rest.join("\t") };
      })
      .filter((item) => USER_VISIBLE.test(item.subject) && !/^docs\(changelog\)/i.test(item.subject))
  : [];

console.log(JSON.stringify({
  hasChanges: commits.length > 0,
  lastChangelogCommit: lastChangelogCommit || null,
  sinceDate,
  currentVersion: pkg.version,
  count: commits.length,
  commits,
}, null, 2));
