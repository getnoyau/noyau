// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { conversationMounts, gitEnvironment, isolatedAgentGate, OwnAgentIsolation, ownWritableDirs, releaseCodexThread, sshMount, verifiedCommonDir } from "./own-agent-isolation.js";
import { bwrapAvailable, sandboxCommand } from "./sandbox.js";

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "noyau-own-isolation-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const write = (file, text = "x") => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-C", cwd, ...args], { stdio: "pipe" }).toString();
function isolation({ enabled = false, projects = {}, reason = null } = {}) {
  const features = new Map(enabled ? [["own-agent-isolation", { enabled: true }]] : []);
  return new OwnAgentIsolation({
    featureStore: { get: (key) => features.get(key), set: async (key, value) => { features.set(key, value); } },
    projects: { get: (id) => projects[id], all: () => projects }, isAdmin: (id) => id === "alex", unavailable: () => reason,
  });
}

test("off by default, then the general setting, then each project's own choice", async () => {
  const projects = { on: { agentIsolation: "on", profileId: "alex" }, off: { agentIsolation: "off", profileId: "alex" }, plain: { profileId: "alex" }, sams: { agentIsolation: "off", profileId: "sam" } };
  const own = isolation({ projects });
  const applies = (projectId, extra = {}) => own.applies({ profileId: "alex", projectId, assistant: "claude", ...extra });
  assert.deepEqual([applies("plain"), applies("on"), applies("off"), applies(null)], [false, true, false, false]);
  await own.setEnabled(true);
  assert.deepEqual([applies("plain"), applies("on"), applies("off"), applies(null)], [true, true, false, true]);
  assert.equal(applies("sams"), true, "a member's project cannot lift it");
  assert.equal(own.applies({ profileId: "sam", projectId: "on", assistant: "claude" }), false, "members have their own sandbox");
  assert.equal(applies("plain", { assistant: "shell" }), false, "the owner's terminals stay on the machine");
  assert.equal(applies("off", { assistant: "shell", isolationRequired: true }), true, "an isolated agent's child is never freer");
});

test("an agent that must be isolated does not start without the sandbox", () => {
  assert.throws(() => isolation({ reason: "missing" }).assertAvailable(), { publicCode: "isolation-unavailable" });
  assert.throws(() => isolation({ reason: "platform" }).assertAvailable(), (error) => error.publicCode === "isolation-unavailable" && !/bubblewrap/.test(error.message), "nothing to install on macOS");
  assert.doesNotThrow(() => isolation().assertAvailable());
});

test("the administration card names the projects with their own choice, never a member's", () => {
  const projects = { a: { name: "Atlas", agentIsolation: "on", profileId: "alex" }, b: { name: "Orbit", agentIsolation: "off" }, c: { name: "Plain", profileId: "alex" }, d: { name: "Sam's", agentIsolation: "off", profileId: "sam" } };
  assert.deepEqual(isolation({ projects }).projectChoices(), [{ id: "a", name: "Atlas", isolation: "on" }, { id: "b", name: "Orbit", isolation: "off" }]);
});

test("writable folders: the project, its repository and its real worktrees only", (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo"), secret = path.join(dir, "secret"), other = path.join(dir, "other");
  for (const item of [repo, other]) { fs.mkdirSync(item); git(item, "init", "-q"); git(item, "commit", "-q", "--allow-empty", "-m", "x"); }
  git(repo, "worktree", "add", "-q", path.join(dir, "trees", "a"));
  git(other, "worktree", "add", "-q", path.join(dir, "trees", "b"));
  write(path.join(secret, "key"));
  const tree = path.join(dir, "trees", "a");
  assert.deepEqual(ownWritableDirs({ cwd: tree }).sort(), [path.join(repo, ".git"), tree].sort());
  assert.deepEqual(ownWritableDirs({ cwd: tree, rootPath: repo }).sort(), [repo, tree].sort(), "another repository's worktree next to it stays out");

  // The agent rewrites files it can write to reach another folder.
  write(path.join(repo, ".git", "worktrees", "evil", "gitdir"), `${secret}/.git\n`);
  fs.symlinkSync(secret, path.join(repo, "link"));
  write(path.join(repo, ".git", "worktrees", "evil2", "gitdir"), `${path.join(repo, "link")}/.git\n`);
  assert.equal(ownWritableDirs({ cwd: repo }).some((item) => item.startsWith(secret)), false);
  write(path.join(tree, ".git"), `gitdir: ${path.join(other, ".git", "worktrees", "b")}\n`);
  assert.equal(verifiedCommonDir(tree), null, "that repository does not know this worktree");
  write(path.join(tree, ".git"), `gitdir: ${secret}\n`);
  assert.deepEqual(ownWritableDirs({ cwd: tree }), [tree]);
  fs.rmSync(path.join(tree, ".git"));
  fs.symlinkSync(secret, path.join(tree, ".git"));
  assert.deepEqual(ownWritableDirs({ cwd: tree }), [tree]);
});

