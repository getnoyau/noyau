// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import sharp from "sharp";
import { agentPlaybookRoutes, playbookRoutes } from "./playbook-routes.js";
import { createPlaybookBrandImages } from "./playbook-brand-images.js";
import { ProjectFilesService } from "./project-files-service.js";
import { PlaybookService } from "./playbooks.js";
import { VaultService } from "./vault.js";

const t = (fr) => ({ fr, en: fr });
const BOOK = {
  id: "demo", title: t("Démo"), category: "launch",
  access: [{ id: "cf", service: "Cloudflare", verify: "cloudflare", fields: [{ name: "CLOUDFLARE_API_TOKEN" }] }],
  steps: [
    { id: "cf-token", kind: "access", access: "cf", title: t("Jeton") },
    { id: "build", kind: "auto", needs: ["cf-token"], title: t("Build") },
    { id: "ship", kind: "founder", needs: ["build"], title: t("Publier") },
  ],
};
const reply = (status, body) => ({ status, ok: status < 300, json: async () => body });

async function setup({ writer = null, imageAi = null } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-playbook-routes-"));
  await fs.mkdir(path.join(dir, "catalog"));
  await fs.writeFile(path.join(dir, "catalog", "demo.json"), JSON.stringify(BOOK));
  await fs.copyFile(new URL("../../playbooks/youtube-channel.json", import.meta.url), path.join(dir, "catalog", "youtube-channel.json"));
  const vault = new VaultService({ dataDir: dir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const { token } = await vault.setup("project-p1", "mot de passe maître solide");
  const cache = new Map();
  const playbooks = new PlaybookService({
    file: path.join(dir, "playbooks.json"), catalogDir: path.join(dir, "catalog"),
    deps: { project: () => ({ id: "p1", name: "P" }), vaultNames: (id) => vault.names(`project-${id}`), cloudflare: (id) => cache.get(id) || null },
  });
  await playbooks.load();
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url, auth: init.headers?.authorization });
    if (url.includes("tokens/verify")) return reply(init.headers.authorization === "Bearer good-token" ? 200 : 401, { result: { status: "active" }, errors: [{ message: "Invalid API Token" }] });
    if (url.includes("/zones")) return reply(200, { result: [{ name: "a.com" }] });
    if (url.includes("/accounts?")) return reply(200, { result: [] });
    return reply(404, {});
  };
  const owners = { p1: "me" };
  const browsers = new Map();
  const repo = path.join(dir, "repo");
  await fs.mkdir(path.join(repo, "brand"), { recursive: true });
  await fs.writeFile(path.join(repo, "brand", "mark.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
  // Tests switch the folder off or add an agent's one.
  const project = { name: "P", rootPath: repo, agentRoots: [], logo: null };
  const files = new ProjectFilesService({ dataDir: dir });
  const brandImages = createPlaybookBrandImages({
    project: () => project, files, chosenLogo: async () => project.logo, roots: () => [project.rootPath, ...project.agentRoots].filter(Boolean),
    listImages: async ([root], { search }) => ({ images: [{ path: path.join(root, "brand", "mark.svg"), name: "mark.svg" }, { path: path.join(dir, "outside.png"), name: "outside.png" }].filter((image) => image.name.includes(search || "")), hasMore: false }),
  });
  playbooks.deps.brandImages = brandImages;
  const sessions = { s1: { projectId: "p1" }, s2: { projectId: "p2" } };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-test-profile") || "me" };
    if (request.get("x-test-agent")) request.agentSessionId = request.get("x-test-agent");
    next();
  });
  const failWith = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }); };
  app.use("/api/agent/playbooks", agentPlaybookRoutes({
    playbooks, brandImages,
    callerProject: (request) => {
      const id = request.get("x-noyau-caller");
      if (request.agentSessionId !== id || !sessions[id]) failWith("Agent appelant inconnu.", 403);
      return { projectId: sessions[id].projectId, agentId: id };
    },
  }));
  app.use("/api", playbookRoutes({
    playbooks, vault, cloudflareCache: cache, fetchImpl, agentBrowser: (id) => browsers.get(id) || null,
    brandImages, writer, imageAi,
    vaultScope: (id) => `project-${id}`, vaultToken: (request) => request.get("x-noyau-vault"),
    readProject: (request) => (owners[request.params.id] ? request.params.id : failWith("Project not found.", 404)),
    ownerProject: (request) => (owners[request.params.id] === request.profile.id ? request.params.id : failWith("Seul le propriétaire.", 403)),
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = {}) => {
    const response = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-noyau-vault": token, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { dir, repo, project, files, base, vault, token, cache, seen, call, playbooks, browsers, close: async () => { server.close(); server.closeAllConnections(); await fs.rm(dir, { recursive: true, force: true }); } };
}

test("the access session stores the token, verifies it and never sends it back", async () => {
  const env = await setup();
  try {
    const applied = await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" });
    assert.equal(applied.status, 201);
    const runId = applied.body.run.id;
    const bad = await env.call("POST", `/api/projects/p1/playbooks/${runId}/access/cf`, { values: { CLOUDFLARE_API_TOKEN: "bad-token", OTHER: "x" } });
    assert.equal(bad.body.result.ok, false);
    assert.doesNotMatch(JSON.stringify(bad.body), /bad-token/);
    const names = await env.vault.names("project-p1");
    assert.deepEqual(names.entries.map((entry) => entry.secrets), [["CLOUDFLARE_API_TOKEN"]], "unknown field names are not written");
    const good = await env.call("POST", `/api/projects/p1/playbooks/${runId}/access/cf`, { values: { CLOUDFLARE_API_TOKEN: "good-token" } });
    assert.equal(good.body.result.ok, true);
    assert.doesNotMatch(JSON.stringify(good.body), /good-token/);
    assert.equal((await env.vault.names("project-p1")).entries.length, 1, "the same vault entry is updated");
    assert.equal(good.body.run.steps.find((step) => step.id === "cf-token").state, "done");
    assert.deepEqual(env.cache.get("p1").zones, ["a.com"]);
    // Re-check without pasting: values come from the vault.
    const again = await env.call("POST", `/api/projects/p1/playbooks/${runId}/access/cf`, {});
    assert.equal(again.body.result.ok, true);
    assert.equal(env.seen.filter((item) => item.url.includes("tokens/verify")).at(-1).auth, "Bearer good-token");
    // Without the vault token nothing is read.
    const locked = await env.call("POST", `/api/projects/p1/playbooks/${runId}/access/cf`, {}, { "x-noyau-vault": "" });
    assert.ok(locked.status >= 400);
  } finally { await env.close(); }
});

test("only the owner changes runs; agents move only their project's own steps", async () => {
  const env = await setup();
  try {
    const runId = (await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" })).body.run.id;
    assert.equal((await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" })).body.resumed, true);
    assert.equal((await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" }, { "x-test-profile": "bob" })).status, 403);
    assert.equal((await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" }, { "x-test-agent": "s1", "x-noyau-caller": "s1" })).status, 403);
    const agent = { "x-test-agent": "s1", "x-noyau-caller": "s1" };
    assert.equal((await env.call("GET", "/api/agent/playbooks", null, agent)).body.runs.length, 1);
    assert.equal((await env.call("GET", "/api/agent/playbooks", null, { "x-test-agent": "s2", "x-noyau-caller": "s2" })).body.runs.length, 0);
    assert.equal((await env.call("POST", `/api/agent/playbooks/${runId}/steps/build`, { state: "doing" }, agent)).status, 200);
    assert.equal((await env.call("POST", `/api/agent/playbooks/${runId}/steps/ship`, { state: "done" }, agent)).status, 403);
    assert.equal((await env.call("POST", `/api/agent/playbooks/${runId}/steps/build`, { state: "done" }, { "x-test-agent": "s2", "x-noyau-caller": "s2" })).status, 404);
    const todo = await env.call("GET", "/api/projects/p1/todo-founder");
    assert.deepEqual(todo.body.items.map((item) => `${item.kind}:${item.id}`), ["access:cf", "founder:ship"]);
  } finally { await env.close(); }
});

test("an agent asks the founder a question, waits on it and gets the answer; only the owner answers", async () => {
  const env = await setup();
  try {
    const runId = (await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" })).body.run.id;
    const agent = { "x-test-agent": "s1", "x-noyau-caller": "s1" };
    const asked = await env.call("POST", `/api/agent/playbooks/${runId}/questions`, { question: "Accept the policy?", stepId: "build" }, agent);
    assert.equal(asked.status, 200);
    assert.deepEqual(asked.body.options, ["Yes", "No"]);
    assert.equal((await env.call("POST", `/api/agent/playbooks/${runId}/questions`, { question: "Other project" }, { "x-test-agent": "s2", "x-noyau-caller": "s2" })).status, 404);
    const url = `/api/projects/p1/playbooks/${runId}/questions/${asked.body.id}/answer`;
    assert.equal((await env.call("POST", url, { option: "Yes" }, agent)).status, 403, "an agent cannot answer its own question");
    assert.equal((await env.call("POST", url, { option: "Yes" }, { "x-test-profile": "bob" })).status, 403);
    const waiting = env.call("GET", `/api/agent/playbooks/${runId}/questions/${asked.body.id}?waitMs=5000`, null, agent);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const answered = await env.call("POST", url, { option: "Yes" });
    assert.equal(answered.status, 200);
    assert.equal(answered.body.questions[0].answer.option, "Yes");
    const polled = await waiting;
    assert.equal(polled.body.answer.option, "Yes");
    assert.equal((await env.call("DELETE", url)).body.questions[0].answer, null);
  } finally { await env.close(); }
});

test("removal can drop the run's tokens from the vault", async () => {
  const env = await setup();
  try {
    const runId = (await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" })).body.run.id;
    await env.call("POST", `/api/projects/p1/playbooks/${runId}/access/cf`, { values: { CLOUDFLARE_API_TOKEN: "good-token" } });
    const removed = await env.call("DELETE", `/api/projects/p1/playbooks/${runId}`, { keep: false, revoke: ["cf"] });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.dropped, 1);
    assert.equal((await env.vault.names("project-p1")).entries.length, 0);
    assert.equal((await env.call("GET", "/api/projects/p1/playbooks")).body.runs.length, 0);
  } finally { await env.close(); }
});

test("a password typed in the account form goes to the vault in the browser's entry shape, never to the run", async () => {
  const env = await setup();
  try {
    const form = await env.call("GET", "/api/projects/p1/playbooks/form/youtube-channel?lang=en");
    assert.equal(form.status, 200);
    assert.equal(form.body.values.brand, "P");
    const invalid = await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "youtube-channel", inputs: { brand: "Rockets" } });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.body.fields.email);
    const inputs = { brand: "Rockets", email: "hi@rockets.test", handles: "rocketsco", password: "a-password-I-typed" };
    const locked = await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "youtube-channel", inputs }, { "x-noyau-vault": "" });
    assert.equal(locked.status, 423, "no vault session, no password saved");
    const applied = await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "youtube-channel", inputs });
    assert.equal(applied.status, 201);
    assert.deepEqual(applied.body.run.credential, { name: "YOUTUBE_ROCKETS", source: "founder" });
    assert.ok(!JSON.stringify(applied.body).includes("a-password-I-typed"));
    const entries = await env.vault.entries("project-p1", env.token);
    const entry = entries.find((item) => item.service === "YOUTUBE_ROCKETS");
    assert.deepEqual(entry.secrets.map((secret) => secret.name).sort(), ["email", "password"]);
    assert.equal(entry.username, "rocketsco");
    assert.equal(entry.url, "https://www.youtube.com/create_channel");
    assert.equal(applied.body.run.steps.find((step) => step.id === "credentials").state, "done", "the login is already in the vault");
    const handles = await env.call("GET", "/api/projects/p1/playbooks/form/youtube-channel/handles?brand=Rockets&handles=rocketsco");
    assert.equal(handles.status, 200);
    assert.deepEqual(handles.body.handles[0], { handle: "rocketsco", status: "free", reliable: true }, "the fake network answers 404");
    assert.equal((await env.call("GET", "/api/projects/zz/playbooks/form/youtube-channel")).status, 404);
  } finally { await env.close(); }
});

test("the run lists its agents' browsers and pins an ask to the step being done", async () => {
  const env = await setup();
  try {
    const runId = (await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "demo" })).body.run.id;
    const run = env.playbooks.store.get(runId);
    await env.playbooks.store.set(runId, { ...run, agentIds: { builder: "s1", gone: "s9" }, steps: { "cf-token": { state: "done", at: 1 }, build: { state: "doing", at: 2 } } });
    env.browsers.set("s1", { name: "Builder", open: true, ask: { id: "ask-1", reason: "Solve the captcha", atMs: 3 } });
    const reply = await env.call("GET", `/api/projects/p1/playbooks/${runId}/browser`);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.agents, [{ sessionId: "s1", role: "builder", title: null, name: "Builder", status: null, open: true, inChrome: false, takenOver: false, approval: null, pausedStepId: null, page: null, activity: null, ask: { id: "ask-1", reason: "Solve the captcha", atMs: 3, stepId: "build" } }]);
    // The founder took the Chrome tab: the step being done shows as paused.
    env.browsers.set("s1", { name: "Builder", open: true, inChrome: true, takenOver: true, page: { url: "https://x.com/i/flow/signup", title: "X" } });
    const taken = (await env.call("GET", `/api/projects/p1/playbooks/${runId}/browser`)).body.agents[0];
    assert.equal(taken.takenOver, true);
    assert.equal(taken.pausedStepId, "build");
    assert.equal(taken.ask, null);
    assert.equal(env.playbooks.runOfAgent("s1")?.id, runId);
    assert.equal(env.playbooks.runOfAgent("s2"), null);
    assert.equal((await env.call("GET", `/api/projects/p2/playbooks/${runId}/browser`)).status, 404);
  } finally { await env.close(); }
});

