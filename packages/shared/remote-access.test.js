// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cloneCommand, parseSshTarget, shellQuote, sshCommand, stripUrlCredentials, usablePath } from "./remote-access.js";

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

test("shell quoting survives quotes, spaces and expansions", () => {
  assert.equal(shellQuote("/home/me/app"), "/home/me/app");
  for (const value of ["/a b/c", "/it's/here", "/$(touch x)/`id`", "/a\"b", "", "-n"]) assert.deepEqual(shArgs(shellQuote(value)), [value]);
});

test("ssh command refuses targets and paths that could inject options or lines", () => {
  for (const target of ["-oProxyCommand=sh", "me@box;rm", "me@box -p 1", "", "me@box:99999", "a b"]) assert.equal(sshCommand({ target, path: "/srv/app" }), null, target);
  for (const path of ["relative/dir", "/srv/app\nrm -rf /", "", null]) assert.equal(sshCommand({ target: "me@box", path }), null, String(path));
  assert.deepEqual(parseSshTarget("box.local"), { user: null, host: "box.local", port: null });
  assert.equal(usablePath("C:\\x"), null);
});

test("clone command checks out the agent's branch without credentials", () => {
  assert.equal(cloneCommand({ remote: "https://tok@git.example.com/org/shop.git", branch: "feat/cart" }), "git clone https://git.example.com/org/shop.git && cd shop && git checkout feat/cart");
  assert.equal(cloneCommand({ remote: "git@github.com:org/shop.git", branch: "HEAD" }), "git clone git@github.com:org/shop.git && cd shop");
  assert.equal(cloneCommand({ remote: "git@github.com:org/shop.git", branch: "--upload-pack=x" }), "git clone git@github.com:org/shop.git && cd shop");
  assert.equal(cloneCommand({ remote: "/srv/shop.git", branch: "main" }), null);
});
