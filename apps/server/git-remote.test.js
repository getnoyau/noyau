// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { authConfig, createGitRemote, gitEnv, scrub } from "./git-remote.js";
import { startForge } from "./test-support/fake-forge.js";

const run = promisify(execFile);
const TOKEN = "glpat-remote-secret-0123456789";
const BASE64 = Buffer.from(`oauth2:${TOKEN}`).toString("base64");
const author = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"];
const g = (cwd, ...args) => run("git", [...author, ...args], { cwd }).then(({ stdout }) => stdout.trim());

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-git-remote-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const serverRoot = path.join(dir, "server");
  const seed = path.join(dir, "seed");
  await fs.mkdir(path.join(serverRoot, "grp"), { recursive: true });
  await run("git", ["init", "-q", "--bare", "-b", "main", path.join(serverRoot, "grp", "app.git")]);
  await fs.mkdir(seed);
  await g(seed, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(seed, "README.md"), "hello\n");
  await g(seed, "add", ".");
  await g(seed, "commit", "-q", "-m", "init");
  await g(seed, "push", "-q", path.join(serverRoot, "grp", "app.git"), "main");
  const server = await startForge(t, { root: serverRoot, token: TOKEN });
  const commands = [];
  const recorder = async (file, args, options) => {
    const global = options.env?.GIT_CONFIG_GLOBAL;
    const authFile = global && global !== "/dev/null" ? global : null;
    const auth = authFile ? { authFile, authMode: (await fs.stat(authFile)).mode & 0o777, authText: await fs.readFile(authFile, "utf8") } : {};
    commands.push({ args, env: options.env, ...auth });
    return run(file, args, options);
  };
  const remote = createGitRemote({ mirrorsDir: path.join(dir, "data", "mirrors"), run: recorder, allowPrivate: () => true });
  return { dir, serverRoot, seed, server, remote, commands, cloneUrl: `${server.url}/grp/app.git` };
}

test("gitEnv ignores user config, forbids other protocols and never carries the header itself", () => {
  const env = gitEnv({ authFile: "/data/git-providers/mirrors-auth/x.gitconfig" });
  const pairs = Object.fromEntries(Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]));
  assert.equal(env.GIT_CONFIG_GLOBAL, "/data/git-providers/mirrors-auth/x.gitconfig");
  assert.equal(gitEnv().GIT_CONFIG_GLOBAL, "/dev/null");
  assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(pairs["protocol.allow"], "never");
  assert.equal(pairs["http.followRedirects"], "false");
  assert.ok(!Object.keys(pairs).some((key) => /extraHeader/i.test(key)));
  assert.equal(pairs["protocol.file.allow"], undefined);
  assert.equal(gitEnv().GIT_CONFIG_KEY_6, undefined);
  assert.equal(gitEnv({ local: true, safeDirectory: "/p" }).GIT_CONFIG_VALUE_7, "/p");
  assert.equal(authConfig("https://gitlab.example.com", "Authorization: Basic x"), "[http \"https://gitlab.example.com/\"]\n\textraHeader = Authorization: Basic x\n");
  assert.throws(() => authConfig("https://a\"b", "x"), /Invalid/);
  assert.throws(() => authConfig("https://a.example", "x\n[core]"), /Invalid/);
  assert.equal(scrub(`fatal: ${TOKEN} Authorization: Basic abc`, [TOKEN]), "fatal: [redacted] Authorization: [redacted]");
});

