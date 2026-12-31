// SPDX-License-Identifier: AGPL-3.0-only
// "Connect your social accounts": ticked networks, keys handed to the plugin, vault logins by name, honest report, order in the catalog.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatConnections } from "../../scripts/noyau-playbook.mjs";
import { applies, catalogCard, plan, planCounts, validatePlaybook } from "../../packages/shared/playbook-plan.js";
import { ACCESS_SERVICES } from "../../packages/shared/access-services.js";
import { AccessSetupService } from "./access-setup.js";
import { PlaybookService } from "./playbooks.js";

const CATALOG = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "playbooks");
const BOOK = JSON.parse(await fs.readFile(path.join(CATALOG, "connect-social.json"), "utf8"));
const entry = (service, ...secrets) => ({ id: service, service, secrets, missing: [], files: [] });

async function setup(entries = []) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-connect-social-"));
  const env = { entries, isReady: true, offered: [], answer: { ok: true, error: null }, started: [], accounts: [] };
  env.service = new PlaybookService({ file: path.join(dir, "playbooks.json"), catalogDir: CATALOG, now: () => 1000, deps: {
    project: (id) => ({ id, name: "Atlas" }), vaultNames: async () => ({ initialized: true, unlocked: true, entries: env.entries }), agents: async () => [],
    startAgent: async (_profile, input) => { env.started.push(input); return { thread: { id: "agent-1" } }; },
    pluginReady: () => env.isReady, offerKey: async (target, value) => { env.offered.push({ ...target, value }); return env.answer; },
    pluginQuery: async ({ projectId }) => { assert.equal(projectId, "p1"); return { accounts: env.accounts }; },
  } });
  await env.service.load();
  env.apply = async (networks) => (await env.service.apply("me", "p1", "connect-social", { settings: { networks } })).run;
  env.state = (run) => Object.fromEntries(env.service.view(env.service.owned("p1", run.id)).steps.map((step) => [step.id, step.state]));
  env.close = () => fs.rm(dir, { recursive: true, force: true });
  return env;
}

test("a question can take several answers: one ticked option keeps a step, none falls back to the recommended ones", async () => {
  assert.equal(applies({ networks: ["x"] }, { networks: ["youtube", "x"] }), true);
  assert.equal(applies({ networks: ["x"] }, { networks: ["youtube"] }), false);
  assert.equal(applies({ networks: ["x"] }, {}), true, "no answer yet keeps everything");
  assert.deepEqual(plan(BOOK, { networks: ["tiktok"] }).access, []);
  assert.deepEqual(plan(BOOK, { networks: ["tiktok"] }).steps.map((step) => step.id), ["tiktok-hand", "social-link", "social-accounts", "social-verify"]);
  assert.ok(planCounts(BOOK, { networks: ["youtube", "x"] }).founderActions > planCounts(BOOK, { networks: ["youtube"] }).founderActions);
  assert.equal(catalogCard(BOOK).access, 1, "the card counts the recommended answer");
  const broken = (setting) => ({ ...BOOK, settings: [{ ...BOOK.settings[0], ...setting }] });
  assert.throws(() => validatePlaybook(broken({ recommend: ["myspace"] })), /recommend is not an option/);
  assert.throws(() => validatePlaybook(broken({ recommend: [] })), /at least one option/);
  assert.throws(() => validatePlaybook({ ...BOOK, suggest: { accounts: ["myspace"] } }), /known networks/);
  assert.throws(() => validatePlaybook({ ...BOOK, access: BOOK.access.map((item) => ({ ...item, vaultLogin: true })) }), /zernio: vaultLogin/);
  const env = await setup();
  try {
    assert.deepEqual((await env.apply(["x", "myspace", "youtube"])).settings.networks, ["youtube", "x"], "known options only, in their order");
    const run = env.service.runs("p1")[0];
    assert.deepEqual((await env.service.update("p1", run.id, { settings: { networks: [] } })).settings.networks, ["zernio"]);
  } finally { await env.close(); }
});