test("conversations: only this folder's Claude threads, and a Codex folder of the agent's own", (t) => {
  const dir = tempDir(t);
  const outside = write(path.join(dir, "claude", "projects", "-elsewhere", "aaaaaaaa-1.jsonl"), "thread");
  const claude = conversationMounts({ engine: "claude", configDir: path.join(dir, "claude"), cwd: "/work/app", command: ["claude", "--resume", "aaaaaaaa-1"], transcriptPath: outside, wasIsolated: false });
  assert.deepEqual(claude, [{ source: path.join(dir, "claude", "projects", "-work-app"), dest: path.join(dir, "claude", "projects", "-work-app") }]);
  assert.equal(fs.readFileSync(path.join(claude[0].source, "aaaaaaaa-1.jsonl"), "utf8"), "thread");
  conversationMounts({ engine: "claude", configDir: path.join(dir, "claude"), cwd: "/work/b", command: ["claude", "--resume", "aaaaaaaa-1"], transcriptPath: outside, wasIsolated: true });
  assert.equal(fs.existsSync(path.join(dir, "claude", "projects", "-work-b", "aaaaaaaa-1.jsonl")), false, "an isolated agent's own report brings nothing in");

  const codex = path.join(dir, "codex"), rollout = path.join("2026", "12", "12", "rollout-thread-12345678.jsonl");
  write(path.join(codex, "sessions", rollout), "v1");
  const options = { engine: "codex", configDir: codex, cwd: "/work/app", agentKey: "noyau-a", command: ["codex", "resume", "thread-12345678"], wasIsolated: false };
  const [mount] = conversationMounts(options);
  assert.equal(mount.dest, path.join(codex, "sessions"));
  assert.equal(fs.readFileSync(path.join(mount.source, rollout), "utf8"), "v1");
  // Isolation lifted: the thread goes back, never through a link the agent left.
  fs.writeFileSync(path.join(mount.source, rollout), "v2, longer");
  fs.utimesSync(path.join(mount.source, rollout), new Date(), new Date(Date.now() + 5000));
  releaseCodexThread({ configDir: codex, agentKey: "noyau-a", threadId: "thread-12345678" });
  assert.equal(fs.readFileSync(path.join(codex, "sessions", rollout), "utf8"), "v2, longer");
  const target = write(path.join(dir, "host-file"), "untouched");
  fs.rmSync(path.join(mount.source, "2026"), { recursive: true });
  fs.mkdirSync(path.join(dir, "elsewhere"));
  fs.symlinkSync(path.join(dir, "elsewhere"), path.join(mount.source, "2026"));
  conversationMounts(options);
  assert.deepEqual(fs.readdirSync(path.join(dir, "elsewhere")), []);
  assert.equal(fs.readFileSync(target, "utf8"), "untouched");
});

test("git: identity always, SSH through the relay only when there is one", () => {
  const plain = gitEnvironment({ identity: { name: "Alex", email: "a@example.com" } });
  assert.equal(plain.GIT_CONFIG_COUNT, "2");
  assert.equal(plain.GIT_SSH_COMMAND, undefined);
  const ssh = gitEnvironment({ identity: {}, hosts: ["github.com"], ssh: true });
  assert.deepEqual([ssh.GIT_CONFIG_KEY_0, ssh.GIT_CONFIG_VALUE_0], ["url.git@github.com:.pushInsteadOf", "https://github.com/"]);
  assert.match(ssh.GIT_SSH_COMMAND, /IdentityAgent=\/tmp\/noyau-ssh\/agent\.sock/);
});

