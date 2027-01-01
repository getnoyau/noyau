// SPDX-License-Identifier: AGPL-3.0-only
// The check on a real repository: what it marks, what it leaves alone, and when it does nothing at all.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OutdatedCheck } from "./outdated-check.js";
import { factLine, ProjectFacts } from "./project-facts.js";

const agent = { profileId: "owner", agentId: "noyau-agent-a", name: "Atlas" };

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-outdated-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, "repo");
  await fs.mkdir(root, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" }).trim();
  const commit = async (file, text, title) => {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
    git("add", "-A");
    git("commit", "-qm", title);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  await commit("scripts/old.sh", "old", "add the old script");
  git("switch", "-qc", "feat/landed");
  const landed = await commit("landed.txt", "1", "landed work");
  git("switch", "-qc", "feat/open", "main");
  await commit("open.txt", "1", "open work");
  git("switch", "-q", "main");
  await commit("AGENTS.md", "Deploy with scripts/old.sh.\nTest with scripts/new.sh.", "instructions");
  git("cherry-pick", landed);
  await commit("lib/init.sh", "1", "a file that will move");
  await fs.mkdir(path.join(root, "src"));
  git("mv", "lib", "src/lib");
  git("rm", "-q", "scripts/old.sh");
  await commit("scripts/new.sh", "new", "replace the script");
  const facts = new ProjectFacts({ root: path.join(directory, "facts") });
  const sessions = [{ id: "noyau-a", projectId: "p1", assistant: "antigravity", activityAt: "2020-01-01T00:00:00Z", workedAt: new Date().toISOString() }];
  const messages = [];
  let sent = {};
  const check = new OutdatedCheck({
    facts, folderOf: () => root, workedAt: (session) => session.workedAt, list: async () => sessions,
    send: async (session, text) => { messages.push([session.id, text]); }, sent: { get: () => sent, set: async (value) => { sent = value; } },
  });
  return { check, facts, landed, messages, root, sessions };
}

test("a deleted file and a merged change are marked; what is open, elsewhere or said to be gone is not", async (t) => {
  const { check, facts, landed, messages } = await fixture(t);
  const texts = {
    deleted: "Copy the database with scripts/old.sh.", replayed: `Change ${landed.slice(0, 8)} is not merged yet.`,
    both: "feat/landed and feat/open are not merged yet.", elsewhere: "The site is built by tools/site/build.sh.",
    moved: "From src/, start with lib/init.sh.", told: "scripts/old.sh was removed.", present: "Use scripts/new.sh.", history: `Fixed by ${landed.slice(0, 8)}.`,
  };
  for (const [key, text] of Object.entries(texts)) await facts.set("p1", { key, text }, agent);
  await check.run();
  const marked = (await facts.list("p1", "owner")).filter((fact) => fact.status === "outdated");
  assert.deepEqual(marked.map((fact) => fact.key), ["deleted", "replayed"]);
  assert.match(factLine(marked[0]), /\[out of date: scripts\/old\.sh no longer exists\]$/);
  await check.run();
  assert.equal(messages.length, 1, "one message for the instruction file, not one per check");
  assert.match(messages[0][1], /AGENTS\.md:1: scripts\/old\.sh no longer exists/);
  assert.doesNotMatch(messages[0][1], /AGENTS\.md:2/);
});

test("a project nobody worked on or a folder without Git marks nothing", async (t) => {
  const { check, facts, messages, root, sessions } = await fixture(t);
  await facts.set("p1", { key: "deleted", text: "Copy the database with scripts/old.sh." }, agent);
  // A terminal opened today is not work.
  Object.assign(sessions[0], { activityAt: new Date().toISOString(), workedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() });
  await check.run();
  assert.equal((await facts.list("p1", "owner"))[0].status, "current");
  sessions[0].workedAt = new Date().toISOString();
  await fs.rename(path.join(root, ".git"), path.join(root, "git-away"));
  await check.run();
  assert.equal((await facts.list("p1", "owner"))[0].status, "current");
  assert.equal(messages.length, 0);
});