test("the avatar picker lists the project's images, serves them, falls back to Noyau's logo and keeps uploads in the project", async () => {
  const env = await setup();
  try {
    const book = "/api/projects/p1/playbooks/form/youtube-channel";
    const listed = await env.call("GET", `${book}/sources`);
    assert.deepEqual(listed.body.images.map((image) => image.path), ["brand/mark.svg"], "only images inside the project folder");
    const svg = await fetch(`${env.base}${book}/source?path=brand/mark.svg`);
    assert.equal(svg.status, 200);
    assert.match(svg.headers.get("content-security-policy") || "", /sandbox/);
    assert.equal((await fetch(`${env.base}${book}/source?path=docs/brand/logo-dark.svg`)).status, 200, "the default falls back to Noyau's logo");
    assert.equal((await fetch(`${env.base}${book}/source?path=../outside.png`)).status, 404);
    assert.equal((await fetch(`${env.base}${book}/source?path=brand/missing.png`)).status, 404);
    assert.equal((await fetch(`${env.base}/api/projects/p1/playbooks/form/demo/source?path=brand/mark.svg`)).status, 404, "only a playbook with a form");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
    const uploaded = await env.call("POST", `${book}/source`, { name: "My Logo.png", mime: "image/png", data: png.toString("base64") });
    assert.match(uploaded.body.path, /^\.noyau\/social\/source\/my-logo-[0-9a-f]{8}\.png$/);
    assert.deepEqual(await fs.readFile(path.join(env.repo, uploaded.body.path)), png);
    assert.equal((await env.call("POST", `${book}/source`, { name: "x.gif", mime: "image/gif", data: "R0lG" })).status, 400);
    assert.equal((await env.call("POST", `${book}/source`, { name: "x.png", mime: "image/png", data: png.toString("base64") }, { "x-test-profile": "bob" })).status, 403);
  } finally { await env.close(); }
});

