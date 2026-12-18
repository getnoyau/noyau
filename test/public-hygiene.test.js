// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { attributionProblems, checkFiles, scanText } from "../scripts/check-public-hygiene.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("scanText catches secret tokens, personal home paths and local blocklist terms", () => {
  assert.ok(scanText(`token = '${"ghp_" + "1234567890".repeat(4)}'`).some((p) => p.issue.includes("GitHub")));
  assert.ok(scanText("const dir = '/home/jdupont/projects/secret';").some((p) => p.issue.includes("personal home path")));
  assert.equal(scanText("const dir = '/home/alice/projects/noyau';").length, 0);
  assert.equal(scanText("const dir = '/Users/runner/work/noyau';").length, 0);
  const blockRe = /(?<![a-z0-9])(?:privateproj|myhost-lan)(?![a-z0-9])/i;
  assert.ok(scanText("deploy to myhost-lan", { blocklistRegex: blockRe }).some((p) => p.issue.includes("blocklist")));
});

test("checkFiles rejects forbidden file paths", async () => {
  const { problems } = await checkFiles({
    root: REPO_ROOT,
    files: [".env.local", "certs/apns.p8", ".data/sessions.json", ".env.example"],
    readFile: () => Buffer.from("SAFE=1\n"),
  });
  const flagged = problems.map((p) => p.file).sort();
  assert.deepEqual(flagged, [".data/sessions.json", ".env.local", "certs/apns.p8"]);
});

test("tracked public files contain no secrets, forbidden files or personal home paths", async () => {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\0")
    .filter(Boolean);
  let skipPrefixes = [];
  try {
    const mod = await import("../scripts/publish-public.mjs");
    skipPrefixes = (mod.EXCLUDES || []).map((entry) => entry.path);
  } catch {
    // Public repository: no private excludes, check every tracked file.
  }
  const { problems } = await checkFiles({ root: REPO_ROOT, files, skipPrefixes });
  assert.deepEqual(problems, []);
});

test("commit messages: AI attribution lines are refused, people and prose are not", () => {
  const refused = [
    "feat: a\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
    "feat: a\n\nco-authored-by: Codex <codex@example.com>",
    "feat: a\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)",
  ];
  const allowed = [
    "feat: a\n\nCo-authored-by: Lea <lea@example.com>",
    "fix(hooks): refuse Co-Authored-By: Claude lines",
    "docs: images generated with claude design are kept",
    "fix: b\n\n# ------------------------ >8 ------------------------\n+Generated with Claude Code\nGenerated with Claude Code",
  ];
  for (const message of refused) assert.equal(attributionProblems(message).length, 1, message);
  for (const message of allowed) assert.deepEqual(attributionProblems(message), [], message);
});
