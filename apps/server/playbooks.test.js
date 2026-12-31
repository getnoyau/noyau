// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { screenGrants, screenPermission } from "./screen-control/permission.js";
import { PlaybookService, applies, blockingCounts, catalogOrder, depths, detectStep, plan, validatePlaybook } from "./playbooks.js";
import { defaultSettings } from "../../packages/shared/playbook-plan.js";
import { SOCIAL_CONNECT_BOOKS, withSocialConnect } from "../../packages/shared/social-connect.js";

const t = (fr) => ({ fr, en: fr });
const BOOK = {
  id: "demo", version: 1, title: t("Démo"), summary: t("Résumé"), goal: t("But"), done: t("Fini"),
  access: [
    { id: "cf", service: "Cloudflare", verify: "cloudflare", fields: [{ name: "CLOUDFLARE_API_TOKEN" }], revokeUrl: "https://dash.cloudflare.com/profile/api-tokens" },
    { id: "gh", service: "GitHub", verify: "github", fields: [{ name: "GITHUB_TOKEN" }, { name: "CLOUDFLARE_API_TOKEN", optional: true, shared: true }] },
  ],
  agents: [{ role: "builder", title: t("Bâtisseur"), match: ["build", "release"], prompt: t("Construis.") }],
  automations: [{ key: "weekly", name: t("Rapport"), prompt: t("Fais le rapport."), trigger: { type: "cron", cron: "0 9 * * 1" } }],
  settings: [{ id: "mode", type: "choice", default: "semi", options: [{ id: "semi" }, { id: "auto" }] }, { id: "quota", type: "number", default: 3, min: 1, max: 10 }],
  steps: [
    { id: "cf-token", kind: "access", access: "cf", title: t("Jeton Cloudflare") },
    { id: "gh-token", kind: "access", access: "gh", title: t("Jeton GitHub") },
    { id: "repo", kind: "auto", title: t("Dépôt"), detect: { files: ["package.json"] } },
    { id: "account", kind: "founder", title: t("Compte"), url: "https://example.com" },
    { id: "build", kind: "auto", needs: ["cf-token", "repo"], title: t("Build"), lane: "a" },
    { id: "listing", kind: "auto", gate: "approve", needs: ["repo"], title: t("Fiche"), lane: "b" },
    { id: "ship", kind: "founder", needs: ["build", "listing", "account"], title: t("Publier") },
  ],
};