test("the form offers the project's finished avatars and banners and generates three banner variants at the network's size", async () => {
  const env = await setup();
  try {
    const book = "/api/projects/p1/playbooks/form/youtube-channel";
    await fs.mkdir(path.join(env.repo, ".noyau", "social", "x"), { recursive: true });
    await sharp({ create: { width: 400, height: 400, channels: 3, background: "#123456" } }).png().toFile(path.join(env.repo, ".noyau", "social", "x", "x-avatar.png"));
    await sharp({ create: { width: 1500, height: 500, channels: 3, background: "#123456" } }).png().toFile(path.join(env.repo, ".noyau", "social", "x", "x-banner.png"));
    await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#123456" } }).jpeg().toFile(path.join(env.repo, ".noyau", "social", "x", "x-profile-preview.jpg"));
    const assets = (await env.call("GET", `${book}/assets`)).body.assets;
    assert.deepEqual(assets.map((item) => [item.kind, item.path, item.network]), [["avatar", ".noyau/social/x/x-avatar.png", "x"], ["banner", ".noyau/social/x/x-banner.png", "x"]]);
    const values = { brand: "Rockets", bio: "Rockets for everyone. More text.", avatar: "brand/mark.svg" };
    const generated = await env.call("POST", `${book}/generate`, { kind: "banner", seed: 3, values });
    assert.equal(generated.status, 200);
    assert.deepEqual(generated.body.images.map((image) => [image.path, image.width, image.height]), [1, 2, 3].map((n) => [`.noyau/social/generated/youtube-banner-${n}-3.png`, 2560, 1440]));
    const meta = await sharp(path.join(env.repo, generated.body.images[0].path)).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["png", 2560, 1440]);
    assert.equal((await fetch(`${env.base}${book}/source?path=${generated.body.images[1].path}`)).status, 200, "served like any source");
    assert.equal((await env.call("POST", `${book}/generate`, { kind: "banner", values: { ...values, brand: "" } })).body.fields.brand !== undefined, true);
    assert.equal((await env.call("POST", `${book}/generate`, { kind: "avatar", values }, { "x-test-profile": "bob" })).status, 403);
  } finally { await env.close(); }
});

