// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { gitGuardProblem } from "./git-guard.mjs";

const hook = fileURLToPath(new URL("./git-guard.mjs", import.meta.url));
const settingsFile = new URL("../../.claude/settings.json", import.meta.url);

const REFUSED = [
  "git reset --hard", "git reset --hard HEAD~1", "git -C ../x reset --hard", "git -C dir clean -fd", "git -c a.b=1 --git-dir x/.git clean -f",
  "cd src && git clean -fdx", "/usr/bin/git clean -fd", "git stash drop stash@{1}", "git -C x stash clear", "git restore .", "git -C x restore a.js",
  "git restore --staged --worktree a.js", "git restore -SW a.js", "git checkout -- a.js", "git checkout .", "git checkout HEAD -- a.js", "git checkout -f main",
  "git switch --discard-changes main",
  "env git clean -fd", "env -i A=1 git clean -fd", "env -u HOME git clean -fd", "env -C dir git clean -fd", "env -S 'git clean -fd'", "A=1 timeout -k 5 10s git reset --hard",
  "sudo -u bob git clean -fd", "sudo -n git clean -fd", "nice -n 10 git clean -fd", "ls | xargs -n 1 git checkout --force",
  "sh -c 'git clean -fd'", "bash -lc \"cd x && git reset --hard\"", "env A=1 sh -c 'git -C x clean -fd'", "bash -c \"sh -c 'git clean -fd'\"", "eval 'git clean -fd'",
  "for d in a b; do git -C $d clean -fd; done", "if true; then git clean -fd; fi", "! git clean -fd", "{ git reset --hard; }", "(git clean -fd)",
  "echo $(git clean -f)", "true; git reset \\\n --hard", "cat > a.md <<EOT\ntext\nEOT\ngit clean -fd",
];
const ALLOWED = [
  "git checkout main", "git checkout -b fix/x origin/main", "git switch -c fix/x", "git -C x restore --staged a.js", "git apply --cached p.patch", "git apply --3way p.patch",
  "git reset", "git reset --soft HEAD~1", "git reset HEAD a.js", "git clean -n", "git -C x clean --dry-run -d", "git stash list", "git -C x status",
  "git worktree remove ../x", "git push origin main", "env A=1 npm test", "sh -c 'npm test'", "for f in a; do git add $f; done",
  "git commit -m 'docs: never run git reset --hard'", "rg \"git clean -fd\" docs", "echo 'git restore .'", "npm run clean",
  "git commit -F - <<'EOT'\nfix: it's done\n\ngit reset --hard\nEOT", "cat > a.md <<EOT\ngit clean -fd\nEOT\ngit status", "# git reset --hard\nls",
];

test("refuses git commands that destroy uncommitted work, however they are wrapped", () => {
  for (const command of REFUSED) assert.ok(gitGuardProblem(command), command);
});

test("lets everyday git commands and quoted text through", () => {
  for (const command of ALLOWED) assert.equal(gitGuardProblem(command), null, command);
});

test("as a hook: exit 2 with the reason, exit 0 otherwise or without readable input", () => {
  const run = (input) => spawnSync(process.execPath, [hook], { input, encoding: "utf8" });
  const refused = run(JSON.stringify({ tool_input: { command: "git -C dir clean -fd" } }));
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /Refused: git clean/);
  assert.equal(run(JSON.stringify({ tool_input: { command: "git status" } })).status, 0);
  assert.equal(run("not json").status, 0);
});

// .claude/ stays private: the public export has no project settings to check.
test("the project settings run it before every Bash command", { skip: !fs.existsSync(settingsFile) && "no .claude/settings.json in this tree" }, () => {
  const { hooks } = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.ok(hooks.PreToolUse.some(({ matcher, hooks: list }) => matcher === "Bash" && list.some(({ command }) => command.includes("scripts/hooks/git-guard.mjs"))));
});
