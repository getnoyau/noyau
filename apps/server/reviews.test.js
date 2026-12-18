// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { PlaybookService } from "./playbooks.js";
import { agentReviewRoutes, reviewRoutes } from "./review-routes.js";
import { openComments, ReviewService } from "./reviews.js";
import { formatReview, parseFlags, reviewBody } from "../../scripts/noyau-playbook.mjs";
import { closeServer, onTeardown, removeTempDir } from "./test-support/teardown.js";

const t = (fr) => ({ fr, en: fr });
const BOOK = {
  id: "videos", title: t("Vidéos"), category: "content",
  steps: [
    { id: "script", kind: "auto", title: t("Script") },
    { id: "post", kind: "auto", gate: "approve", needs: ["script"], title: t("Publier la vidéo") },
    { id: "after", kind: "auto", needs: ["post"], title: t("Mesurer") },
  ],
};

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reviews-"));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

test("review service: submit, edit with revisions, comments, applied and decision", async (t) => {
  const dir = await tempDir(t);
  let clock = 1000;
  const reviews = new ReviewService({ file: path.join(dir, "reviews.json"), now: () => (clock += 1) });
  await reviews.load();
  await assert.rejects(reviews.submit("p1", { title: "" }), /Title required/);
  await assert.rejects(reviews.submit("p1", { title: "Vidéo", kind: "video" }), /A media item .* is required for this type/);
  await assert.rejects(reviews.submit("p1", { title: "Vidéo", kind: "image", media: { file: "../x.png" } }), /without a folder path/);
  await assert.rejects(reviews.submit("p1", { title: "Vidéo", kind: "image", media: { url: "http://x.test/a.png" } }), /https/);
  const item = await reviews.submit("p1", { title: "Post 1", text: "Bonjour", caption: "#noyau", kind: "image", media: { file: "cover.png" }, scheduledAt: "2026-12-05T10:00:00Z" }, { agentId: "a1", name: "Vidéos" });
  assert.equal(item.status, "pending");
  assert.equal(item.scheduledAt, Date.parse("2026-12-05T10:00:00Z"));
  assert.deepEqual(item.createdBy, { agentId: "a1", name: "Vidéos" });
  const edited = await reviews.edit("p1", item.id, { text: "Bonjour à tous" }, "Alex");
  assert.equal(edited.text, "Bonjour à tous");
  assert.deepEqual(edited.revisions.map((entry) => [entry.text, entry.by]), [["Bonjour", "Alex"]]);
  assert.equal((await reviews.edit("p1", item.id, { title: "Post 1 bis" })).revisions.length, 1, "a title change keeps no text revision");
  const { comment } = await reviews.comment("p1", item.id, "Plus court", { kind: "founder", name: "Alex" });
  await reviews.comment("p1", item.id, "Et la date ?", { kind: "founder" });
  await assert.rejects(reviews.comment("p1", item.id, "  "), /vide/);
  assert.equal(openComments(reviews.get("p1", item.id)).length, 2);
  await reviews.applied("p1", item.id, [comment.id]);
  assert.deepEqual(openComments(reviews.get("p1", item.id)).map((entry) => entry.text), ["Et la date ?"]);
  await reviews.applied("p1", item.id);
  assert.equal(openComments(reviews.get("p1", item.id)).length, 0);
  assert.throws(() => reviews.get("p2", item.id), /Item not found/, "another project never sees it");
  assert.deepEqual(reviews.pending("p1").map((entry) => entry.id), [item.id]);
  await assert.rejects(reviews.decide("p1", item.id, "maybe"), /Expected decision: approve or reject/);
  const rejected = await reviews.decide("p1", item.id, "reject", { note: "Refaire l'accroche" });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.comments.at(-1).text, "Refaire l'accroche");
  await assert.rejects(reviews.decide("p1", item.id, "approve"), /This item has already been decided/);
  await assert.rejects(reviews.edit("p1", item.id, { text: "x" }), /This item has already been decided/);
  // Resubmitting the same id reopens it with a new revision; once approved it is closed for good.
  const again = await reviews.submit("p1", { id: item.id, text: "Nouvelle accroche" }, { name: "Vidéos" });
  assert.equal(again.status, "pending");
  assert.equal(again.revisions.at(-1).by, "Vidéos");
  await reviews.decide("p1", item.id, "approve");
  await assert.rejects(reviews.submit("p1", { id: item.id, text: "x" }), /Already approved: submit a new item/);
  const reloaded = new ReviewService({ file: path.join(dir, "reviews.json") });
  await reloaded.load();
  assert.equal(reloaded.get("p1", item.id).status, "approved", "the queue survives a restart");
});