test("an isolated agent cannot act through one that runs on the machine", async () => {
  const sessions = new Map([["iso", { isolated: true }], ["iso2", { isolated: true }], ["host", {}]]);
  const gate = isolatedAgentGate({ sessions, resolve: async (target) => ({ sessionId: target }) });
  const call = async (method, url, agentSessionId = "iso") => {
    let status = 200;
    await gate({ method, path: url, agentSessionId, profile: { id: "alex" } }, { status(code) { status = code; return this; }, json() {} }, (error) => { if (error) throw error; });
    return status;
  };
  for (const url of ["/api/agent-tools/agents/host/send", "/api/agent-tools/agents/host/stop", "/api/sessions/host/migrate", "/api/ai/jobs", "/api/agent-tools/claude-design", "/api/agent-tools/chrome", "/api/agent-tools/agents/iso/assign-project"]) assert.equal(await call("POST", url), 403, url);
  assert.equal(await call("GET", "/api/agent-tools/agents/host/context"), 403);
  for (const url of ["/api/agent-tools/agents/iso2/send", "/api/agent-tools/agents/iso/memory/notes", "/api/agent-tools/agents/create", "/api/todos"]) assert.equal(await call("POST", url), 200, url);
  assert.equal(await call("POST", "/api/agent-tools/agents/iso/send", "host"), 200, "agents outside the sandbox are unchanged");
});

test("in the real sandbox: keys, accounts, Noyau's data and other projects are out of reach, the project is writable", { skip: !bwrapAvailable() && "bwrap unavailable" }, (t) => {
  const dir = tempDir(t);
  // Outside /tmp: the sandbox has its own.
  const base = fs.mkdtempSync(path.join(process.cwd(), ".own-isolation-test-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, "home"), data = path.join(base, "data"), root = path.join(base, "noyau"), repo = path.join(home, "projects", "app"), tree = path.join(home, "projects", "trees", "a");
  for (const file of [".ssh/id_ed25519", ".aws/credentials", ".config/gh/hosts.yml", ".npmrc", "projects/other/file", ".claude/settings.json", ".claude/projects/-other/x.jsonl"]) write(path.join(home, file));
  write(path.join(data, "access-token")); fs.mkdirSync(root); fs.mkdirSync(path.join(base, "private")); fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q"); git(repo, "commit", "-q", "--allow-empty", "-m", "x"); git(repo, "worktree", "add", "-q", tree);
  const relay = path.join(base, "relay"); write(path.join(relay, "known_hosts"), "hosts");
  const args = sandboxCommand(["/bin/sh", "-c", `
    for f in .ssh/id_ed25519 .aws/credentials .config/gh/hosts.yml .npmrc projects/other/file .claude/settings.json .claude/projects/-other/x.jsonl; do test -e "$HOME/$f" && echo "SEEN $f"; done
    test -e ${data}/access-token && echo "SEEN data"
    echo hi > ${repo}/new && echo hi > file && git add file && git commit -qm inside && echo COMMITTED
    cat /tmp/noyau-ssh/known_hosts; echo; echo x 2>/dev/null > /tmp/noyau-ssh/known_hosts || echo RELAY-READONLY`], {
    cwd: tree, home: path.join(base, "private"), hostHome: home, root, dataDir: data,
    writable: ownWritableDirs({ cwd: tree, rootPath: repo }), binds: [sshMount(relay), ...conversationMounts({ engine: "claude", configDir: path.join(home, ".claude"), cwd: tree })],
    env: { PATH: process.env.PATH, ...gitEnvironment({ identity: { name: "Alex", email: "a@example.com" } }) },
  });
  const output = execFileSync(args[0], args.slice(1), { stdio: "pipe", cwd: dir }).toString();
  assert.doesNotMatch(output, /SEEN/);
  assert.match(output, /COMMITTED/);
  assert.match(output, /hosts\nRELAY-READONLY/);
  assert.match(git(repo, "log", "--all", "--format=%an %s"), /Alex inside/);
});