test("a project without a folder keeps uploads and generated images in its shared files, and its agents can fetch them", async () => {
  const env = await setup();
  try {
    Object.assign(env.project, { rootPath: null });
    const book = "/api/projects/p1/playbooks/form/youtube-channel";
    const png = await sharp({ create: { width: 300, height: 300, channels: 4, background: "#cc3366" } }).png().toBuffer();
    const fallback = (await env.call("GET", book)).body;
    assert.deepEqual(fallback.proposal, { avatar: "docs/brand/logo-dark.svg", isNoyauLogo: true }, "Noyau's logo only when the project has none");

    const uploaded = (await env.call("POST", `${book}/source`, { name: "Logo.png", mime: "image/png", data: png.toString("base64") })).body.path;
    assert.match(uploaded, /^\.noyau\/files\/logo-[0-9a-f]{8}\.png$/);
    assert.deepEqual((await env.call("GET", book)).body.proposal, { avatar: uploaded, isNoyauLogo: false }, "a logo in the shared files is the default");

    const values = { brand: "Rockets", bio: "Rockets for everyone.", avatar: uploaded };
    for (const kind of ["avatar", "banner"]) {
      const reply = await env.call("POST", `${book}/generate`, { kind, seed: 1, values });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual(reply.body.images.map((image) => image.path), [1, 2, 3].map((n) => `.noyau/files/youtube-${kind}-${n}-1.png`));
      assert.equal((await fetch(`${env.base}${book}/source?path=${reply.body.images[0].path}`)).status, 200);
    }
    const again = (await env.call("POST", `${book}/generate`, { kind: "avatar", seed: 1, values })).body.images[0].path;
    assert.equal(again, ".noyau/files/youtube-avatar-1-1_1.png", "nothing already there is overwritten");
    const stored = await env.files.listWithFolders("p1");
    assert.deepEqual(new Set(stored.files.map((file) => file.folder)), new Set(["Brand images"]));

    const { run } = (await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "youtube-channel", inputs: { ...values, email: "team@example.com", avatar: again } })).body;
    // Later drafts push older ones out, never the image a run uses.
    for (let seed = 2; seed < 6; seed += 1) await env.call("POST", `${book}/generate`, { kind: "avatar", seed, values });
    const left = (await env.files.list("p1")).map((file) => file.name).filter((name) => name.startsWith("youtube-avatar-"));
    assert.ok(left.includes("youtube-avatar-1-1_1.png"));
    assert.equal(left.length, 10, "nine drafts and the one in use");

    const agent = { "x-test-agent": "s1", "x-noyau-caller": "s1" };
    const fetched = await env.call("GET", `/api/agent/playbooks/${run.id}/images/avatar`, undefined, agent);
    assert.equal(fetched.body.name, "youtube-avatar-1-1_1.png");
    assert.deepEqual(Buffer.from(fetched.body.data, "base64"), await fs.readFile(await env.files.getFilePath("p1", fetched.body.name)));
    assert.equal((await env.call("GET", `/api/agent/playbooks/${run.id}/images/banner`, undefined, agent)).status, 404, "no banner picked");
    assert.equal((await env.call("GET", `/api/agent/playbooks/${run.id}/images/avatar`, undefined, { "x-test-agent": "s2", "x-noyau-caller": "s2" })).status, 404, "another project's agent");
  } finally { await env.close(); }
});