test("each network ticked is a key an agent can create, and nothing creates an account", () => {
  const card = catalogCard(BOOK);
  // Threads joins this playbook once the published Social plugin takes its key: until then it would promise a link that fails.
  const offered = Object.keys(ACCESS_SERVICES).filter((id) => id !== "threads");
  assert.deepEqual(card.preview.access.map((item) => item.create.id), offered);
  assert.deepEqual(BOOK.settings[0].options.map((option) => option.id), [...offered, "tiktok"]);
  assert.equal(BOOK.form, undefined);
  assert.equal(BOOK.category, "grow");
});

test("a checked key goes to Social for this project only; the step closes once Social has every key", async () => {
  const env = await setup();
  try {
    const run = await env.apply(["youtube", "x"]);
    assert.deepEqual(env.state(run), { "youtube-key": "todo", "x-key": "todo", "social-link": "todo", "social-accounts": "todo", "social-verify": "todo" });
    const give = async (id, field) => {
      env.entries.push(entry(BOOK.access.find((item) => item.id === id).title.en, field));
      await env.service.recordAccess("p1", run.id, id, { ok: true, label: id, ...await env.service.linker("p1", run.id, id)("the-key") });
    };
    await give("youtube", "YOUTUBE_API_KEY");
    assert.deepEqual(env.offered, [{ plugin: "noyau-social", service: "youtube", profileId: "me", projectId: "p1", value: "the-key" }]);
    assert.equal(env.state(run)["youtube-key"], "done");
    assert.equal(env.state(run)["social-link"], "todo", "X is still missing");
    env.answer = { ok: false, error: "Social refused it." };
    await give("x", "X_BEARER_TOKEN");
    assert.equal(env.state(run)["x-key"], "done", "the key itself works");
    assert.equal(env.state(run)["social-link"], "todo");
    await assert.rejects(env.service.setStep("p1", run.id, "social-link", { state: "done", by: "agent", note: "all connected" }), /Not done/, "words do not close it");
    const facts = await env.service.connections("p1", run.id);
    assert.deepEqual(facts.keys.map(({ service, linked, linkError }) => ({ service, linked, linkError })), [{ service: "youtube", linked: true, linkError: null }, { service: "x", linked: false, linkError: "Social refused it." }]);
    // The founder then allows the agent's own request.
    await env.service.keyConnected({ projectId: "p1", plugin: "other", service: "x" });
    assert.equal(env.state(run)["social-link"], "todo");
    await env.service.keyConnected({ projectId: "p1", plugin: "noyau-social", service: "x" });
    assert.equal(env.state(run)["social-link"], "done");
    assert.doesNotMatch(JSON.stringify([facts, env.service.runs("p1")]), /the-key/);
  } finally { await env.close(); }
});

test("a key already in the vault asks nothing of the founder, and the agent is told how to give it to Social", async () => {
  const env = await setup([entry("YouTube API key", "YOUTUBE_API_KEY")]);
  try {
    const run = await env.apply(["youtube"]);
    assert.equal(env.state(run)["youtube-key"], "done");
    await env.service.launch("p1", run.id, {});
    assert.match(env.started[0].prompt, /noyau-playbook connections/);
    const said = formatConnections(await env.service.connections("p1", run.id));
    assert.match(said, /plugins connect noyau-social youtube --vault "YouTube API key" YOUTUBE_API_KEY --project/);
    env.isReady = false;
    assert.match(formatConnections(await env.service.connections("p1", run.id)), /plugins install noyau-social/);
  } finally { await env.close(); }
});

test("the report tells a figure that is read from an account that is only connected", () => {
  const key = (service, title) => ({ service, title, entry: title, field: "F", ok: true, linked: true, linkError: null });
  const said = formatConnections({ plugin: "noyau-social", name: "Social", isReady: true, error: null, keys: [key("linkedin", "LinkedIn"), key("x", "X"), key("youtube", "YouTube")], accounts: [
    { network: "YouTube", handle: "@atlas", followers: 0, on: "2026-12-25", read: true }, { network: "X", handle: "@atlas", followers: null, on: null, read: true }, { network: "LinkedIn", handle: "atlas", followers: null, on: null, read: false }] });
  assert.match(said, /YouTube @atlas: 0 followers on 2026-12-25/, "zero is a figure");
  assert.match(said, /X @atlas: connected, no figure read yet/);
  assert.match(said, /LinkedIn atlas: followed, but nothing reads it/);
});