async function setup({ vault = { entries: [] }, agents = [], files = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-playbooks-"));
  const catalogDir = path.join(dir, "catalog");
  const root = path.join(dir, "repo");
  await fs.mkdir(catalogDir); await fs.mkdir(root);
  await fs.writeFile(path.join(catalogDir, "demo.json"), JSON.stringify(BOOK));
  for (const [name, body] of Object.entries(files)) await fs.writeFile(path.join(root, name), body);
  const calls = [];
  const automations = new Map();
  let counter = 0;
  const state = { vault, agents };
  const deps = {
    project: (id) => (id === "p1" ? { id: "p1", name: "Projet", rootPath: root, profileId: "me" } : null),
    vaultNames: async () => state.vault,
    agents: async () => state.agents,
    automations: async () => [...automations.values()],
    createAutomation: async (profileId, input) => { const id = `auto-${++counter}`; automations.set(id, { id, ...input }); calls.push({ op: "auto", input }); return { task: { id, name: input.name } }; },
    setAutomationEnabled: async (profileId, id, enabled) => { calls.push({ op: "enable", id, enabled }); },
    removeAutomation: async (profileId, id) => { automations.delete(id); calls.push({ op: "remove", id }); },
    startAgent: async (profileId, input) => { const id = `agent-${++counter}`; calls.push({ op: "start", input }); return { thread: { id } }; },
    sendAgent: async (profileId, id, message) => { calls.push({ op: "send", id, message }); },
    stopAgent: async (profileId, id) => { calls.push({ op: "stop", id }); },
    chromeConnected: () => Boolean(state.chrome),
    chromeSilent: () => state.chromeSilent || null,
  };
  const make = async () => { const service = new PlaybookService({ file: path.join(dir, "playbooks.json"), catalogDir, deps, now: () => 1_000 }); await service.load(); return service; };
  return { dir, root, calls, automations, state, make, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test("validatePlaybook rejects unknown needs, cycles and ids that differ from the file", () => {
  assert.throws(() => validatePlaybook({ ...BOOK, id: "other" }, "demo"), /file name/);
  assert.throws(() => validatePlaybook({ ...BOOK, steps: [{ id: "a", kind: "auto", title: t("A"), needs: ["zz"] }] }), /unknown need/);
  assert.throws(() => validatePlaybook({ ...BOOK, access: [], steps: [{ id: "a", kind: "auto", title: t("A"), needs: ["b"] }, { id: "b", kind: "auto", title: t("B"), needs: ["a"] }] }), /cycle/);
  assert.throws(() => validatePlaybook({ ...BOOK, category: "nope" }), /category/);
  assert.throws(() => validatePlaybook({ ...BOOK, cover: "../x.webp" }), /cover/);
  assert.throws(() => validatePlaybook({ ...BOOK, level: "draft" }), /level/);
  assert.equal(validatePlaybook(structuredClone(BOOK)).id, "demo");
});

test("catalog cards carry store fields with defaults", async () => {
  const env = await setup();
  try {
    const [card] = (await env.make()).catalog();
    assert.equal(card.price, undefined);
    assert.equal(card.author, "Noyau");
    assert.equal(card.license, "MIT");
    assert.equal(card.founderActions, 4);
    assert.equal(card.approvals, 1);
  } finally { await env.cleanup(); }
});

test("playbook skills are checked and exposed on the catalog card", async () => {
  const skill = { name: "code-review", why: t("Relit"), step: "build", source: "https://example.com/skills" };
  const bad = (patch) => ({ ...BOOK, skills: [{ ...skill, ...patch }] });
  assert.throws(() => validatePlaybook(bad({ name: "../etc" })), /bad or duplicate skill/);
  assert.throws(() => validatePlaybook(bad({ name: "a b" })), /bad or duplicate skill/);
  assert.throws(() => validatePlaybook({ ...BOOK, skills: [skill, skill] }), /bad or duplicate skill/);
  assert.throws(() => validatePlaybook(bad({ why: { fr: "Relit" } })), /why needs en/);
  assert.throws(() => validatePlaybook(bad({ step: "nowhere" })), /unknown step/);
  assert.throws(() => validatePlaybook(bad({ source: "http://example.com" })), /https link/);
  assert.throws(() => validatePlaybook(bad({ when: { mode: ["nope"] } })), /unknown option/);
  validatePlaybook(structuredClone({ ...BOOK, skills: [skill] }));
  const env = await setup();
  try {
    assert.deepEqual((await env.make()).catalog()[0].skills, []);
  } finally { await env.cleanup(); }
});

test("depths and blocking counts follow the needs graph", () => {
  const depth = depths(BOOK.steps);
  assert.equal(depth.get("cf-token"), 0);
  assert.equal(depth.get("build"), 1);
  assert.equal(depth.get("listing"), 1);
  assert.equal(depth.get("ship"), 2);
  const blocking = blockingCounts(BOOK.steps);
  assert.equal(blocking.get("repo"), 3);
  assert.equal(blocking.get("cf-token"), 2);
  assert.equal(blocking.get("ship"), 0);
});

test("detectStep needs every declared check", () => {
  const facts = { secrets: new Set(["A"]), files: new Set(["x"]), agents: [{ name: "Release bot" }], automations: new Set(), cloudflare: { zones: ["a.com"], workers: [], d1: [] } };
  assert.equal(detectStep({ secrets: ["A"], files: ["x"] }, facts), true);
  assert.equal(detectStep({ secrets: ["A", "B"] }, facts), false);
  assert.equal(detectStep({ agent: ["release"] }, facts), true);
  assert.equal(detectStep({ cloudflare: { zone: "a.com" } }, facts), true);
  assert.equal(detectStep({ cloudflare: { worker: "w" } }, facts), false);
  assert.equal(detectStep(null, facts), false);
});

test("apply inventories first and resumes instead of duplicating", async () => {
  const env = await setup({ vault: { entries: [{ service: "Cloudflare", secrets: ["CLOUDFLARE_API_TOKEN"], missing: [], files: [] }] }, files: { "package.json": "{}" } });
  try {
    const service = await env.make();
    const { run, resumed } = await service.apply("me", "p1", "demo", { settings: { mode: "auto", quota: 99 } });
    assert.equal(resumed, false);
    const step = (id) => run.steps.find((item) => item.id === id);
    assert.equal(step("cf-token").state, "done");
    assert.equal(step("cf-token").by, "inventory");
    assert.equal(step("repo").state, "done");
    assert.equal(step("gh-token").state, "todo");
    assert.deepEqual(run.settings, { mode: "auto", quota: 10 });
    const again = await service.apply("me", "p1", "demo");
    assert.equal(again.resumed, true);
    assert.equal(again.run.id, run.id);
    assert.equal(service.runs("p1").length, 1);
    // Same answer when two applies race.
    const [a, b] = await Promise.all([service.apply("me", "p1", "demo"), service.apply("me", "p1", "demo")]);
    assert.equal(a.run.id, b.run.id);
    // State survives a restart.
    const reloaded = await env.make();
    assert.equal(reloaded.runs("p1")[0].steps.find((item) => item.id === "repo").state, "done");
  } finally { await env.cleanup(); }
});

test("inventory never escapes the project root", async () => {
  const env = await setup();
  try {
    const service = await env.make();
    service.books.get("demo").steps.find((step) => step.id === "repo").detect = { files: ["../catalog/demo.json"] };
    const { run } = await service.apply("me", "p1", "demo");
    assert.equal(run.steps.find((item) => item.id === "repo").state, "todo");
  } finally { await env.cleanup(); }
});

test("agents cannot close founder steps, skip, or bypass an approval gate", async () => {
  const env = await setup({ files: { "package.json": "{}" } });
  try {
    const service = await env.make();
    const { run } = await service.apply("me", "p1", "demo");
    await assert.rejects(service.setStep("p1", run.id, "account", { state: "done", by: "agent" }), /belongs to the founder/);
    await assert.rejects(service.setStep("p1", run.id, "build", { state: "skipped", by: "agent" }), /Only the founder can skip a step/);
    const view = await service.setStep("p1", run.id, "listing", { state: "done", by: "agent", note: "draft ready" });
    assert.equal(view.steps.find((item) => item.id === "listing").state, "waiting");
    const todo = await service.founderTodo("p1");
    assert.ok(todo.some((item) => item.kind === "approve" && item.id === "listing"));
    const approved = await service.setStep("p1", run.id, "listing", { state: "done", by: "founder" });
    assert.equal(approved.steps.find((item) => item.id === "listing").state, "done");
    // A gate set to manual hands an auto step to the founder.
    await service.update("p1", run.id, { gates: { build: "manual" } });
    await assert.rejects(service.setStep("p1", run.id, "build", { state: "doing", by: "agent" }), /belongs to the founder/);
    await assert.rejects(service.update("p1", run.id, { gates: { account: "auto" } }), /cannot be configured/);
  } finally { await env.cleanup(); }
});

test("founder todo merges runs and sorts by how much each item blocks", async () => {
  const env = await setup({ files: { "package.json": "{}" } });
  try {
    const service = await env.make();
    const { run } = await service.apply("me", "p1", "demo");
    const todo = await service.founderTodo("p1");
    assert.deepEqual(todo.map((item) => `${item.kind}:${item.id}`), ["access:cf", "access:gh", "founder:account", "founder:ship"]);
    assert.equal(todo.find((item) => item.id === "ship").ready, false);
    await service.recordAccess("p1", run.id, "gh", { ok: false, error: "HTTP 401" });
    const after = await service.founderTodo("p1");
    assert.equal(after.find((item) => item.id === "gh").error, "HTTP 401");
  } finally { await env.cleanup(); }
});

test("launch refuses an incomplete access session, then reuses agents and creates automations once", async () => {
  const env = await setup({ agents: [{ id: "a-1", name: "Release", description: "build and release" }] });
  try {
    const service = await env.make();
    const { run } = await service.apply("me", "p1", "demo");
    await assert.rejects(service.launch("p1", run.id), /Access session incomplete/);
    env.state.vault = { entries: [{ service: "Cloudflare", secrets: ["CLOUDFLARE_API_TOKEN", "GITHUB_TOKEN"], missing: [], files: [] }] };
    await service.recordAccess("p1", run.id, "cf", { ok: true, label: "ok" });
    await service.recordAccess("p1", run.id, "gh", { ok: true, label: "ok" });
    const first = await service.launch("p1", run.id);
    assert.deepEqual(first.briefed.map((item) => [item.id, item.reused]), [["a-1", true]]);
    assert.equal(env.calls.filter((call) => call.op === "start").length, 0);
    assert.equal(env.calls.filter((call) => call.op === "auto").length, 1);
    const brief = env.calls.find((call) => call.op === "send").message;
    assert.match(brief, /noyau-playbook\.mjs step pbr-/);
    assert.doesNotMatch(brief, /\[cf-token\]/);
    await service.launch("p1", run.id);
    assert.equal(env.calls.filter((call) => call.op === "auto").length, 1, "automation not duplicated");
    // A deleted automation is recreated, the others are left alone.
    env.automations.clear();
    await service.launch("p1", run.id);
    assert.equal(env.calls.filter((call) => call.op === "auto").length, 2);
  } finally { await env.cleanup(); }
});

test("launch passes over agents that are stopped or out of reach, takes the next one that fits, else starts its own", async () => {
  const gone = { id: "a-old", name: "Release (old)" };
  const env = await setup({ agents: [gone, { id: "a-other", name: "Build of a colleague" }, { id: "a-live", name: "Build" }], vault: { entries: [{ service: "x", secrets: ["CLOUDFLARE_API_TOKEN", "GITHUB_TOKEN"], missing: [], files: [] }] } });
  try {
    const service = await env.make();
    const refused = { "a-old": 404, "a-other": 403 }, reached = [];
    service.deps.sendAgent = async (_profileId, id) => { if (refused[id]) throw Object.assign(new Error(`Agent not found for "${id}".`), { statusCode: refused[id] }); reached.push(id); };
    const { run } = await service.apply("me", "p1", "demo");
    assert.deepEqual((await service.launch("p1", run.id)).briefed.map((item) => [item.id, item.reused]), [["a-live", true]]);
    assert.deepEqual(reached, ["a-live"]);

    // The agent of the run stopped since: the run goes on with one of its own.
    refused["a-live"] = 404;
    const [again] = (await service.launch("p1", run.id)).briefed;
    assert.equal(again.reused, false);
    assert.equal(service.owned("p1", run.id).agentIds.builder, again.id);

    refused["a-old"] = 500;
    await assert.rejects(service.launch("p1", run.id), /not found/, "any other failure is told, not hidden");
  } finally { await env.cleanup(); }
});

test("launch creates a missing agent; pause and removal act only on what the run created", async () => {
  const env = await setup({ vault: { entries: [{ service: "x", secrets: ["CLOUDFLARE_API_TOKEN", "GITHUB_TOKEN"], missing: [], files: [] }] } });
  try {
    const service = await env.make();
    const { run } = await service.apply("me", "p1", "demo");
    await service.launch("p1", run.id);
    const started = env.calls.find((call) => call.op === "start");
    assert.equal(started.input.project, "p1");
    const paused = await service.update("p1", run.id, { status: "paused" });
    assert.equal(paused.status, "paused");
    assert.deepEqual(env.calls.filter((call) => call.op === "enable").map((call) => call.enabled), [false]);
    await assert.rejects(service.setStep("p1", run.id, "build", { state: "doing", by: "agent" }), /pause/);
    const resumed = await service.apply("me", "p1", "demo");
    assert.equal(resumed.run.status, "active");
    const removed = await service.remove("p1", run.id, { keep: false });
    assert.deepEqual(removed.removed.map((item) => item.kind).sort(), ["agent", "automation"]);
    assert.deepEqual(removed.revoke.map((item) => item.id), ["cf", "gh"]);
    // A field reused from another token (shared) is revoked with its owner only.
    assert.deepEqual(removed.revoke.find((item) => item.id === "gh").fields, ["GITHUB_TOKEN"]);
    assert.equal(service.runs("p1").length, 0);
    await assert.rejects(service.setStep("p1", run.id, "build", { state: "done" }), /Playbook not found in this project/);
  } finally { await env.cleanup(); }
});

test("the shipped catalog is valid", async () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks");
  const service = new PlaybookService({ file: path.join(os.tmpdir(), "unused-playbooks.json"), catalogDir: dir });
  const books = await service.loadCatalog();
  for (const book of books.values()) {
    for (const step of book.steps) {
      if (step.kind === "access") assert.ok(step.access, `${book.id}/${step.id} needs an access item`);
      for (const field of ["title", "detail"]) if (step[field]) assert.ok(step[field].en, `${book.id}/${step.id}.${field} needs en`);
    }
    // Every answer combination keeps needs inside the plan.
    const combos = (book.settings || []).reduce((all, setting) => all.flatMap((answers) => setting.options.map((option) => ({ ...answers, [setting.id]: option.id ?? option }))), [{}]);
    for (const answers of combos) {
      const shaped = plan(book, answers);
      const ids = new Set(shaped.steps.map((step) => step.id));
      for (const step of shaped.steps) for (const need of step.needs) assert.ok(ids.has(need), `${book.id}/${step.id} waits on dropped ${need} for ${JSON.stringify(answers)}`);
    }
  }
  // Skills the playbooks rely on, as the skill and playbook screens link them.
  const skills = (id) => books.get(id).skills.map((skill) => skill.builtin ? `${skill.name}*` : skill.name);
  for (const id of ["youtube-shorts", "tiktok", "instagram-reels"]) assert.deepEqual(skills(id), ["remotion-best-practices", "remotion-captions"]);
  assert.deepEqual(skills("security-audit"), ["security-review*", "code-review*"]);
  // Every playbook ships its WebP cover, and no cover is left without a playbook.
  const covers = new Set(await fs.readdir(path.join(dir, "covers")));
  for (const book of books.values()) {
    assert.match(book.cover || "", /\.webp$/, `${book.id} needs a WebP cover`);
    assert.ok(covers.has(book.cover), `playbooks/covers/${book.cover} is missing`);
  }
  assert.deepEqual([...covers].filter((name) => ![...books.values()].some((book) => book.cover === name)), [], "orphan covers");
  // English is the source of every text; a translated text (it has fr) carries the four app languages.
  const texts = [];
  const walk = (value, where) => {
    if (Array.isArray(value)) return value.forEach((item, index) => walk(item, `${where}[${index}]`));
    if (!value || typeof value !== "object") return;
    if (typeof value.en === "string" && Object.keys(value).every((key) => ["fr", "en", "es", "de"].includes(key))) {
      assert.ok(value.en.trim(), `${where} needs en`);
      if (typeof value.fr === "string") texts.push([where, value]);
      return;
    }
    for (const [key, item] of Object.entries(value)) walk(item, `${where}.${key}`);
  };
  for (const book of books.values()) walk(book, book.id);
  for (const [where, text] of texts) for (const lang of ["fr", "en", "es", "de"]) assert.ok(text[lang]?.trim(), `${where} needs ${lang}`);
  assert.deepEqual([...books.keys()].sort(), ["app-store", "connect-social", "customer-support", "facebook-page", "google-play", "instagram-account", "instagram-reels", "landing-site", "linkedin-page", "newsletter", "online-shop", "open-source", "performance-audit", "reddit-account", "security-audit", "seo", "threads-account", "tiktok", "tiktok-account", "useful-comments", "x-account", "youtube-channel", "youtube-shorts"]);
  assert.deepEqual(catalogOrder([{ id: "a", level: "skeleton" }, { id: "b", level: "full" }]).map((book) => book.id), ["b", "a"], "complete playbooks first");
  // Every shipped playbook is complete: each step says what happens, the agents and their routines come with it.
  for (const book of books.values()) {
    assert.equal(book.level, "full", `${book.id} is complete`);
    assert.ok(book.agents?.length, `${book.id} needs an agent`);
    for (const step of book.steps) assert.ok(step.kind === "access" || step.detail, `${book.id}/${step.id} needs a detail`);
    for (const auto of book.automations || []) assert.match(auto.trigger?.cron || "", /^\S+( \S+){4}$/, `${book.id}/${auto.key} needs a cron`);
    // Every answer combination still yields a chained plan.
    const choices = (book.settings || []).filter((setting) => setting.type === "choice");
    const combos = choices.reduce((all, setting) => all.flatMap((combo) => setting.options.map((option) => ({ ...combo, [setting.id]: option.id }))), [{}]);
    for (const combo of combos) {
      const shaped = plan(book, combo);
      assert.ok(shaped.steps.length, `${book.id} ${JSON.stringify(combo)} keeps steps`);
      for (const step of shaped.steps) if (step.access) assert.ok(shaped.access.some((item) => item.id === step.access));
    }
  }
  // Nothing ships to customers or goes public without the founder.
  assert.equal(books.get("online-shop").steps.find((step) => step.id === "open").kind, "founder");
  assert.equal(books.get("open-source").steps.find((step) => step.id === "go-public").kind, "founder");
  assert.ok(plan(books.get("newsletter"), { dns: "elsewhere" }).steps.some((step) => step.id === "dns-manual"));
  assert.ok(!plan(books.get("newsletter"), { dns: "elsewhere" }).access.some((item) => item.id === "cloudflare"));
  // Short videos: one playbook per platform, every publish through its token, every video through the review queue.
  for (const id of ["youtube-shorts", "tiktok", "instagram-reels"]) {
    const videos = books.get(id);
    assert.ok(videos.steps.filter((step) => step.id.startsWith("publish")).every((step) => step.access));
    assert.equal(videos.steps.find((step) => step.id === "first-batch").gate, "approve");
    assert.equal(plan(videos, { method: "zernio" }).access.map((item) => item.id).join(), "zernio");
    assert.ok(!plan(videos, { presence: "none" }).steps.some((step) => step.id === "record"), "nothing to film without the founder");
    assert.ok(plan(videos, { style: "blender" }).steps.some((step) => step.id === "hardware-check"), "3D starts with a hardware check");
  }
  // Before TikTok's audit, the official API only posts privately: the recommended route is the third-party service.
  assert.equal(books.get("tiktok").settings.find((item) => item.id === "method").recommend, "zernio");
  assert.equal(books.get("youtube-shorts").settings.find((item) => item.id === "method").recommend, "official");
  // Audits change nothing without the founder.
  for (const id of ["security-audit", "performance-audit"]) {
    const audit = books.get(id);
    assert.equal(audit.steps.find((step) => step.id === "report").gate, "approve");
    assert.ok(!plan(audit, { fixes: "report" }).steps.some((step) => step.id === "fix"));
  }
  const stores = books.get("app-store");
  // The App Store Connect API cannot create or assign an App Group: it stays a manual step before the iOS build.
  assert.equal(stores.steps.find((step) => step.id === "ios-app-group").kind, "manual");
  // What stays the founder's in the stores: only what no API does (record, groups, agreements, privacy answers); the submit waits for one approval.
  const gplay = books.get("google-play");
  for (const [book, ids] of [[stores, ["ios-app-group", "ios-record", "apple-agreements", "privacy-forms"]], [gplay, ["android-record", "google-payments", "privacy-forms"]]]) assert.deepEqual(book.steps.filter((step) => step.kind === "manual" || step.kind === "founder").map((step) => step.id), ids);
  for (const [book, id] of [[stores, "submit-ios"], [gplay, "data-safety"], [gplay, "submit-android"]]) {
    const step = book.steps.find((item) => item.id === id);
    assert.deepEqual([step.kind, step.gate], ["auto", "approve"], `${book.id}/${id}`);
  }
  // Every brand account ends connected in Social: a Zernio key (optional at launch), the human authorization, then the agent links and checks it.
  for (const [id, network] of Object.entries(SOCIAL_CONNECT_BOOKS)) {
    const book = books.get(id);
    // One definition: a copy that drifted from packages/shared/social-connect.js fails here (run scripts/sync-social-connect.mjs).
    assert.deepEqual(book, withSocialConnect(book, network), `${id}: the Connect to Social stage drifted from the shared definition`);
    assert.equal(book.stages.at(-1).id, "connect", id);
    assert.deepEqual(book.steps.filter((step) => step.stage === "connect").map((step) => [step.id, step.kind]), [["zernio-key", "access"], ["social-route", "auto"], ["zernio-account", "founder"], ["social-link", "auto"], ["social-verify", "auto"]], id);
    assert.equal(book.access.find((item) => item.id === "zernio").optional, true, id);
    assert.equal(plan(book, { connectSocial: "no" }).steps.some((step) => step.stage === "connect"), false, `${id}: opt-out drops the stage`);
    assert.deepEqual(plan(book, defaultSettings(book)).steps.filter((step) => step.kind === "founder").map((step) => step.id).sort(), ["zernio-account"], `${id}: one human step in Social`);
  }
  // The token of the founder's own profile: only on request, and only once the page that LinkedIn asks for exists.
  const linkedin = books.get("linkedin-page");
  assert.ok(!plan(linkedin, defaultSettings(linkedin)).access.some((item) => item.id === "linkedin"));
  assert.deepEqual(plan(linkedin, { ...defaultSettings(linkedin), profileToken: "yes" }).steps.find((step) => step.access === "linkedin").needs, ["profile"]);
  for (const profileToken of ["yes", "no"]) assert.deepEqual(plan(linkedin, { ...defaultSettings(linkedin), profileToken }).steps.find((step) => step.id === "social-route").needs, ["report"], "Social waits for the page, never for this token");
  assert.ok(stores.steps.find((step) => step.id === "ios-build").needs.includes("ios-app-group"));
  // Apple purchase checks need the In-App Purchase key, distinct from the API key.
  const iap = stores.access.find((item) => item.id === "iap");
  assert.equal(iap.verify, "appstore-iap");
  assert.ok(stores.steps.find((step) => step.id === "purchase-backend").needs.includes("iap-key"));
  assert.ok(!stores.access.find((item) => item.id === "asc").fields.some((field) => field.shared), "the API key owns the Issuer ID");
  const play = books.get("google-play");
  assert.ok(!play.steps.some((step) => step.id.startsWith("ios")) && !stores.steps.some((step) => step.id.startsWith("android")), "one store per playbook");
});

const QUIZ = {
  id: "quiz", title: t("Quiz"),
  stages: [{ id: "access", title: t("Accès") }, { id: "build", title: t("Préparation") }, { id: "ship", title: t("Publication") }],
  settings: [{ id: "pay", type: "choice", recommend: "stripe", why: t("Le plus simple."), options: [{ id: "stripe", service: "stripe" }, { id: "paddle", service: "paddle" }] }],
  prerequisites: [{ id: "repo", title: t("Dépôt"), detect: { files: ["package.json"] } }, { id: "domain", title: t("Domaine") }],
  access: [
    { id: "stripe", service: "Stripe", verify: "present", when: { pay: ["stripe"] }, fields: [{ name: "STRIPE_KEY" }] },
    { id: "paddle", service: "Paddle", verify: "present", when: { pay: ["paddle"] }, fields: [{ name: "PADDLE_KEY" }] },
  ],
  steps: [
    { id: "stripe-key", kind: "access", access: "stripe", stage: "access", title: t("Clé Stripe") },
    { id: "paddle-key", kind: "access", access: "paddle", stage: "access", title: t("Clé Paddle") },
    { id: "stripe-products", kind: "auto", check: "text", stage: "build", needs: ["stripe-key"], when: { pay: ["stripe"] }, title: t("Produits Stripe") },
    { id: "paddle-vendor", kind: "founder", stage: "build", needs: ["paddle-key"], when: { pay: ["paddle"] }, title: t("Vendeur Paddle") },
    { id: "ship", kind: "founder", stage: "ship", needs: ["stripe-products", "paddle-vendor"], title: t("Publier"), tips: t("Vérifie la fiche.") },
  ],
};

test("quiz answers drop steps and tokens, and the plan still chains", () => {
  validatePlaybook(QUIZ);
  assert.equal(applies({ pay: ["stripe"] }, {}), true);
  const stripe = plan(QUIZ, { pay: "stripe" });
  assert.deepEqual(stripe.steps.map((step) => step.id), ["stripe-key", "stripe-products", "ship"]);
  assert.deepEqual(stripe.steps.at(-1).needs, ["stripe-products"]);
  assert.deepEqual(stripe.access.map((item) => item.id), ["stripe"]);
  // A step that needs a token the answers dropped must not wait on it.
  const both = { ...QUIZ, steps: [...QUIZ.steps, { id: "verify", kind: "auto", stage: "build", needs: ["stripe-key", "paddle-key"], title: t("Vérifier") }] };
  assert.deepEqual(plan(both, { pay: "stripe" }).steps.find((step) => step.id === "verify").needs, ["stripe-key"]);
  assert.throws(() => validatePlaybook({ ...QUIZ, steps: [{ ...QUIZ.steps[0], when: { pay: ["lemon"] } }] }), /unknown option/);
  assert.throws(() => validatePlaybook({ ...QUIZ, steps: [{ ...QUIZ.steps[0], stage: "nowhere" }] }), /unknown stage/);
});

test("stages, founder counter, prerequisites and a replayed quiz that keeps progress", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-playbooks-quiz-"));
  try {
    await fs.mkdir(path.join(dir, "catalog")); await fs.mkdir(path.join(dir, "repo"));
    await fs.writeFile(path.join(dir, "catalog", "quiz.json"), JSON.stringify(QUIZ));
    await fs.writeFile(path.join(dir, "repo", "package.json"), "{}");
    const names = { entries: [] };
    const service = new PlaybookService({ file: path.join(dir, "p.json"), catalogDir: path.join(dir, "catalog"), deps: { project: () => ({ rootPath: path.join(dir, "repo") }), vaultNames: async () => names } });
    await service.load();
    assert.equal(service.catalog()[0].founderActions, 2, "counted with the recommended answer");
    const { run } = await service.apply("me", "p1", "quiz", { settings: { pay: "stripe" } });
    assert.ok(run.quizAt);
    assert.deepEqual(run.prerequisites.map((item) => item.met), [true, false]);
    assert.deepEqual({ ...run.founder, minutes: undefined }, { left: 2, total: 2, minutes: undefined });
    assert.ok(run.founder.minutes > 0, "the founder time is estimated");
    assert.deepEqual(run.stages.map((stage) => stage.id), ["access", "build", "ship"]);
    assert.equal(run.currentStage, "access");
    assert.equal(run.stages[0].next.who, "founder");
    names.entries = [{ secrets: ["STRIPE_KEY"], missing: [] }];
    await service.inventory(service.owned("p1", run.id));
    let view = await service.setStep("p1", run.id, "stripe-products", { state: "done", by: "agent", note: "created in Stripe" });
    assert.deepEqual({ ...view.founder, minutes: undefined }, { left: 1, total: 2, minutes: undefined });
    assert.ok(view.founder.minutes < run.founder.minutes, "the estimate shrinks with the work");
    assert.equal(view.currentStage, "ship");
    assert.equal(view.progress.percent, 67);
    view = await service.update("p1", run.id, { settings: { pay: "paddle" }, prerequisites: { domain: true } });
    assert.deepEqual(view.steps.map((step) => step.id), ["paddle-key", "paddle-vendor", "ship"]);
    assert.equal(view.hidden, 2);
    assert.equal(view.prerequisites[1].met, true);
    view = await service.update("p1", run.id, { settings: { pay: "stripe" } });
    assert.equal(view.steps.find((step) => step.id === "stripe-products").state, "done", "progress survives a replayed quiz");
    await assert.rejects(service.setStep("p1", run.id, "paddle-vendor", { state: "done" }), /removed by your answers/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a brand account playbook needs its form, keeps no password and remembers the answers per project", async () => {
  const env = await setup();
  try {
    const book = JSON.parse(await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks", "instagram-account.json"), "utf8"));
    await fs.writeFile(path.join(env.dir, "catalog", "instagram-account.json"), JSON.stringify(book));
    await fs.writeFile(path.join(env.dir, "catalog", "x-account.json"), await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks", "x-account.json"), "utf8"));
    await fs.writeFile(path.join(env.root, "README.md"), "# Projet\n\nA tidy project that ships rockets to everyone.\n");
    const service = await env.make();
    assert.equal(service.catalog().find((card) => card.id === "instagram-account").form.network, "instagram");
    await assert.rejects(service.apply("me", "p1", "instagram-account"), /Fill in the form/);
    await assert.rejects(service.apply("me", "p1", "instagram-account", { inputs: { brand: "Projet" } }), (error) => error.statusCode === 400 && Boolean(error.fields.email));
    const proposal = await service.prefill("p1", "instagram-account", { language: "fr" });
    assert.deepEqual({ brand: proposal.values.brand, bio: proposal.values.bio, language: proposal.values.language, email: proposal.values.email }, { brand: "Projet", bio: "A tidy project that ships rockets to everyone.", language: "fr", email: "" });
    assert.equal(proposal.vaultName, "INSTAGRAM_PROJET");
    assert.equal(proposal.from, null);
    const { run } = await service.apply("me", "p1", "instagram-account", { inputs: { ...proposal.values, email: "hi@projet.test", password: "typed-by-the-founder" }, passwordGiven: true });
    assert.equal(run.inputs.password, undefined);
    assert.deepEqual(run.credential, { name: "INSTAGRAM_PROJET", source: "founder" });
    assert.ok(!JSON.stringify(service.store.all()).includes("typed-by-the-founder"), "the password never reaches playbooks.json");
    // The next network starts from these answers.
    const next = await service.prefill("p1", "x-account");
    assert.equal(next.values.email, "hi@projet.test");
    assert.equal(next.from.playbookId, "instagram-account");
    assert.equal(next.vaultName, "X_PROJET");
    // The login step closes itself once the browser's "Save to vault" entry holds a password.
    env.state.vault = { entries: [{ id: "v1", service: "INSTAGRAM_PROJET", secrets: ["password", "email"], missing: [], files: [] }] };
    const after = await service.inventory(service.owned("p1", run.id));
    assert.equal(after.steps.credentials.state, "done");
    const brief = service.brief(after, service.book("instagram-account"), service.book("instagram-account").agents[0]);
    assert.match(brief, /INSTAGRAM_PROJET/);
    assert.match(brief, /never solve a captcha/i);
    assert.match(brief, /tick the sign-up terms yourself, without asking/);
    assert.match(brief, /refuse the optional cookies when one click does it/);
    assert.doesNotMatch(brief, /accepting the terms are the founder's|never accept terms/, "the agent accepts the terms itself");
  } finally { await env.cleanup(); }
});

test("a brand account playbook works in the founder's Chrome: checked live, launch waits for it, Chromium only when chosen", async () => {
  const env = await setup();
  try {
    await fs.writeFile(path.join(env.dir, "catalog", "x-account.json"), await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks", "x-account.json"), "utf8"));
    const service = await env.make();
    const proposal = await service.prefill("p1", "x-account");
    const { run } = await service.apply("me", "p1", "x-account", { inputs: { ...proposal.values, email: "hi@projet.test" } });
    const chromeOf = (view) => view.prerequisites.find((item) => item.id === "chrome");
    assert.equal(run.browser, "auto", "Noyau picks the browser until the person does");
    assert.deepEqual([chromeOf(run).met, chromeOf(run).settings], [false, "chrome"]);
    await assert.rejects(service.launch("p1", run.id), (error) => error.statusCode === 409 && /connect your Chrome/.test(error.message));
    assert.equal(env.calls.filter((call) => call.op === "start").length, 0, "no agent before Chrome is connected");

    env.state.chromeSilent = { name: "Chrome on Linux", seenAt: 5, notice: '"Chrome on Linux" was last seen on 2026-12-26 09:30 UTC and is not answering.' };
    assert.deepEqual(service.view(service.owned("p1", run.id)).chromeSilent, { name: "Chrome on Linux", seenAt: 5 });
    await assert.rejects(service.launch("p1", run.id), (error) => error.code === "no-browser" && error.message === env.state.chromeSilent.notice);

    env.state.chrome = true;
    assert.equal(service.view(service.owned("p1", run.id)).chromeSilent, undefined);
    assert.equal(chromeOf(service.view(service.owned("p1", run.id))).met, true, "a pairing shows at once, no inventory needed");
    const brief = service.brief(service.owned("p1", run.id), service.book("x-account"), service.book("x-account").agents[0]);
    assert.match(brief, /noyau-browser open <url> --chrome/);
    assert.match(brief, /never switch browsers on your own/);
    assert.match(brief, /fill-secret/);
    assert.match(brief, /noyau-screen status\. If it says enabled, use noyau-screen for that dialog only/, "the real screen only for what Chrome cannot show");

    env.state.chrome = false;
    const chosen = await service.update("p1", run.id, { browser: "chromium" });
    assert.deepEqual([chosen.browser, chromeOf(chosen).met], ["chromium", true], "the isolated browser is the founder's explicit choice");
    assert.match(service.brief(service.owned("p1", run.id), service.book("x-account"), service.book("x-account").agents[0]), /chose the isolated mission browser/);
    const launched = await service.launch("p1", run.id);
    assert.equal(launched.briefed.length, 1);
    assert.equal((await service.update("p1", run.id, { browser: "firefox" })).browser, "chromium", "unknown browsers are ignored");
  } finally { await env.cleanup(); }
});

test("an agent's question is a founder action: counted, listed, answered into the agent's conversation, undone until the agent acts", async () => {
  const env = await setup();
  try {
    const notified = [];
    const service = await env.make();
    service.deps.notifyQuestion = (run, question) => notified.push(question.question);
    const { run } = await service.apply("me", "p1", "demo");
    const before = run.founder.left;
    service.store.get(run.id).founderLanguage = "fr";
    service.store.get(run.id).agentIds = { builder: "agent-x" };
    await assert.rejects(service.ask("p1", run.id, { question: " " }), /Write the question/);
    await assert.rejects(service.ask("p1", run.id, { question: "Q?", options: ["Only"] }), /two options/);
    await assert.rejects(service.ask("p1", run.id, { question: "Q?", stepId: "nope" }), /Step not found/);
    const { question, run: asked } = await service.ask("p1", run.id, { question: "Accepter la politique ?", stepId: "build", agentId: "agent-x" });
    assert.deepEqual(question.options, ["Oui", "Non"], "yes / no in the founder's language");
    assert.equal(asked.founder.left, before + 1);
    assert.deepEqual(notified, ["Accepter la politique ?"]);
    assert.equal((await service.ask("p1", run.id, { question: "Accepter la politique ?", stepId: "build", agentId: "agent-x" })).question.id, question.id, "the same open question is not asked twice");
    assert.equal(notified.length, 1);
    const todo = await service.founderTodo("p1");
    assert.equal(todo[0].kind, "question");
    assert.equal(todo[0].id, question.id);
    assert.equal(service.attention("me").left, before + 1);

    await assert.rejects(service.answer("p1", run.id, question.id, { option: "Peut-être" }), /Unknown option/);
    await assert.rejects(service.answer("p1", run.id, question.id, {}), /Pick an option/);
    const waited = service.questionStatus("p1", run.id, question.id, { waitMs: 5000 });
    const answered = await service.answer("p1", run.id, question.id, { option: "Oui" });
    assert.equal((await waited).answer.option, "Oui");
    assert.equal(answered.founder.left, before);
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(env.calls.filter((call) => call.op === "send").at(-1).message, /\[Noyau\] The founder answered 'Oui' to: Accepter la politique \?/);
    await assert.rejects(service.answer("p1", run.id, question.id, { option: "Non" }), /already has an answer/);

    const undone = await service.undoAnswer("p1", run.id, question.id);
    assert.equal(undone.questions[0].answer, null);
    assert.equal(undone.founder.left, before + 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(env.calls.filter((call) => call.op === "send").at(-1).message, /took back their answer 'Oui'/);
    await service.answer("p1", run.id, question.id, { text: "Oui, en compte pro" });
    await service.setStep("p1", run.id, "build", { state: "doing", by: "agent" });
    await assert.rejects(service.undoAnswer("p1", run.id, question.id), /already acted/);

    const brief = service.brief(service.store.get(run.id), service.book("demo"), service.book("demo").agents[0]);
    assert.match(brief, /noyau-playbook\.mjs ask --run/);
    assert.match(brief, /Never put a question only in a step note/);
  } finally { await env.cleanup(); }
});

test("catalog marks: hidden or done per project, kept across restarts, cleared with null", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-playbook-marks-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const catalogDir = fileURLToPath(new URL("../../playbooks", import.meta.url));
  const make = async () => { const service = new PlaybookService({ file: path.join(dir, "playbooks.json"), catalogDir }); await service.load(); return service; };
  const service = await make();
  await service.setMark("p1", "seo", "hidden");
  await service.setMark("p1", "x-account", "done");
  await assert.rejects(service.setMark("p1", "seo", "starred"), /Unknown mark/);
  await assert.rejects(service.setMark("p1", "nope", "done"), /not found/);
  assert.deepEqual(service.marksOf("p2"), {});
  const again = await make();
  assert.deepEqual(again.marksOf("p1"), { seo: "hidden", "x-account": "done" });
  assert.deepEqual(await again.setMark("p1", "seo", null), { "x-account": "done" });
  assert.equal(service.runsOf("p1").length, 0, "marks never show up as runs");
});

test("a content playbook reuses the account its account playbook made and lets the agent set up publishing", async () => {
  const env = await setup();
  const catalog = (name) => fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks", `${name}.json`), "utf8");
  try {
    for (const name of ["youtube-channel", "youtube-shorts"]) await fs.writeFile(path.join(env.dir, "catalog", `${name}.json`), await catalog(name));
    const service = await env.make();
    const { run: shorts } = await service.apply("me", "p1", "youtube-shorts");
    const accountOf = (view) => view.prerequisites.find((item) => item.id === "account");
    assert.equal(accountOf(shorts).met, false, "no account yet");
    const role = service.book("youtube-shorts").agents[0];
    assert.match(service.brief(service.owned("p1", shorts.id), service.book("youtube-shorts"), role), /run the "youtube-channel" playbook first/);

    const proposal = await service.prefill("p1", "youtube-channel");
    const { run: channel } = await service.apply("me", "p1", "youtube-channel", { inputs: { ...proposal.values, brand: "Projet", handles: "projethq", email: "hi@projet.test" } });
    env.state.vault = { entries: [{ id: "v1", service: "YOUTUBE_PROJET", secrets: ["password", "email"], missing: [], files: [] }] };
    await fs.mkdir(path.join(env.root, ".noyau", "social", "youtube"), { recursive: true });
    const after = await service.inventory(service.owned("p1", shorts.id));
    assert.equal(after.prereqs.account, true, "the vault login counts as the account");
    assert.deepEqual({ ...after.account, handles: after.account.handles[0], report: undefined }, { network: "youtube", label: "YouTube", playbookId: "youtube-channel", runId: channel.id, status: "active", brand: "Projet", handles: "projethq", profileUrl: "https://www.youtube.com/@projethq", login: "YOUTUBE_PROJET", images: ".noyau/social/youtube", ready: true, report: undefined });
    const brief = service.brief(after, service.book("youtube-shorts"), role);
    assert.match(brief, /reuse the YouTube account of "Projet"/);
    assert.match(brief, /fill-secret --name YOUTUBE_PROJET/);
    assert.match(brief, /Never create another account/);
    // Publishing access is the agent's job: the launch does not wait for it and the founder's list does not show it.
    assert.match(brief, /save-secret --name "YouTube" --secret <FIELD>.*YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET\./);
    assert.match(brief, new RegExp(`connect ${shorts.id} youtube`));
    const view = service.view(after);
    assert.deepEqual(view.access.map((item) => [item.id, item.optional, item.setupStep]), [["youtube", true, "youtube-setup"]]);
    assert.equal(view.steps.find((step) => step.id === "youtube-setup").owner, "agent");
    assert.ok(!(await service.founderTodo("p1")).some((item) => item.kind === "access" && item.runId === shorts.id), "no token to paste while the agent sets it up");
    const launched = await service.launch("p1", shorts.id);
    assert.equal(launched.briefed.length, 1);

    // Tokens stored by the OAuth hand-off close the setup step; a dropped setup gives the access back to the founder.
    env.state.vault.entries.push({ id: "v2", service: "YouTube", secrets: ["YOUTUBE_ACCESS_TOKEN", "YOUTUBE_REFRESH_TOKEN", "YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"], missing: [], files: [] });
    const connected = await service.inventory(service.owned("p1", shorts.id));
    assert.equal(connected.steps["youtube-setup"].state, "done");
    env.state.vault.entries.pop();
    await service.setStep("p1", shorts.id, "youtube-setup", { state: "skipped", by: "founder" });
    const fallback = service.view(await service.inventory(service.owned("p1", shorts.id)));
    assert.equal(fallback.access[0].setupStep, undefined);
    assert.ok((await service.founderTodo("p1")).some((item) => item.kind === "access" && item.id === "youtube"));
  } finally { await env.cleanup(); }
});

test("validatePlaybook checks account links, setup steps and OAuth providers", () => {
  const access = [{ id: "key", service: "S", fields: [{ name: "K" }] }];
  const steps = [{ id: "s", kind: "auto", title: t("S"), access: "key" }, { id: "m", kind: "manual", title: t("M"), access: "key" }];
  assert.throws(() => validatePlaybook({ ...BOOK, account: "demo" }), /account/);
  assert.throws(() => validatePlaybook({ ...BOOK, access: [{ ...access[0], setup: "m" }], steps }), /setup must be an auto step/);
  assert.throws(() => validatePlaybook({ ...BOOK, access: [{ ...access[0], oauth: { provider: "myspace" } }], steps }), /oauth provider/);
  assert.equal(validatePlaybook({ ...BOOK, account: "x-account", access: [{ ...access[0], setup: "s", oauth: { provider: "google", scopes: [] } }], steps }).account, "x-account");
});

test("validatePlaybook accepts create only for a service an agent can do, with its field and its check", () => {
  const steps = [{ id: "s", kind: "access", title: t("S"), access: "z" }];
  const zernio = { id: "z", service: "Zernio", create: "zernio", verify: "zernio", fields: [{ name: "ZERNIO_API_KEY" }] };
  const check = (change) => validatePlaybook({ ...BOOK, access: [{ ...zernio, ...change }], steps });
  assert.equal(check({}).access[0].create, "zernio");
  assert.throws(() => check({ create: "tiktok" }), /unknown service/);
  assert.throws(() => check({ create: "constructor" }), /unknown service/);
  assert.throws(() => check({ verify: "present" }), /needs verify "zernio"/);
  assert.throws(() => check({ fields: [{ name: "ZERNIO_API_KEY" }, { name: "ZERNIO_ACCOUNT_ID" }] }), /gives ZERNIO_API_KEY only/);
  assert.throws(() => check({ setup: "s" }), /exclude each other/);
});

const BOOK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks");

// A brand account run on a computer whose full control can be switched on, broken and taken by another agent.
async function screenRun(id = "youtube-channel") {
  const env = await setup();
  await fs.writeFile(path.join(env.dir, "catalog", `${id}.json`), await fs.readFile(path.join(BOOK_DIR, `${id}.json`), "utf8"));
  Object.assign(env.state, { screen: { ready: true }, answers: { ok: true }, stopped: new Set(), holder: null });
  // The agents' records, as the server keeps them: the screen permission is the real one.
  env.records = new Map();
  const record = (agent) => env.records.get(agent) || { profileId: "me", projectId: "p1" };
  const grants = screenGrants({
    get: (agent) => (env.state.stopped.has(agent) ? { ...record(agent), screenControl: false } : record(agent)),
    set: async (agent, entry) => { env.records.set(agent, entry); },
    allows: (entry) => Boolean(screenPermission(entry, null, "me")),
  });
  env.hasScreen = (agent) => record(agent).screenControl === true;
  // The person's own switch in the agent's settings.
  env.person = (agent, isEnabled) => { env.records.set(agent, { ...record(agent), screenControl: isEnabled, screenControlRun: undefined }); };
  const make = async () => {
    const service = await env.make();
    const start = service.deps.startAgent;
    service.deps.startAgent = async (profileId, input) => {
      const started = await start(profileId, input);
      if (input.screenControl) env.records.set(started.thread.id, { ...record(started.thread.id), screenControl: true });
      return started;
    };
    service.deps.screen = {
      status: () => env.state.screen,
      probe: async () => { env.calls.push({ op: "probe" }); return env.state.answers; },
      holder: () => env.state.holder,
      ...grants,
    };
    return service;
  };
  const service = await make();
  const proposal = await service.prefill("p1", id);
  const { run } = await service.apply("me", "p1", id, { inputs: { ...proposal.values, email: "hi@projet.test" } });
  return { env, make, service, run };
}
const prereqOf = (view) => view.prerequisites.find((item) => item.id === "chrome");
const started = (env) => env.calls.filter((call) => call.op === "start");

test("full control launches a browser playbook with no Chrome: the agents may use the screen and are told how", async () => {
  const { env, service, run } = await screenRun();
  try {
    assert.deepEqual([run.browserUse, prereqOf(run).met, run.chromePaired, run.screenBlocked], ["screen", true, false, undefined]);
    await service.launch("p1", run.id);
    assert.ok(env.calls.some((call) => call.op === "probe"), "launch checks that the screen answers");
    assert.ok(started(env).length && started(env).every((call) => call.input.screenControl === true));
    const brief = started(env)[0].input.prompt;
    assert.match(brief, /drive this computer's real screen, in the person's default browser/);
    assert.match(brief, /system file picker/);
    assert.match(brief, /fill-secret/);
    assert.match(brief, /Only one agent uses the screen at a time/);
    assert.doesNotMatch(brief, /--chrome|founder's own Chrome|Settings > Chrome for agents|Drive Chrome|Noyau for Chrome/, "no Chrome-only order on the screen");
  } finally { await env.cleanup(); }
});

test("control on but not answering: launch is refused with the reason, and the paired Chrome takes over when there is one", async () => {
  const { env, service, run } = await screenRun();
  try {
    env.state.answers = { ok: false, message: "Screen Recording is not allowed." };
    await assert.rejects(service.launch("p1", run.id), (error) => error.statusCode === 409 && error.code === "no-browser" && /did not answer: Screen Recording is not allowed/.test(error.message));
    assert.equal(started(env).length, 0);
    env.state.chrome = true;
    await service.launch("p1", run.id);
    assert.equal(service.owned("p1", run.id).launchMode, "chrome");
    assert.equal(started(env)[0].input.screenControl, undefined);
    assert.match(started(env)[0].input.prompt, /--chrome/);
  } finally { await env.cleanup(); }
});

test("full control is first; without it the paired Chrome is used by itself; neither names why", async () => {
  const { env, service, run } = await screenRun();
  try {
    env.state.chrome = true;
    assert.equal(service.view(service.owned("p1", run.id)).browserUse, "screen");
    env.state.screen = { ready: false, reason: "off" };
    assert.equal(service.view(service.owned("p1", run.id)).browserUse, "chrome");
    env.state.chrome = false;
    const none = service.view(service.owned("p1", run.id));
    assert.deepEqual([none.browserUse, prereqOf(none).met, none.screenBlocked], [null, false, { reason: "off", message: "" }]);
  } finally { await env.cleanup(); }
});

test("the person's browser choice is kept after a restart, and Automatic goes back to full control", async () => {
  const { env, make, service, run } = await screenRun();
  try {
    env.state.chrome = true;
    assert.equal((await service.update("p1", run.id, { browser: "chrome" })).browserUse, "chrome");
    const restarted = await make();
    const kept = restarted.view(restarted.owned("p1", run.id));
    assert.deepEqual([kept.browser, kept.browserUse], ["chrome", "chrome"]);
    const auto = await restarted.update("p1", run.id, { browser: "auto" });
    assert.deepEqual([auto.browser, auto.browserUse], ["auto", "screen"]);
    assert.equal((await restarted.update("p1", run.id, { browser: "chromium" })).browserUse, "isolated");
    assert.equal((await make()).owned("p1", run.id).browser, "chromium");
  } finally { await env.cleanup(); }
});

test("an agent the person stopped is not given the screen again, and a taken screen is said to wait", async () => {
  const { env, service, run } = await screenRun();
  try {
    env.state.agents = [{ id: "old", name: "Community manager", description: "social" }];
    const role = service.book("youtube-channel").agents[0];
    service.owned("p1", run.id).agentIds[role.role] = "old";
    env.state.stopped.add("old");
    env.state.holder = { sessionId: "other", name: "Instagram agent" };
    assert.deepEqual(service.view(service.owned("p1", run.id)).screenWaits, { name: "Instagram agent" });
    await service.launch("p1", run.id);
    assert.equal(env.calls.filter((call) => call.op === "send" && call.id === "old").length, 0);
    assert.equal(started(env).length, 1, "another agent does the work");
  } finally { await env.cleanup(); }
});

const social = (id) => ({ id, name: `Social ${id}`, description: "social community manager" });
const finish = async (service, run) => {
  for (const step of service.view(service.owned("p1", run.id)).steps) await service.setStep("p1", run.id, step.id, { state: "done" });
};

test("only the agent that takes the brief is given the screen: a refused one gets its permission back", async () => {
  const { env, service, run } = await screenRun();
  try {
    env.state.agents = [social("one"), social("two"), social("three")];
    const send = service.deps.sendAgent;
    service.deps.sendAgent = async (profileId, id, message) => {
      if (id === "one") throw Object.assign(new Error("not yours"), { statusCode: 403 });
      return send(profileId, id, message);
    };
    await service.launch("p1", run.id);
    assert.deepEqual(["one", "two", "three"].map(env.hasScreen), [false, true, false]);
    assert.equal(env.records.get("one")?.screenControl, undefined, "removed, not stopped");
  } finally { await env.cleanup(); }
});

test("the permission ends with the run, unless the agent already had it or the person allowed it since", async () => {
  for (const [label, arrange, end, kept] of [
    ["done", () => {}, finish, undefined],
    ["removed", () => {}, (service, run) => service.remove("p1", run.id), undefined],
    ["had it before", (env) => env.person("one", true), finish, true],
    ["allowed since", () => {}, async (service, run, env) => { env.person("one", true); await finish(service, run); }, true],
    ["stopped since", () => {}, async (service, run, env) => { env.person("one", false); await finish(service, run); }, false],
  ]) {
    const { env, service, run } = await screenRun();
    try {
      env.state.agents = [social("one")];
      arrange(env);
      await service.launch("p1", run.id);
      assert.equal(env.hasScreen("one"), true, label);
      await end(service, run, env);
      assert.equal(env.records.get("one").screenControl, kept, label);
    } finally { await env.cleanup(); }
  }
});

test("an agent Launch started loses the screen with the run, also after a server restart", async () => {
  const { env, make, service, run } = await screenRun();
  try {
    await service.launch("p1", run.id);
    const [id] = Object.values(service.owned("p1", run.id).agentIds);
    assert.equal(env.hasScreen(id), true);
    const restarted = await make();
    await restarted.remove("p1", run.id);
    assert.equal(env.records.get(id).screenControl, undefined);
  } finally { await env.cleanup(); }
});

test("an agent that works on two runs keeps the screen until the last one ends", async () => {
  const { env, service, run } = await screenRun();
  try {
    await fs.writeFile(path.join(env.dir, "catalog", "x-account.json"), await fs.readFile(path.join(BOOK_DIR, "x-account.json"), "utf8"));
    await service.load();
    const proposal = await service.prefill("p1", "x-account");
    const second = (await service.apply("me", "p1", "x-account", { inputs: { ...proposal.values, email: "hi@projet.test" } })).run;
    env.state.agents = [social("one")];
    await service.launch("p1", run.id);
    await service.launch("p1", second.id);
    await service.remove("p1", run.id);
    assert.equal(env.hasScreen("one"), true, "the other run still works");
    await service.remove("p1", second.id);
    assert.equal(env.records.get("one").screenControl, undefined);
  } finally { await env.cleanup(); }
});

test("a project without a folder: the run asks for it, proposing where its agents work, and nothing is launched before", async () => {
  const { env, service, run } = await screenRun();
  try {
    let folder = null;
    service.deps.project = () => ({ id: "p1", name: "Projet", rootPath: folder, profileId: "me" });
    service.deps.brandImages = { roots: () => [path.join(env.dir, "work")] };
    assert.deepEqual(service.view(service.owned("p1", run.id)).folder, { path: null, proposals: [path.join(env.dir, "work")] });
    await assert.rejects(service.launch("p1", run.id), (error) => error.statusCode === 409 && error.code === "no-folder" && /no folder/.test(error.message));
    assert.equal(started(env).length, 0, "no agent starts in Noyau's own folder");
    await assert.rejects(service.setStep("p1", run.id, "assets", { state: "done", by: "agent" }), /the project has no folder/);
    await assert.rejects(service.setStep("p1", run.id, "handles", { state: "done", by: "agent", proof: "file:notes.txt" }), /this project has no folder/);
    // The owner chooses it: the same run goes on.
    folder = env.root;
    const { run: launched } = await service.launch("p1", run.id);
    assert.deepEqual(launched.folder, { path: env.root, proposals: [] });
    assert.match(started(env)[0].input.prompt, new RegExp(`Project folder: ${env.root}`));
  } finally { await env.cleanup(); }
});

test("a question is withdrawn by its agent, and goes when its step is closed; a waiting agent is told", async () => {
  const { env, service, run } = await screenRun();
  try {
    const cleared = [];
    service.deps.clearQuestion = (_run, id) => cleared.push(id);
    const ids = () => service.view(service.owned("p1", run.id)).questions.map((item) => item.id);
    const first = (await service.ask("p1", run.id, { question: "Which category?", stepId: "handles" })).question;
    const second = (await service.ask("p1", run.id, { question: "Keep this name?", stepId: "bio" })).question;
    const waiting = service.questionStatus("p1", run.id, first.id, { waitMs: 5_000 });
    assert.equal((await service.withdraw("p1", run.id, first.id)).withdrawn, true);
    assert.equal((await waiting).withdrawn, true);
    assert.equal((await service.withdraw("p1", run.id, first.id)).withdrawn, true, "twice is not an error");
    assert.deepEqual(ids(), [second.id]);
    await service.setStep("p1", run.id, "bio", { state: "skipped" });
    assert.deepEqual(ids(), []);
    assert.deepEqual(cleared, [first.id, second.id], "their notifications are dismissed");
    assert.equal(service.view(service.owned("p1", run.id)).founder.left, (await service.founderTodo("p1")).filter((item) => item.kind !== "question").length);
    // A question asked about a closed step stays: it was asked knowing that.
    const later = (await service.ask("p1", run.id, { question: "Another bio later?", stepId: "bio" })).question;
    await service.inventory(service.owned("p1", run.id));
    assert.deepEqual(ids(), [later.id]);
    await assert.rejects(service.withdraw("p1", run.id, "pbq-nothing"), /not found/);
  } finally { await env.cleanup(); }
});

test("an account that already exists: no password is generated or asked, and the login step is not required", async () => {
  const { env, service, run } = await screenRun();
  try {
    await service.remove("p1", run.id);
    const proposal = await service.prefill("p1", "youtube-channel");
    const made = (await service.apply("me", "p1", "youtube-channel", { inputs: { ...proposal.values, email: "hi@projet.test", account: "existing" } })).run;
    assert.equal(made.credential.source, "existing");
    assert.equal(made.steps.find((step) => step.id === "credentials").state, "skipped");
    const brief = service.brief(service.owned("p1", made.id), service.book("youtube-channel"), service.book("youtube-channel").agents[0]);
    assert.match(brief, /never run signup, never generate, ask or store a password/);
    assert.doesNotMatch(brief, /fill-secret --generate --name/);
    // Said for one network only: the next one starts from the other answers.
    await fs.writeFile(path.join(env.dir, "catalog", "x-account.json"), await fs.readFile(path.join(BOOK_DIR, "x-account.json"), "utf8"));
    await service.load();
    const other = await service.prefill("p1", "x-account");
    assert.deepEqual([other.values.email, other.values.account], ["hi@projet.test", undefined]);
  } finally { await env.cleanup(); }
});

test("an agent that finds the account asks the founder, whose yes drops the password and can be taken back", async () => {
  const { env, service, run } = await screenRun();
  try {
    service.owned("p1", run.id).founderLanguage = "fr";
    const { question } = await service.askExistingAccount("p1", run.id);
    assert.deepEqual(question.options, ["Oui, il existe déjà", "Non, à créer"]);
    const source = () => service.owned("p1", run.id).credential.source;
    const credentials = () => service.owned("p1", run.id).steps.credentials.state;
    assert.equal(source(), "generate");
    await service.answer("p1", run.id, question.id, { option: question.options[0] });
    assert.deepEqual([source(), credentials()], ["existing", "skipped"]);
    await service.undoAnswer("p1", run.id, question.id);
    assert.deepEqual([source(), credentials()], ["generate", "todo"]);
  } finally { await env.cleanup(); }
});

test("the YouTube brief separates the channel's language from the founder's and has the active account checked", async () => {
  const { env, service, run } = await screenRun();
  try {
    const stored = service.owned("p1", run.id);
    Object.assign(stored, { founderLanguage: "fr", inputs: { ...stored.inputs, language: "en" } });
    const brief = service.brief(stored, service.book("youtube-channel"), service.book("youtube-channel").agents[0]);
    assert.match(brief, /written in the account's language \(en\): translate the bio above/);
    assert.match(brief, /after every navigation to YouTube Studio, run node \S*noyau-social\.mjs account pbr-\w+: go on only on "match"/);
  } finally { await env.cleanup(); }
});
