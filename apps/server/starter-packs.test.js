// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { packFor, starterPackRoutes, suggestKind, writeReviewRules } from "./starter-packs.js";
import { closeServer, onTeardown, removeTempDir } from "./test-support/teardown.js";

async function folder(t, files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-starter-"));
  onTeardown(t, () => removeTempDir(dir));
  for (const [name, content] of Object.entries(files)) {
    if (content === null) await fs.mkdir(path.join(dir, name), { recursive: true });
    else await fs.writeFile(path.join(dir, name), typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

test("suggestKind reads the project kind from its root", async (t) => {
  const cases = [
    [{ "package.json": { dependencies: { react: "1", vite: "1" } } }, ["node"], "web-app"],
    [{ "package.json": { dependencies: { expo: "1", react: "1" } } }, ["node"], "mobile"],
    [{ "package.json": { devDependencies: { astro: "1" } } }, ["node"], "website"],
    [{ "package.json": { dependencies: { fastify: "1" } } }, ["node"], "api"],
    [{ "package.json": { bin: "cli.js" } }, ["node"], "scripts"],
    [{ "go.mod": "module x" }, ["go"], "api"],
    [{ "pubspec.yaml": "name: x" }, [], "mobile"],
    [{ "index.html": "<p>hi</p>" }, [], "website"],
    [{ "notes.md": "# Plan" }, [], "non-code"],
  ];
  for (const [files, stacks, kind] of cases) assert.equal(await suggestKind(await folder(t, files), stacks), kind, JSON.stringify(files));
  assert.equal(await suggestKind(null), "non-code");
});

test("packFor takes the catalogue's pack and the stack's finish rules", () => {
  const index = { packs: { "web-app": { skills: ["a", "b"], preset: "auto", review: "main" } } };
  const stack = { stacks: ["node"], finishRules: { tests: true, build: true, version: false, commands: [] } };
  assert.deepEqual(packFor(index, "web-app", stack), { kind: "web-app", skills: ["a", "b"], preset: "auto", review: "main", stacks: ["node"], finishRules: stack.finishRules });
  assert.deepEqual(packFor(index, "api", stack).skills, []);
});

test("starter-pack routes propose a pack and apply only what the owner kept", async (t) => {
  const root = await folder(t, { "package.json": { scripts: { test: "node --test", build: "vite build" }, dependencies: { react: "1" } } });
  const store = new Map([["p1", { name: "P1", profileId: "owner" }]]);
  const enabled = [];
  const certified = {
    fileOf: async (id, name) => Buffer.from(`${id}/${name}`),
    catalogue: async () => ({ skills: { "brief-writer": { title: "Brief writer", description: "" }, "webapp-testing": { title: "Web app testing", description: "" } }, packs: { "web-app": { skills: ["brief-writer", "webapp-testing"], preset: "auto", review: "main" }, "non-code": { skills: ["brief-writer"], preset: "safe", review: "suggest" } } }),
    installed: async () => ({}),
    enableMany: async (scope, ids) => { enabled.push([scope, ids]); return ids.map((id) => ({ id, ok: true })); },
  };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile"), name: "Owner" }; if (request.get("x-agent")) request.agentSessionId = "s1"; next(); });
  app.use(starterPackRoutes({
    projects: { get: (id) => store.get(id), set: async (id, value) => store.set(id, value) },
    projectInput: async (body, previous) => ({ ...previous, ...body }),
    projectPayload: (id, project) => ({ id, ...project }),
    assertProjectOwned: (profileId, id) => { if (store.get(id)?.profileId !== profileId) throw Object.assign(new Error("Project not found."), { statusCode: 404 }); },
    forbidden: (message) => Object.assign(new Error(message), { statusCode: 403 }),
    projectRoot: () => root,
    certified,
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  onTeardown(t, () => closeServer(server));
  const call = (method, url, { body, profile = "owner", agent = false } = {}) => fetch(`http://127.0.0.1:${server.address().port}${url}`, {
    method, headers: { "content-type": "application/json", "x-profile": profile, ...(agent ? { "x-agent": "1" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });

  const offer = await (await call("GET", "/api/starter-packs")).json();
  assert.deepEqual(offer.packs["web-app"].skills, ["brief-writer", "webapp-testing"]);
  assert.deepEqual(offer.skills.map((skill) => skill.id).sort(), ["brief-writer", "webapp-testing"]);

  const proposal = await (await call("GET", "/api/projects/p1/starter-pack")).json();
  assert.equal(proposal.suggested, "web-app");
  assert.deepEqual(proposal.pack.skills, ["brief-writer", "webapp-testing"]);
  assert.deepEqual(proposal.pack.finishRules, { tests: true, build: true, version: false, commands: [] });
  assert.equal((await (await call("GET", "/api/projects/p1/starter-pack?kind=non-code")).json()).pack.preset, "safe");
  assert.equal((await call("GET", "/api/projects/p1/starter-pack", { profile: "bob" })).status, 404);
  assert.equal((await call("POST", "/api/projects/p1/starter-pack", { agent: true, body: { preset: "free" } })).status, 403);

  const applied = await (await call("POST", "/api/projects/p1/starter-pack", { body: { skills: ["webapp-testing"], preset: "auto", review: "main", rules: true } })).json();
  assert.deepEqual(applied.applied.sort(), ["finishRules", "permissionPreset", "taskReview"]);
  assert.deepEqual(enabled, [["project:p1", ["webapp-testing"]]]);
  assert.deepEqual(store.get("p1").taskReview, { mode: "main" });
  assert.equal(store.get("p1").finishRules.build, true);

  assert.equal(proposal.hasReviewRules, false);
  const withRules = await (await call("POST", "/api/projects/p1/starter-pack", { body: { reviewRules: true } })).json();
  assert.deepEqual(withRules.results, [{ id: "REVIEW.md", ok: true, state: "written" }]);
  assert.equal(await fs.readFile(path.join(root, "REVIEW.md"), "utf8"), "review-rules/REVIEW.md");
  assert.equal((await (await call("GET", "/api/projects/p1/starter-pack")).json()).hasReviewRules, true);

  // Nothing kept: nothing changes.
  const before = store.get("p1");
  assert.deepEqual((await (await call("POST", "/api/projects/p1/starter-pack", { body: { skills: [] } })).json()).applied, []);
  assert.equal(store.get("p1"), before);
});

test("writeReviewRules never replaces a file nor follows a link", async (t) => {
  const certified = { fileOf: async () => Buffer.from("template") };
  const own = await folder(t, { "REVIEW.md": "mine" });
  assert.equal(await writeReviewRules(own, certified), "kept");
  assert.equal(await fs.readFile(path.join(own, "REVIEW.md"), "utf8"), "mine");
  const linked = await folder(t, {});
  await fs.symlink(path.join(linked, "elsewhere"), path.join(linked, "REVIEW.md"));
  assert.equal(await writeReviewRules(linked, certified), "kept");
  await assert.rejects(fs.access(path.join(linked, "elsewhere")));
  assert.equal(await writeReviewRules(null, certified), "no-folder");
});