test("the default avatar is the project's own logo: chosen, then in its folders, and an old Noyau default gives way", async () => {
  const env = await setup();
  try {
    const book = "/api/projects/p1/playbooks/form/youtube-channel";
    const proposal = async () => (await env.call("GET", book)).body;
    const agentDir = path.join(env.dir, "agent");
    await fs.mkdir(path.join(agentDir, "web", "assets"), { recursive: true });
    const image = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#336699" } }).png().toBuffer();
    await fs.writeFile(path.join(agentDir, "web", "assets", "icon-foreground.png"), image);
    await fs.writeFile(path.join(agentDir, "logo.png"), image);
    // A run answered while the project had no logo.
    Object.assign(env.project, { rootPath: null });
    await env.call("POST", "/api/projects/p1/playbooks", { playbookId: "youtube-channel", inputs: { brand: "Rockets", email: "team@example.com", avatar: "docs/brand/logo-dark.svg" } });
    env.project.agentRoots = [agentDir];
    assert.equal((await proposal()).values.avatar, "logo.png", "found in the folder its agents work in");
    env.project.logo = { file: path.join(agentDir, "web", "assets", "icon-foreground.png"), roots: [agentDir] };
    const chosen = await proposal();
    assert.deepEqual([chosen.values.avatar, chosen.proposal.isNoyauLogo], ["web/assets/icon-foreground.png", false]);
    assert.equal((await env.call("POST", `${book}/generate`, { kind: "banner", values: { brand: "Rockets", avatar: chosen.values.avatar } })).status, 200);
    // The chosen logo may live outside every folder of the project.
    env.project.agentRoots = [];
    assert.equal((await proposal()).values.avatar, ".noyau/logo/icon-foreground.png");
    assert.equal((await fetch(`${env.base}${book}/source?path=.noyau/logo/icon-foreground.png`)).status, 200);
    assert.equal((await fetch(`${env.base}${book}/source?path=.noyau/logo/logo.png`)).status, 404, "only the chosen file");
    // A link out of the project is neither served nor drawn.
    env.project.agentRoots = [path.join(env.dir, "linked")];
    await fs.mkdir(env.project.agentRoots[0]);
    await fs.symlink(path.join(agentDir, "logo.png"), path.join(env.project.agentRoots[0], "mark.png"));
    assert.notEqual((await fetch(`${env.base}${book}/source?path=mark.png`)).status, 200);
    assert.equal((await env.call("POST", `${book}/generate`, { kind: "banner", values: { brand: "Rockets", avatar: "mark.png" } })).status, 400);
  } finally { await env.close(); }
});

