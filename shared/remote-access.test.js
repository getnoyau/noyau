// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { buildEditorUri, cloneCommand, editorCliCommand, parseSshTarget, shellQuote, sshCommand, stripUrlCredentials, tmuxAttachCommand, usablePath } from "./remote-access.js";

// What sh would see as argv after parsing the quoted text.
const shArgs = (text) => JSON.parse(execFileSync("sh", ["-c", `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${text}`], { encoding: "utf8" }));

test("strips user, password and tokens from remote URLs", () => {
  assert.equal(stripUrlCredentials("https://ghp_secretToken123@git.example.com/org/repo.git"), "https://git.example.com/org/repo.git");
  assert.equal(stripUrlCredentials("https://x-access-token:abc123@git.example.com/org/repo.git"), "https://git.example.com/org/repo.git");
  assert.equal(stripUrlCredentials("https://user:pass@gitlab.example.com/a/b.git?private_token=zzz#frag"), "https://gitlab.example.com/a/b.git");
  assert.equal(stripUrlCredentials("ssh://git:secret@host.example.com:2222/org/repo.git"), "ssh://git@host.example.com:2222/org/repo.git");
  assert.equal(stripUrlCredentials("git@github.com:org/repo.git"), "git@github.com:org/repo.git");
  assert.equal(stripUrlCredentials("https://github.com/org/repo"), "https://github.com/org/repo");
});

test("drops remotes that would reveal local paths or cannot be parsed safely", () => {
  for (const value of ["/home/me/repos/app.git", "file:///srv/git/app.git", "../app.git", "C:\\repos\\app", "", null, "https://github.com/a\nb", "host:path/with@secret", "ext::sh -c touch"]) {
    assert.equal(stripUrlCredentials(value), null, String(value));
  }
});

test("shell quoting survives quotes, spaces and expansions", () => {
  assert.equal(shellQuote("/home/me/app"), "/home/me/app");
  for (const value of ["/a b/c", "/it's/here", "/$(touch x)/`id`", "/a\"b", "", "-n"]) assert.deepEqual(shArgs(shellQuote(value)), [value]);
});

test("ssh command lands in the folder, quoted twice for the local and the remote shell", () => {
  assert.equal(sshCommand({ target: "me@box", path: "/home/me/app" }), `ssh -t me@box 'cd /home/me/app && exec "$SHELL" -l'`);
  assert.equal(sshCommand({ target: "me@box:2222", path: "/srv/app" }), `ssh -t -p 2222 me@box 'cd /srv/app && exec "$SHELL" -l'`);
  const tricky = "/home/me/it's $(rm -rf ~)";
  const command = sshCommand({ target: "me@box", path: tricky });
  const args = shArgs(command.slice("ssh ".length));
  assert.deepEqual(args.slice(0, 2), ["-t", "me@box"]);
  // The remote shell parses args[2] again: cd must receive the exact path.
  assert.deepEqual(shArgs(args[2].replace(/ && exec "\$SHELL" -l$/, "").replace(/^cd /, "")), [tricky]);
});

test("ssh command refuses targets and paths that could inject options or lines", () => {
  for (const target of ["-oProxyCommand=sh", "me@box;rm", "me@box -p 1", "", "me@box:99999", "a b"]) assert.equal(sshCommand({ target, path: "/srv/app" }), null, target);
  for (const path of ["relative/dir", "/srv/app\nrm -rf /", "", null]) assert.equal(sshCommand({ target: "me@box", path }), null, String(path));
  assert.deepEqual(parseSshTarget("box.local"), { user: null, host: "box.local", port: null });
  assert.equal(usablePath("C:\\x"), null);
});

test("tmux attach uses the agent's session name and the socket folder when moved", () => {
  assert.equal(tmuxAttachCommand({ target: "me@box", session: "noyau-agent-abc-12" }), "ssh -t me@box 'tmux attach -t noyau-agent-abc-12'");
  assert.equal(tmuxAttachCommand({ target: "me@box", session: "noyau-agent-abc-12", tmpdir: "/tmp" }), "ssh -t me@box 'TMUX_TMPDIR=/tmp tmux attach -t noyau-agent-abc-12'");
  assert.equal(tmuxAttachCommand({ target: "me@box", session: "x;rm" }), null);
});

test("clone command checks out the agent's branch without credentials", () => {
  assert.equal(cloneCommand({ remote: "https://tok@git.example.com/org/shop.git", branch: "feat/cart" }), "git clone https://git.example.com/org/shop.git && cd shop && git checkout feat/cart");
  assert.equal(cloneCommand({ remote: "git@github.com:org/shop.git", branch: "HEAD" }), "git clone git@github.com:org/shop.git && cd shop");
  assert.equal(cloneCommand({ remote: "git@github.com:org/shop.git", branch: "--upload-pack=x" }), "git clone git@github.com:org/shop.git && cd shop");
  assert.equal(cloneCommand({ remote: "/srv/shop.git", branch: "main" }), null);
});

test("editor URI and CLI target the session folder", () => {
  assert.equal(buildEditorUri({ cwd: "/srv/my app", editor: "cursor", mode: "ssh", sshTarget: "me@box" }), "cursor://vscode-remote/ssh-remote+me@box/srv/my%20app");
  assert.equal(buildEditorUri({ cwd: "/srv/app", hostname: "localhost" }), "vscode://file/srv/app");
  assert.equal(editorCliCommand({ cwd: "/srv/my app", mode: "ssh", sshTarget: "me@box" }), "code --remote ssh-remote+me@box '/srv/my app'");
  assert.equal(editorCliCommand({ cwd: "/srv/app", mode: "tunnel", tunnelName: "laptop" }), "code --remote tunnel+laptop /srv/app");
});