test("clone, fetch and push go through the mirror; the token never reaches the project, args or remote URL", async (t) => {
  const { dir, serverRoot, seed, server, remote, commands, cloneUrl } = await setup(t);
  const target = path.join(dir, "projects", "app");
  await fs.mkdir(target, { recursive: true });
  await remote.clone({ projectId: "project-abc", provider: "gitlab", cloneUrl, token: TOKEN, branch: "main", target });
  assert.equal(await fs.readFile(path.join(target, "README.md"), "utf8"), "hello\n");
  assert.equal(await g(target, "remote", "get-url", "origin"), cloneUrl);

  // New remote commit, then fetch into the project's origin/main.
  await fs.writeFile(path.join(seed, "NEWS.md"), "news\n");
  await g(seed, "add", ".");
  await g(seed, "commit", "-q", "-m", "news");
  await g(seed, "push", "-q", path.join(serverRoot, "grp", "app.git"), "main");
  await remote.fetch({ projectId: "project-abc", provider: "gitlab", cloneUrl, token: TOKEN, top: target });
  assert.equal(await g(target, "rev-parse", "origin/main"), await g(seed, "rev-parse", "HEAD"));

  // Agent branch pushed to the forge.
  await g(target, "checkout", "-q", "-b", "agent/fix");
  await fs.writeFile(path.join(target, "fix.txt"), "fix\n");
  await g(target, "add", ".");
  await g(target, "commit", "-q", "-m", "fix");
  await remote.push({ projectId: "project-abc", provider: "gitlab", cloneUrl, token: TOKEN, top: target, branch: "agent/fix" });
  assert.equal(await g(path.join(serverRoot, "grp", "app.git"), "rev-parse", "agent/fix"), await g(target, "rev-parse", "HEAD"));
  assert.equal(await g(target, "rev-parse", "origin/agent/fix"), await g(target, "rev-parse", "HEAD"));

  // Nothing on disk in the project or the mirror holds the token.
  const files = [path.join(target, ".git", "config"), path.join(dir, "data", "mirrors", "project-abc.git", "config"), path.join(dir, "data", "mirrors", "project-abc.git", "FETCH_HEAD")];
  for (const file of files) {
    const text = await fs.readFile(file, "utf8").catch(() => "");
    assert.ok(!text.includes(TOKEN) && !text.includes(BASE64), file);
  }
  // Never in a command line nor an environment: forge calls read it from a 0600 file that is gone once they return.
  const authDir = path.join(dir, "data", "mirrors-auth");
  for (const command of commands) {
    assert.ok(!command.args.join(" ").includes(TOKEN) && !command.args.join(" ").includes(BASE64));
    const envText = JSON.stringify(command.env || {});
    assert.ok(!envText.includes(TOKEN) && !envText.includes(BASE64), command.args.join(" "));
    const talksToForge = command.args.includes(cloneUrl);
    assert.equal(command.authFile?.startsWith(`${authDir}${path.sep}`) ?? false, talksToForge, command.args.join(" "));
    if (talksToForge) {
      assert.equal(command.authMode, 0o600);
      assert.ok(command.authText.includes(BASE64));
    }
  }
  assert.deepEqual(await fs.readdir(authDir), []);
  assert.equal((await fs.stat(authDir)).mode & 0o777, 0o700);
  assert.ok(server.seen.every((hit) => hit.authorization));
});

test("a wrong token fails cleanly without echoing it, and leaves no mirror", async (t) => {
  const { dir, remote, cloneUrl } = await setup(t);
  const target = path.join(dir, "projects", "bad");
  await fs.mkdir(target, { recursive: true });
  await assert.rejects(
    remote.clone({ projectId: "project-bad", provider: "gitlab", cloneUrl, token: "wrong-token-123456", branch: "main", target }),
    (error) => /Access denied/.test(error.message) && !error.message.includes("wrong-token-123456"),
  );
  await assert.rejects(fs.access(path.join(dir, "data", "mirrors", "project-bad.git")));
});

test("pushing without a mirror, or an invalid branch, is refused", async (t) => {
  const { dir, remote, cloneUrl } = await setup(t);
  await assert.rejects(remote.push({ projectId: "project-none", provider: "gitlab", cloneUrl, token: TOKEN, top: dir, branch: "agent/x" }), (error) => error.statusCode === 409);
  await assert.rejects(remote.push({ projectId: "project-none", provider: "gitlab", cloneUrl, token: TOKEN, top: dir, branch: "--force" }), /branch/);
  assert.throws(() => remote.mirrorOf("../escape"), /Invalid project/);
});

test("without the private-host opt-in, plain http and internal servers are refused", async () => {
  const remote = createGitRemote({ mirrorsDir: "/nonexistent", allowPrivate: () => false, lookup: async () => [{ address: "10.0.0.2", family: 4 }] });
  await assert.rejects(remote.fetch({ projectId: "p", provider: "gitlab", cloneUrl: "http://127.0.0.1:1/x/y.git", token: TOKEN, top: "/tmp" }), /https/);
  await assert.rejects(remote.fetch({ projectId: "p", provider: "gitlab", cloneUrl: "https://intranet.example.com/x/y.git", token: TOKEN, top: "/tmp" }), (error) => error.statusCode === 403);
  // GitHub Enterprise follows the same rules as a self-hosted GitLab.
  await assert.rejects(remote.fetch({ projectId: "p", provider: "github", cloneUrl: "https://ghe.intranet.example.com/x/y.git", token: TOKEN, top: "/tmp" }), (error) => error.statusCode === 403);
});