const failure = (statusCode) => Object.assign(new Error("No AI account with quota is available."), { statusCode });
const YOUTUBE = "/api/projects/p1/playbooks/form/youtube-channel";

test("the bio is written in the form's language within the network's limit, by the owner only", async () => {
  const asked = [];
  const env = await setup({ writer: { rewriteBio: async (input) => { asked.push(input); return { bio: "Une bio." }; } } });
  try {
    const written = await env.call("POST", `${YOUTUBE}/bio`, { brand: "Acme", bio: "Old", language: "fr", instruction: "plus drôle", tone: "bold" });
    assert.deepEqual([written.status, written.body], [200, { bio: "Une bio." }]);
    // YouTube takes 1,000 characters, the form's field 500.
    assert.deepEqual([asked[0].language, asked[0].max, asked[0].network, asked[0].instruction, asked[0].tone, asked[0].profileId], ["fr", 500, "YouTube", "plus drôle", "bold", "me"]);
    await env.call("POST", `${YOUTUBE}/bio`, { brand: "Acme", language: "xx", tone: "rude" });
    assert.deepEqual([asked[1].language, asked[1].tone], ["en", "friendly"]);
    assert.equal((await env.call("POST", `${YOUTUBE}/bio`, {}, { "x-test-profile": "bob" })).status, 403);
    assert.equal(asked.length, 2);
  } finally { await env.close(); }
});

