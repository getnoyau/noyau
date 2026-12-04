// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { describeRemoteAccess } from "./remote-access.js";

const machine = { user: "me", host: "box", target: null, tmuxTmpdir: null };
const repoState = async () => ({ repo: true, top: "/srv/app", branch: "feat/cart", base: "main", onBase: false, dirty: 3, ahead: 1, upstream: "origin/feat/cart", remote: "https://ghp_token@git.example.com/org/app.git" });

test("admins get the folder, ssh login and tmux session; the remote never carries a token", async () => {
  const view = await describeRemoteAccess({ kind: "session", name: "Cart", cwd: "/srv/app", tmuxSession: "noyau-agent-1", shell: true, canShip: true, repoState, machine });
  assert.deepEqual(view.shell, { path: "/srv/app", user: "me", host: "box", target: null, tmux: { session: "noyau-agent-1", tmpdir: null } });
  assert.deepEqual(view.git, { remote: "https://git.example.com/org/app.git", branch: "feat/cart", base: "main", onBase: false, dirty: 3, ahead: 1, pushed: false });
  assert.equal(view.canShip, true);
});

test("members without machine access see clone details only, no server path", async () => {
  const view = await describeRemoteAccess({ kind: "project", name: "App", cwd: "/srv/app", shell: false, repoState, machine });
  assert.equal(view.shell, null);
  assert.equal(view.canShip, false);
  assert.equal(JSON.stringify(view).includes("/srv/app"), false);
  assert.equal(JSON.stringify(view).includes("ghp_"), false);
});

test("a folder outside git, missing or failing gives no clone and no ship", async () => {
  assert.equal((await describeRemoteAccess({ kind: "project", name: "x", cwd: null, shell: true, repoState, machine })).shell, null);
  const failing = await describeRemoteAccess({ kind: "session", name: "x", cwd: "/srv/x", shell: false, canShip: true, repoState: async () => { throw new Error("boom"); }, machine });
  assert.equal(failing.git, null);
  assert.equal(failing.canShip, false);
});
