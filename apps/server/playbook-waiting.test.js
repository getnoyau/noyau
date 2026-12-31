// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PlaybookService } from "./playbooks.js";
import { VaultService } from "./vault.js";

const catalogDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../playbooks");
const PASSWORD = "mot de passe maître solide";

async function setup(clock = { now: 1_000 }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-waiting-"));
  const vault = new VaultService({ dataDir: dir });
  const service = new PlaybookService({
    file: path.join(dir, "playbooks.json"), catalogDir, now: () => clock.now,
    deps: {
      project: (id) => ({ id, name: "Atlas", rootPath: dir, profileId: "me" }), vaultNames: (id) => vault.names(`project-${id}`),
      agents: async () => [], automations: async () => [], sendAgent: async () => {}, chromeConnected: () => false,
    },
  });
  await service.load();
  const writes = [];
  vault.onWrite = (scope) => { writes.push(scope); };
  return { dir, vault, service, writes, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

const instagram = (view) => ({ step: view.steps.find((step) => step.id === "instagram-key"), access: view.access.find((item) => item.id === "instagram") });

test("a key deposited while the vault is locked waits, and the step ticks at unlock", async () => {
  const env = await setup();
  try {
    const { token } = await env.vault.setup("project-p1", PASSWORD);
    env.vault.lock("project-p1", token);
    const { run } = await env.service.apply("me", "p1", "connect-social", { settings: { networks: ["instagram"] } });
    assert.equal(Boolean(instagram(run).access.pending), false);

    env.writes.length = 0;
    await env.vault.deposit("project-p1", { service: "Instagram access token", values: { INSTAGRAM_INSIGHTS_TOKEN: "EABfake0001" } });
    assert.deepEqual(env.writes, ["project-p1"], "the deposit is told");
    await env.service.vaultChanged("p1");
    let view = env.service.view(env.service.owned("p1", run.id));
    assert.deepEqual([instagram(view).access.present, instagram(view).access.pending, instagram(view).step.state], [true, true, "todo"]);
    assert.ok(view.founder.left > 0, "unlocking is still the founder's to do");

    env.writes.length = 0;
    await env.vault.unlock("project-p1", PASSWORD);
    assert.ok(env.writes.includes("project-p1"), "the unlock is told");
    await env.service.vaultChanged("p1");
    view = env.service.view(env.service.owned("p1", run.id));
    assert.deepEqual([instagram(view).access.pending, instagram(view).step.state], [false, "done"]);
  } finally { await env.cleanup(); }
});

test("accounts the project has and the answers leave out are proposed, never added", async () => {
  const env = await setup();
  try {
    await env.vault.setup("project-p1", PASSWORD);
    await env.vault.deposit("project-p1", { service: "X_ATLAS", values: { password: "not-a-real-one" } });
    await env.vault.deposit("project-p1", { service: "Instagram", values: { password: "not-a-real-one" } });
    const { run } = await env.service.apply("me", "p1", "connect-social", { settings: { networks: ["instagram"] } });
    assert.deepEqual(run.ready.map((entry) => [entry.setting, entry.id]), [["networks", "x"]]);
    assert.match(run.ready[0].note.en, /credits/);
    assert.deepEqual(run.settings.networks, ["instagram"]);
    assert.ok(!run.steps.some((step) => step.id === "x-key"));
  } finally { await env.cleanup(); }
});

test("an account made by its playbook counts, once its sign-up is done", async () => {
  const env = await setup();
  try {
    const entries = [];
    const made = (status, signup) => { env.service.runsOf = () => [{ playbookId: "facebook-page", status, steps: { signup: { state: signup } } }]; return env.service.readyNetworks({ projectId: "p1" }, env.service.book("connect-social"), entries); };
    assert.deepEqual([made("active", "todo"), made("active", "done"), made("done", "skipped")], [[], ["facebook"], ["facebook"]]);
  } finally { await env.cleanup(); }
});

test("no step shows a person the agent's commands, and the agent's brief keeps them", async () => {
  const command = /noyau-[a-z]+|fill-secret|\.mjs\b|(?<![\w-])--[a-z][a-z-]+|run's id|node scripts/;
  const books = await Promise.all((await fs.readdir(catalogDir)).filter((name) => name.endsWith(".json")).map(async (name) => JSON.parse(await fs.readFile(path.join(catalogDir, name), "utf8"))));
  for (const book of books) for (const step of book.steps) {
    for (const [language, text] of Object.entries(step.detail || {})) assert.ok(!command.test(text), `${book.id}/${step.id} (${language}): move the command to "brief"`);
    if (step.brief) assert.deepEqual(Object.keys(step.brief).sort(), Object.keys(step.detail).sort(), `${book.id}/${step.id}`);
  }
  const env = await setup();
  try {
    const { run } = await env.service.apply("me", "p1", "connect-social", { settings: { networks: ["instagram"] } });
    assert.match(run.steps.find((step) => step.id === "social-link").detail.en, /^The agent gives the key to Social\./);
    const book = env.service.book("connect-social");
    const text = book.agents.map((role) => env.service.brief(env.service.owned("p1", run.id), book, role)).join("\n");
    assert.match(text, /Run noyau-playbook connections with this run's id|Lance noyau-playbook connections/);
  } finally { await env.cleanup(); }
});

test("opening a run reads what appeared since, at most once a minute", async () => {
  const clock = { now: 1_000 };
  const env = await setup(clock);
  try {
    await env.vault.setup("project-p1", PASSWORD);
    const { run } = await env.service.apply("me", "p1", "connect-social", { settings: { networks: ["instagram"] } });
    await env.vault.deposit("project-p1", { service: "X_ATLAS", values: { password: "not-a-real-one" } });
    assert.deepEqual((await env.service.show("p1", run.id)).ready, []);
    clock.now += 61_000;
    assert.deepEqual((await env.service.show("p1", run.id)).ready.map((entry) => entry.id), ["x"]);
  } finally { await env.cleanup(); }
});