test("shown first when the project has an account and no key yet", async () => {
  const env = await setup();
  try {
    assert.deepEqual(await env.service.suggested("p1"), []);
    env.entries = [entry("Stripe", "password"), entry("Xerox", "password"), { ...entry("INSTAGRAM_ATLAS", "password"), missing: ["password"] }];
    assert.deepEqual(await env.service.suggested("p1"), [], "no social login with a password");
    env.entries = [entry("INSTAGRAM_ATLAS", "password", "email")];
    assert.deepEqual(await env.service.suggested("p1"), ["connect-social"]);
    env.entries.push(entry("Zernio", "ZERNIO_API_KEY"));
    assert.deepEqual(await env.service.suggested("p1"), [], "it already has a key");
    env.entries.pop();
    await env.apply(["instagram"]);
    assert.deepEqual(await env.service.suggested("p1"), [], "already started");
  } finally { await env.close(); }
});

test("the vault login is offered by name, and never guessed between two", async () => {
  const env = await setup([entry("INSTAGRAM_ATLAS", "password", "email"), entry("facebook.com", "password"), entry("X_ATLAS", "password"), entry("X_OTHER", "password"), entry("Zernio login", "password")]);
  try {
    const run = await env.apply(["zernio", "instagram", "x"]);
    assert.deepEqual(Object.fromEntries(run.access.map((item) => [item.id, item.logins])), { zernio: undefined, instagram: ["facebook.com", "INSTAGRAM_ATLAS"], x: [] });
    assert.deepEqual(await env.service.accessLogins("p1", run.id, "instagram"), [{ network: "facebook", entry: "facebook.com", hosts: ["facebook.com"] }, { network: "instagram", entry: "INSTAGRAM_ATLAS", hosts: ["instagram.com"] }]);
    assert.deepEqual(await env.service.accessLogins("p1", run.id, "zernio"), []);
  } finally { await env.close(); }
});

const confirmAll = (service, accounts = {}) => ({ items: ACCESS_SERVICES[service].before.map((item) => item.id), accounts: Object.fromEntries(ACCESS_SERVICES[service].accounts.map((item) => [item.id, accounts[item.id] || ""])), ...(ACCESS_SERVICES[service].choice ? { use: "figures" } : {}) });

