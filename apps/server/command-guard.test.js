// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { destructiveCommand, shellCommands } from "./command-guard.js";

const HOME = "/home/me";
const REFUSED = [
  "git reset --hard", "git reset --hard HEAD~1", "git -C ../x reset --hard", "git -c a.b=c --no-pager reset --hard", "/usr/bin/git reset --hard",
  "cd src && git clean -fd", "git clean -fdx", "git stash drop", "git stash drop stash@{1}", "git stash clear",
  "git restore .", "git restore src/a.js", "git restore --staged --worktree a.js", "git restore -SW a.js",
  "git checkout -- a.js", "git checkout .", "git checkout HEAD -- a.js", "git checkout HEAD a.js", "git checkout -f dev", "git switch --discard-changes dev",
  "git push --force origin main", "git push -f", "git push origin +main", "cd x; git push origin main --force",
  "bash -c 'git reset --hard'", "bash -lc \"cd x && git clean -fd\"", "eval 'git reset --hard'", "FOO=1 timeout 5 git reset --hard",
  "echo $(git clean -f)", 'echo "$(git reset --hard)"', 'echo "now `git clean -fd`"', 'X="$(cd a && (git stash drop))"',
  "bash <<EOF\ngit reset --hard\nEOF", "cat <<'EOF' | sh\ngit clean -fd\nEOF", "cat > a.md <<EOT\ntext\nEOT\ngit clean -fd", "echo '<<EOT'\ngit clean -fd",
  "true; git reset \\\n --hard", "{ git reset --hard; }", "for d in a b; do git -C $d clean -fd; done", "if true; then git clean -fd; fi", "! git clean -fd",
  "env -u HOME git clean -fd", "env -S 'git clean -fd'", "sudo -u bob git clean -fd", "nice -n 10 git clean -fd", "ls | xargs -I X git checkout -f X", "ls | xargs git checkout --",
  "rm -rf /", "rm -rf ~", "rm -rf ~/", "rm -fr /*", "rm -r -f $HOME", 'rm -rf "$HOME"', "rm -rf /home/me", "sudo rm -fr / ", "rm --recursive --force ~",
  "tmux kill-server", "tmux -L default kill-server", "env -u TMUX tmux kill-server",
];
const ALLOWED = [
  "git checkout dev", "git checkout -b fix/x origin/dev", "git checkout -B fix/x origin/dev", "git checkout -t origin/dev", "git checkout --detach origin/main",
  "git restore --staged a.js", "git restore -S .", "git reset", "git reset --soft HEAD~1", "git reset HEAD a.js", "git clean -n", "git clean --dry-run -d",
  "git stash", "git stash pop", "git stash list", "git push origin dev", "git push -u origin feat/x", "git push --force-with-lease origin fix/x", "git worktree add ../x -b y origin/main",
  "git commit -m 'docs: never run git reset --hard'", 'git commit -m "explain git clean -fd"', 'rg "git clean -fd" docs', "echo 'git restore .'", "echo '$(git reset --hard)'",
  "git commit -F - <<'EOT'\nfix: it's done\n\ngit reset --hard\nEOT", "cat > a.md <<EOT\ngit clean -fd\nrm -rf /\nEOT\ngit status", "x=$(cat <<EOT\ngit clean -fd\nEOT\n)", "# git reset --hard\nls",
  "cat <<< 'git reset --hard'", "for f in a; do git add $f; done", "rm -rf ./dist", "rm -rf /tmp/build", "rm -rf ~/projects/x/dist", "rm -f /", "rm -rf dist/*",
  "tmux kill-session -t x", "tmux -L test kill-server", "tmux -S /tmp/x.sock kill-server", "echo tmux kill-server", "", "bash script.sh",
];

for (const command of REFUSED) test(`refused: ${command}`, () => assert.match(destructiveCommand(command, { home: HOME }) || "", /blocked/));
for (const command of ALLOWED) test(`allowed: ${command}`, () => assert.equal(destructiveCommand(command, { home: HOME }), null));

test("commands are split on operators, with quotes removed", () => {
  assert.deepEqual(shellCommands("a 'b c' | d\\ e && f\"g\"h"), [["a", "b c"], ["d e"], ["fgh"]]);
  assert.deepEqual(shellCommands('a "unclosed'), [["a", "unclosed"]]);
});

test("a long hostile text is read quickly and deep nesting ends", () => {
  const startedAt = Date.now();
  destructiveCommand(`echo ${"<<A x\n".repeat(3000)}`);
  destructiveCommand(`echo "${"$(".repeat(3000)}`);
  destructiveCommand(`${"eval ".repeat(50)}git reset --hard`);
  assert.ok(Date.now() - startedAt < 2000);
});