test("review service: the same run step reopens its item instead of duplicating it", async (t) => {
  const dir = await tempDir(t);
  const reviews = new ReviewService({ file: path.join(dir, "reviews.json") });
  const first = await reviews.submit("p1", { title: "Vidéo 1", runId: "r1", stepId: "post" });
  const second = await reviews.submit("p1", { title: "Vidéo 1 v2", text: "v2", runId: "r1", stepId: "post" });
  assert.equal(second.id, first.id);
  assert.equal(reviews.list("p1").length, 1);
  await reviews.decide("p1", first.id, "approve");
  const third = await reviews.submit("p1", { title: "Vidéo 2", runId: "r1", stepId: "post" });
  assert.notEqual(third.id, first.id, "an approved item is never reopened");
});

async function setup(t) {
  const dir = await tempDir(t);
  await fs.mkdir(path.join(dir, "catalog"));
  await fs.writeFile(path.join(dir, "catalog", "videos.json"), JSON.stringify(BOOK));
  const reviews = new ReviewService({ file: path.join(dir, "reviews.json") });
  const playbooks = new PlaybookService({
    file: path.join(dir, "playbooks.json"), catalogDir: path.join(dir, "catalog"),
    deps: { project: () => ({ id: "p1", name: "P" }), vaultNames: async () => ({ entries: [] }), pendingReviews: (id) => reviews.pending(id) },
  });
  await playbooks.load();
  const told = [];
  const owners = { p1: "me" };
  const sessions = { s1: { projectId: "p1", name: "Vidéos" }, s2: { projectId: "p2", name: "Autre" } };
  const failWith = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }); };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-test-profile") || "me", name: "Alex" };
    if (request.get("x-test-agent")) request.agentSessionId = request.get("x-test-agent");
    next();
  });
  app.use("/api/agent/reviews", agentReviewRoutes({
    reviews,
    callerProject: (request) => {
      const id = request.get("x-noyau-caller");
      if (request.agentSessionId !== id || !sessions[id]) failWith("Agent appelant inconnu.", 403);
      return { projectId: sessions[id].projectId, agentId: id, name: sessions[id].name };
    },
    linkStep: ({ projectId, runId, stepId }) => playbooks.setStep(projectId, runId, stepId, { state: "waiting", by: "agent" }),
  }));
  app.use("/api", reviewRoutes({
    reviews,
    readProject: (request) => (owners[request.params.id] ? request.params.id : failWith("Project not found.", 404)),
    ownerProject: (request) => (owners[request.params.id] === request.profile.id ? request.params.id : failWith("Seul le propriétaire.", 403)),
    onComment: ({ item, comment }) => told.push(`comment:${item.id}:${comment.text}`),
    onDecided: async ({ projectId, item }) => {
      if (item.runId && item.stepId) await playbooks.setStep(projectId, item.runId, item.stepId, { state: item.status === "approved" ? "done" : "doing", by: "founder" });
      told.push(`${item.status}:${item.id}`);
    },
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  onTeardown(t, () => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = {}) => {
    const response = await fetch(base + url, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { reviews, playbooks, told, call };
}

test("review routes: the agent submits for its step, the founder edits, comments and approves, the step closes", async (t) => {
  const env = await setup(t);
  const agent = { "x-test-agent": "s1", "x-noyau-caller": "s1" };
  const { run } = await env.playbooks.apply("me", "p1", "videos");
  await env.playbooks.setStep("p1", run.id, "script", { state: "done", by: "agent" });
  assert.equal((await env.call("POST", "/api/agent/reviews", { title: "Vidéo", runId: run.id, stepId: "nope" }, agent)).status, 404, "an unknown step is refused");
  const submitted = await env.call("POST", "/api/agent/reviews", { title: "Vidéo du lundi", kind: "video", media: { file: "lundi.mp4" }, caption: "Lundi", runId: run.id, stepId: "post" }, agent);
  assert.equal(submitted.status, 200);
  const id = submitted.body.id;
  assert.equal(env.playbooks.view(env.playbooks.owned("p1", run.id)).steps.find((step) => step.id === "post").state, "waiting");
  const items = await env.playbooks.founderTodo("p1");
  assert.deepEqual(items.map((item) => `${item.kind}:${item.id}`), [`review:${id}`], "the waiting step shows once, as its review");
  assert.equal(items[0].blocking, 1);
  // Founder side: agents and other profiles cannot decide.
  assert.equal((await env.call("POST", `/api/projects/p1/reviews/${id}/decision`, { decision: "approve" }, agent)).status, 403);
  assert.equal((await env.call("POST", `/api/projects/p1/reviews/${id}/decision`, { decision: "approve" }, { "x-test-profile": "bob" })).status, 403);
  assert.equal((await env.call("POST", `/api/agent/reviews/${id}/decision`, { decision: "approve" }, agent)).status, 404);
  assert.equal((await env.call("PATCH", `/api/projects/p1/reviews/${id}`, { caption: "Lundi matin" })).body.caption, "Lundi matin");
  assert.equal((await env.call("POST", `/api/projects/p1/reviews/${id}/comments`, { text: "Couper l'intro" })).status, 201);
  assert.deepEqual(env.told, [`comment:${id}:Couper l'intro`]);
  const read = (await env.call("GET", "/api/agent/reviews?status=pending", null, agent)).body.items;
  assert.equal(read[0].comments[0].text, "Couper l'intro");
  assert.equal((await env.call("GET", "/api/agent/reviews", null, { "x-test-agent": "s2", "x-noyau-caller": "s2" })).body.items.length, 0, "another project's agent sees nothing");
  const applied = await env.call("POST", `/api/agent/reviews/${id}/applied`, {}, agent);
  assert.ok(applied.body.comments[0].appliedAt);
  const approved = await env.call("POST", `/api/projects/p1/reviews/${id}/decision`, { decision: "approve" });
  assert.equal(approved.body.status, "approved");
  assert.equal(env.playbooks.view(env.playbooks.owned("p1", run.id)).steps.find((step) => step.id === "post").state, "done");
  assert.deepEqual(await env.playbooks.founderTodo("p1"), []);
  assert.equal((await env.call("GET", "/api/projects/p1/reviews?status=approved")).body.items.length, 1);
  assert.equal((await env.call("GET", "/api/projects/p9/reviews")).status, 404);
});

test("review routes: a refusal sends the step back to the agent, which resubmits", async (t) => {
  const env = await setup(t);
  const agent = { "x-test-agent": "s1", "x-noyau-caller": "s1" };
  const { run } = await env.playbooks.apply("me", "p1", "videos");
  const id = (await env.call("POST", "/api/agent/reviews", { title: "Vidéo", text: "v1", runId: run.id, stepId: "post" }, agent)).body.id;
  const rejected = await env.call("POST", `/api/projects/p1/reviews/${id}/decision`, { decision: "reject", note: "Trop long" });
  assert.equal(rejected.body.status, "rejected");
  assert.equal(env.playbooks.view(env.playbooks.owned("p1", run.id)).steps.find((step) => step.id === "post").state, "doing");
  const again = await env.call("POST", "/api/agent/reviews", { id, text: "v2" }, agent);
  assert.equal(again.body.status, "pending");
  assert.equal(again.body.revisions.at(-1).text, "v1");
  assert.equal(env.playbooks.view(env.playbooks.owned("p1", run.id)).steps.find((step) => step.id === "post").state, "waiting");
  // A free item (no run) also waits in the founder's list.
  await env.call("POST", "/api/agent/reviews", { title: "Newsletter" }, agent);
  assert.deepEqual((await env.playbooks.founderTodo("p1")).map((item) => item.kind), ["review", "review"]);
  await env.call("POST", `/api/projects/p1/reviews/${id}/decision`, { decision: "approve" });
  assert.equal((await env.call("POST", "/api/agent/reviews", { id, text: "v3" }, agent)).status, 409, "an approved item stays closed");
});

test("noyau-playbook review helpers: flags, body and comment listing", async () => {
  assert.throws(() => parseFlags(["--titre", "x"]), /Unknown option/);
  assert.throws(() => parseFlags(["--title"]), /missing value/);
  const flags = parseFlags(["--title", "Post", "--text-file", "post.md", "--kind", "image", "--file", "cover.png", "--run", "r1", "--step", "post", "--at", "2026-12-05T10:00:00Z"]);
  const body = await reviewBody(flags, async (file) => `contenu de ${file}`);
  assert.deepEqual(body, { title: "Post", text: "contenu de post.md", kind: "image", media: { file: "cover.png" }, scheduledAt: "2026-12-05T10:00:00Z", runId: "r1", stepId: "post" });
  await assert.rejects(reviewBody({ text: "x" }), /Pass --title/);
  assert.deepEqual(await reviewBody({ id: "rv_1", caption: "" }), { id: "rv_1", caption: "" });
  const item = { id: "rv_1", status: "pending", kind: "text", title: "Post", comments: [{ id: "c1", at: 0, author: { kind: "founder" }, text: "Plus court", appliedAt: null }, { id: "c2", at: 0, author: { kind: "founder" }, text: "Vu", appliedAt: 5 }] };
  assert.match(formatReview(item), /\[c1\].*Plus court/);
  assert.doesNotMatch(formatReview(item), /Vu/);
  assert.match(formatReview(item, { all: true }), /\[c2\].*applied : Vu/);
});