test("an instruction for generated images goes through the AI, and its refusal leaves the template usable", async () => {
  const asked = [];
  let fails = false;
  const writer = { design: async (input) => { if (fails) throw failure(429); asked.push(input); return { overrides: { accent: "#ff0000" }, tagline: "Une ligne", picture: "a rocket" }; } };
  const imageAi = { available: async () => false };
  const env = await setup({ writer, imageAi });
  try {
    const values = { brand: "Acme", bio: "The command center.", avatar: "brand/mark.svg", language: "fr" };
    const plain = await env.call("POST", `${YOUTUBE}/generate`, { kind: "banner", values });
    assert.deepEqual([plain.status, asked.length, plain.body.tagline, plain.body.picture], [200, 0, "", ""]);
    const told = await env.call("POST", `${YOUTUBE}/generate`, { kind: "banner", values, instruction: "  rouge,\n avec une fusée " });
    assert.deepEqual([told.status, asked[0].instruction, asked[0].language, told.body.tagline, told.body.picture, told.body.pictureAvailable], [200, "rouge, avec une fusée", "fr", "Une ligne", "a rocket", false]);
    await env.call("POST", `${YOUTUBE}/generate`, { kind: "banner", values, translate: true });
    assert.equal(asked.length, 2, "a new language alone asks for the tagline");
    assert.equal((await env.call("POST", `${YOUTUBE}/picture`, { kind: "banner", values, picture: "a rocket" })).status, 503);
    fails = true;
    assert.equal((await env.call("POST", `${YOUTUBE}/generate`, { kind: "banner", values, instruction: "red" })).status, 429);
    const kept = await env.call("POST", `${YOUTUBE}/generate`, { kind: "banner", values, translate: true });
    assert.deepEqual([kept.status, kept.body.textKept, kept.body.images.length], [200, 429, 3]);
  } finally { await env.close(); }
});

test("a new AI picture is drawn behind the template once its job is done", async () => {
  const pixel = await sharp({ create: { width: 32, height: 16, channels: 3, background: "#00f" } }).jpeg().toBuffer();
  let status = { status: "running" };
  const submitted = [];
  const env = await setup({ writer: {}, imageAi: { available: async () => true, submit: async (job) => { submitted.push(job); return "ai-1"; }, result: async () => status } });
  try {
    const body = { kind: "banner", seed: 2, values: { brand: "Acme", bio: "Hi.", avatar: "brand/mark.svg" }, picture: "a rocket" };
    assert.deepEqual((await env.call("POST", `${YOUTUBE}/picture`, body)).body, { job: "ai-1" });
    assert.match(submitted[0].prompt, /No text, no letters, no logo\. Subject: a rocket$/);
    assert.deepEqual((await env.call("POST", `${YOUTUBE}/picture/ai-1`, body)).body, { pending: true });
    status = { status: "done", backdrop: `data:image/jpeg;base64,${pixel.toString("base64")}` };
    const made = await env.call("POST", `${YOUTUBE}/picture/ai-1`, body);
    assert.deepEqual([made.status, made.body.images.length, made.body.seed], [200, 3, 2]);
    status = { status: "failed" };
    assert.equal((await env.call("POST", `${YOUTUBE}/picture/ai-1`, body)).status, 502);
    assert.equal((await env.call("POST", `${YOUTUBE}/picture`, body, { "x-test-profile": "bob" })).status, 403);
  } finally { await env.close(); }
});
