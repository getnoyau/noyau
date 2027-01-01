// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PlaybookService, catalogOrder, plan } from "./playbooks.js";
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
    // Zernio is a service of its own: nobody gets it without choosing it.
    assert.equal(plan(book, defaultSettings(book)).access.length, 0, `${id}: no key asked by default`);
    assert.deepEqual(plan(book, { ...defaultSettings(book), connectSocial: "yes" }).steps.filter((step) => step.kind === "founder").map((step) => step.id).sort(), ["zernio-account"], `${id}: one human step in Social`);
  }
  // The token of the founder's own profile: only on request, and only once the page that LinkedIn asks for exists.
  const linkedin = books.get("linkedin-page");
  assert.ok(!plan(linkedin, defaultSettings(linkedin)).access.some((item) => item.id === "linkedin"));
  assert.deepEqual(plan(linkedin, { ...defaultSettings(linkedin), profileToken: "yes" }).steps.find((step) => step.access === "linkedin").needs, ["profile"]);
  for (const profileToken of ["yes", "no"]) assert.deepEqual(plan(linkedin, { ...defaultSettings(linkedin), connectSocial: "yes", profileToken }).steps.find((step) => step.id === "social-route").needs, ["report"], "Social waits for the page, never for this token");
  assert.ok(stores.steps.find((step) => step.id === "ios-build").needs.includes("ios-app-group"));
  // Apple purchase checks need the In-App Purchase key, distinct from the API key.
  const iap = stores.access.find((item) => item.id === "iap");
  assert.equal(iap.verify, "appstore-iap");
  assert.ok(stores.steps.find((step) => step.id === "purchase-backend").needs.includes("iap-key"));
  assert.ok(!stores.access.find((item) => item.id === "asc").fields.some((field) => field.shared), "the API key owns the Issuer ID");
  const play = books.get("google-play");
  assert.ok(!play.steps.some((step) => step.id.startsWith("ios")) && !stores.steps.some((step) => step.id.startsWith("android")), "one store per playbook");
});
