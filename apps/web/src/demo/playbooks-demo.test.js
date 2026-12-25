// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createPlaybooksDemo } from "./playbooks-demo.js";

const appStore = JSON.parse(fs.readFileSync(new URL("../../../../playbooks/app-store.json", import.meta.url), "utf8"));

test("demo playbooks follow the shared plan: quiz trims steps, access and steps move the counter", () => {
  const route = createPlaybooksDemo({ books: [appStore], now: () => 1_000 });
  const [card] = route("GET", "/api/playbooks").playbooks;
  assert.equal(card.id, "app-store");
  const { run } = route("POST", "/api/projects/atlas/playbooks", { playbookId: "app-store" });
  assert.equal(route("POST", "/api/projects/atlas/playbooks", { playbookId: "app-store" }).resumed, true);
  assert.equal(run.quizAt, null);
  assert.deepEqual(run.prerequisites.filter((item) => item.met).map((item) => item.id), ["app", "legal-pages"]);
  const free = route("PATCH", `/api/projects/atlas/playbooks/${run.id}`, { settings: { billing: "none" } });
  assert.ok(free.steps.length < run.steps.length && free.hidden > 0);
  assert.ok(free.founder.total < run.founder.total);
  assert.ok(!free.steps.some((step) => step.id === "iap-key"));
  const before = free.founder.left;
  const access = route("POST", `/api/projects/atlas/playbooks/${run.id}/access/asc`, { values: { ASC_KEY_ID: "x" } });
  assert.equal(access.result.ok, true);
  assert.equal(access.run.founder.left, before - 1);
  assert.equal(access.run.steps.find((step) => step.id === "asc-key").state, "done");
  const todo = route("GET", "/api/projects/atlas/todo-founder").items;
  assert.ok(todo.length > 0 && !todo.some((item) => item.id === "asc"));
  // Replaying the quiz keeps the progress of steps that come back.
  const both = route("PATCH", `/api/projects/atlas/playbooks/${run.id}`, { settings: { billing: "store" } });
  assert.equal(both.steps.find((step) => step.id === "asc-key").state, "done");
  assert.equal(route("DELETE", `/api/projects/atlas/playbooks/${run.id}`, {}).ok, true);
  assert.equal(route("GET", "/api/projects/atlas/playbooks").runs.length, 0);
});

test("demo review queue: edit keeps a revision, comments and decisions leave the founder's list", () => {
  const route = createPlaybooksDemo({ books: [appStore], now: () => 10_000_000 });
  const { items } = route("GET", "/api/projects/atlas/reviews");
  assert.deepEqual(items.map((item) => item.status), ["pending", "pending", "approved"]);
  assert.equal(route("GET", "/api/projects/atlas/todo-founder").items.filter((item) => item.kind === "review").length, 2);
  const edited = route("PATCH", "/api/projects/atlas/reviews/rv-demo-news", { text: "Bonjour !" });
  assert.equal(edited.text, "Bonjour !");
  assert.equal(edited.revisions.length, 1);
  assert.equal(route("POST", "/api/projects/atlas/reviews/rv-demo-news/comments", { text: "Ajoute le lien" }).comments.length, 1);
  assert.throws(() => route("POST", "/api/projects/atlas/reviews/rv-demo-news/comments", { text: " " }), /vide/);
  assert.equal(route("POST", "/api/projects/atlas/reviews/rv-demo-news/decision", { decision: "approve" }).status, "approved");
  assert.throws(() => route("POST", "/api/projects/atlas/reviews/rv-demo-news/decision", { decision: "reject" }), /already been decided/);
  assert.equal(route("GET", "/api/projects/atlas/todo-founder").items.filter((item) => item.kind === "review").length, 1);
});

test("demo brand account form: proposal from the project, server-side checks, answers reused by the next network", () => {
  const instagram = JSON.parse(fs.readFileSync(new URL("../../../../playbooks/instagram-account.json", import.meta.url), "utf8"));
  const x = JSON.parse(fs.readFileSync(new URL("../../../../playbooks/x-account.json", import.meta.url), "utf8"));
  const route = createPlaybooksDemo({ books: [instagram, x], now: () => 1_000, project: () => ({ name: "Atlas", description: "Maps for hikers." }) });
  const form = route("GET", "/api/projects/atlas/playbooks/form/instagram-account?lang=en");
  assert.equal(form.values.brand, "Atlas");
  assert.equal(form.values.bio, "Maps for hikers.");
  assert.equal(form.values.email, "");
  assert.equal(form.vaultName, "INSTAGRAM_ATLAS");
  assert.equal(form.from, null);
  assert.throws(() => route("POST", "/api/projects/atlas/playbooks", { playbookId: "instagram-account", inputs: form.values }), (error) => error.body.fields.email === "E-mail for the account is required.");
  const { run } = route("POST", "/api/projects/atlas/playbooks", { playbookId: "instagram-account", inputs: { ...form.values, email: "hello@atlas.example", password: "" } });
  assert.ok(run);
  const next = route("GET", "/api/projects/atlas/playbooks/form/x-account");
  assert.equal(next.values.email, "hello@atlas.example");
  assert.equal(next.vaultName, "X_ATLAS");
  assert.deepEqual(next.from, { playbookId: "instagram-account" });
  const handles = route("GET", "/api/projects/atlas/playbooks/form/x-account/handles?brand=Atlas").handles;
  assert.ok(handles.length > 0 && handles.every((item) => item.status === "unknown"));
});

test("demo avatar picker: the project's logo first, Noyau's, uploads kept for the visit and served as images", async () => {
  const x = JSON.parse(fs.readFileSync(new URL("../../../../playbooks/x-account.json", import.meta.url), "utf8"));
  const logoUrl = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;
  const route = createPlaybooksDemo({ books: [x], project: () => ({ name: "Atlas", logoUrl }) });
  const form = route("GET", "/api/projects/atlas/playbooks/form/x-account");
  assert.equal(form.values.avatar, "public/logo.svg");
  assert.deepEqual(form.proposal, { avatar: "public/logo.svg", isNoyauLogo: false });
  const base = "/api/projects/atlas/playbooks/form/x-account";
  assert.deepEqual(route("GET", `${base}/sources`).images.map((image) => image.path), ["public/logo.svg", "docs/brand/logo-dark.svg", "assets/brand/mark-mono.svg"]);
  const { path } = route("POST", `${base}/source`, { name: "Brand.png", mime: "image/png", data: btoa("png") });
  assert.match(path, /^\.noyau\/social\/source\/brand-[0-9a-f]{8}\.png$/);
  assert.equal(route("GET", `${base}/sources?search=brand-`).images.length, 1);
  assert.throws(() => route("POST", `${base}/source`, { name: "a.gif", mime: "image/gif", data: "" }), /PNG/);
  const image = route.response("GET", `${base}/source?path=${encodeURIComponent(path)}`);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(await image.text(), "png");
  assert.equal(route.response("GET", `${base}/source?path=nope.svg`).status, 404);
  assert.equal(route.response("GET", "/api/projects/atlas/files/x"), null);
});