test("an agent that creates a key types only its own logins, each on its own site", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-key-login-"));
  try {
    const started = [];
    const service = await new AccessSetupService({ file: path.join(dir, "s.json"), vaultScope: (id) => id, vault: { names: async () => ({ initialized: true, unlocked: true, entries: [] }) },
      deps: { project: () => ({ name: "Atlas" }), browsers: async () => ({ computer: false, chrome: true, missing: null }), agentAlive: () => true, startAgent: async (_profile, input) => { started.push(input.prompt); return { thread: { id: `agent-${started.length}` } }; }, stopAgent: async () => {} } }).load();
    const origin = { kind: "playbook", run: "r", access: "instagram" };
    const { id } = await service.start("me", "p1", "instagram", { origin, logins: [{ network: "instagram", entry: "INSTAGRAM_ATLAS", hosts: ["instagram.com"] }], confirmed: confirmAll("instagram") });
    assert.match(started[0], /on instagram\.com, node \S*noyau-browser\.mjs fill-secret --name "INSTAGRAM_ATLAS"/);
    assert.match(started[0], /confirm sign-in/);
    const refusal = (fill, names = ["agent-1"]) => service.fillRefusal(names, { entry: "INSTAGRAM_ATLAS", url: "https://www.instagram.com/accounts/login/", ...fill });
    assert.equal(refusal({}), null);
    assert.equal(refusal({ secret: "email" }), null);
    assert.equal(refusal({}, ["session-of-agent", "agent-1"]), null);
    for (const url of ["https://instagram.com.evil.test/", "https://notinstagram.com/", "http://www.instagram.com/", "https://www.facebook.com/", "", undefined]) assert.match(refusal({ url }), /only be typed on instagram\.com/, String(url));
    for (const fill of [{ entry: "Bank" }, { secret: "totp" }, { secret: "recovery codes" }, { entry: undefined }]) assert.match(refusal(fill), /not for the agent of a key/);
    assert.match(refusal({}, ["agent-9"]), /not for the agent of a key/);
    await service.cancel("p1", id);
    assert.match(refusal({}), /not for the agent of a key/, "over: nothing more to type");
    await service.start("me", "p1", "youtube", { confirmed: confirmAll("youtube"), origin });
    assert.doesNotMatch(started[1], /Sign-in from the vault/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("the Instagram key is made both ways, with the least rights, and messages are never taken silently", async () => {
  const { ACCESS_SERVICES, secretShape } = await import("../../packages/shared/access-services.js");
  const { recipe, note, before } = ACCESS_SERVICES.instagram;
  const steps = recipe.join("\n");
  for (const expected of [/API setup with Unified login/, /<facebook-rights>/, /API setup with Instagram login/, /cannot be removed, ask the founder/, /Tester Invites/, /<app-rule>, never start an app review or a business verification/]) assert.match(steps, expected);
  for (const key of ["IGAAxxxx", "EAAxxxx", "EABxxxx"]) assert.ok(secretShape("INSTAGRAM_INSIGHTS_TOKEN").test(key), key);
  assert.ok(secretShape("FACEBOOK_INSIGHTS_TOKEN").test("EABxxxx"));
  for (const key of ["EA1xxxx", "sk-EABxxxx", "9f8e7d6c5b4a"]) assert.ok(!secretShape("INSTAGRAM_INSIGHTS_TOKEN").test(key), key);
  assert.deepEqual(before.map((item) => item.id), ["facebook", "instagram", "portfolio", "allow"]);
  assert.match(note.en, /right to manage messages/);
  assert.match(before[2].need.en, /or an older app of yours that already has/);
  assert.doesNotMatch(note.en, /60 days/);
  const [figures, posts] = ACCESS_SERVICES.instagram.choice.options;
  assert.match(figures.words.unwanted, /publishing/);
  assert.doesNotMatch(figures.words["facebook-rights"] + figures.words["instagram-rights"], /publish/);
  assert.match(posts.words["facebook-rights"], /instagram_content_publish/);
  assert.match(posts.words["instagram-rights"], /instagram_business_content_publish/);
  assert.match(posts.steps.join("\n"), /Switch this Meta app to Live[^?]*\?/);
  const facebook = ACCESS_SERVICES.facebook.choice.options;
  assert.doesNotMatch(facebook[0].words["page-rights"], /manage_posts/);
  assert.match(facebook[1].words["page-rights"], /pages_manage_posts/);
  assert.equal(facebook[1].steps, posts.steps, "one Live step for both networks");
});

test("the Instagram account the founder confirmed, or then kept, is the one the key is checked for", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-key-account-"));
  try {
    const read = [];
    const vault = { names: async () => ({ entries: [{ service: "Instagram access token", secrets: ["INSTAGRAM_INSIGHTS_TOKEN"] }] }), useValue: async (_scope, _wanted, consume) => consume("EAAfaketoken") };
    const fetchImpl = async (url) => {
      const { pathname } = new URL(url);
      read.push(pathname);
      return { status: 200, ok: true, json: async () => (/\/(insights|content_publishing_limit)$/.test(pathname) ? { data: [] } : { data: [{ id: "1", username: "atlas" }, { id: "2", username: "shop" }] }) };
    };
    const service = new AccessSetupService({ file: path.join(dir, "s.json"), vault, vaultScope: (id) => id, fetchImpl, deps: {} });
    const check = async (setup) => { read.length = 0; const result = await service.verify({ service: "instagram", projectId: "p1", ...setup }); return [result.ok, read[1]]; };
    assert.deepEqual(await check({ confirmed: { instagram: "@shop" } }), [true, "/v27.0/2/insights"]);
    assert.deepEqual(await check({ confirmed: { instagram: "" } }), [true, "/v27.0/1/insights"]);
    assert.deepEqual(await check({ confirmed: { instagram: "perso" } }), [false, undefined]);
    assert.deepEqual(await check({ confirmed: { instagram: "perso" }, found: { instagram: { name: "shop", matches: true } } }), [true, "/v27.0/2/insights"]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
