// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TodoService, parseDocument } from "./todo-service.js";
import { BoardService } from "./board-service.js";
import { execFileSync } from "node:child_process";
import { snapshotTurn } from "./git-review.js";
import { TaskLifecycle, decorateStale, findDuplicate, gitTurnChanges, keyFromBranch, nextKeyNumber, projectPrefix, similarity, ticketBranch } from "./task-lifecycle.js";

async function fixture(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-lifecycle-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const service = new TodoService({ file: path.join(directory, "alex.md") });
  const boards = new BoardService();
  if (options.autoClose) await boards.setOptions("alex", { autoClose: options.autoClose });
  const lifecycle = new TaskLifecycle({
    lists: async () => [{ profileId: "alex", service }],
    settings: (profileId) => boards.settings(profileId),
    ...options.deps,
  });
  return { service, boards, lifecycle };
}

const task = async (service, text, links = {}, status = "todo") => (await service.add({ text, status, links })).todo;
const byId = async (service, id) => (await service.list()).todos.find((todo) => todo.id === id);

test("la similarité reconnaît une même demande formulée autrement", () => {
  assert.ok(similarity("Corriger le bouton de connexion sur mobile", "corriger bouton connexion mobile") >= 0.9);
  assert.ok(similarity("Ajouter l'export CSV des factures", "Ajouter export csv factures") >= 0.72);
  assert.ok(similarity("Ajouter l'export CSV des factures", "Refaire la page d'accueil") < 0.3);
  assert.equal(similarity("", "x"), 0);
});

test("le dédoublonnage reste dans le projet et ignore les tâches terminées", () => {
  const todos = [
    { id: "a", text: "Corriger le bouton de connexion", projectId: "p1", status: "todo" },
    { id: "b", text: "Corriger le bouton de connexion", projectId: "p2", status: "todo" },
    { id: "c", text: "Corriger le bouton de connexion", projectId: "p1", status: "done", completed: true },
  ];
  assert.equal(findDuplicate("corriger bouton connexion", todos, { projectId: "p1" }).id, "a");
  assert.equal(findDuplicate("corriger bouton connexion", todos, { projectId: "p3" }), null);
  assert.equal(findDuplicate("Refaire le logo", todos, { projectId: "p1" }), null);
});

test("une tâche ouverte sans activité depuis N jours est signalée, jamais modifiée", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const todos = [
    { id: "old", status: "todo", createdAt: "2026-11-01T00:00:00Z" },
    { id: "fresh", status: "todo", createdAt: "2026-11-01T00:00:00Z", comments: [{ createdAt: "2026-11-28T00:00:00Z" }] },
    { id: "closed", status: "done", completed: true, createdAt: "2026-01-01T00:00:00Z" },
  ];
  const [old, fresh, closed] = decorateStale(todos, { staleDays: 14, now });
  assert.equal(old.stale, true);
  assert.equal(old.idleDays, 30);
  assert.equal(fresh.stale, undefined);
  assert.equal(closed.stale, undefined);
  assert.equal(decorateStale(todos, { staleDays: 0, now })[0].stale, undefined);
});

test("clés et branches de tickets", () => {
  assert.equal(projectPrefix("Noyau"), "NOY");
  assert.equal(projectPrefix("Mon App Web"), "MAW");
  assert.equal(projectPrefix("42"), "T42");
  assert.equal(nextKeyNumber([{ key: "NOY-3" }, { key: "NOY-12" }, { key: "ABC-40" }], "NOY"), 13);
  assert.equal(ticketBranch("NOY-12", "Corriger l'écran de connexion"), "NOY-12-corriger-l-ecran-de-connexion");
  assert.equal(keyFromBranch("agent/noy-12-fix"), "NOY-12");
  assert.equal(keyFromBranch("main"), null);
});

test("les liens de cycle de vie survivent à l'écriture Markdown", async (t) => {
  const { service } = await fixture(t);
  const created = await task(service, "Corriger le bouton", { sessionId: "s-1", branch: "NOY-1-corriger", key: "noy-1", type: "bug", pr: { number: 7, url: "https://github.com/o/r/pull/7", state: "open", provider: "github" }, commit: "ABCDEF1" });
  const raw = await service.readRaw();
  const reread = parseDocument(raw.content ?? raw).tasks[0];
  for (const todo of [created, reread]) {
    assert.equal(todo.sessionId, "s-1");
    assert.equal(todo.branch, "NOY-1-corriger");
    assert.equal(todo.key, "NOY-1");
    assert.equal(todo.type, "bug");
    assert.deepEqual(todo.pr, { number: 7, state: "OPEN", url: "https://github.com/o/r/pull/7", provider: "github" });
    assert.equal(todo.commit, "abcdef1");
  }
  // Valeurs invalides ignorées, null efface le lien.
  const cleared = (await service.update(created.id, { branch: "bad branch;rm", pr: null, type: "epic" })).todo;
  assert.equal(cleared.branch, "NOY-1-corriger");
  assert.equal(cleared.pr, undefined);
  assert.equal(cleared.type, "bug");
});

test("fin de tour : les tâches en cours de la session passent en revue avec la preuve git", async (t) => {
  const { service, lifecycle } = await fixture(t, { deps: { turnChanges: async () => ({ changed: true, files: 3, branch: "agent/fix", head: "0123456789abcdef", commits: 1 }) } });
  const mine = await task(service, "Corriger le bouton", { sessionId: "s-1" }, "doing");
  const other = await task(service, "Autre chose", { sessionId: "s-2" }, "doing");
  const unlinked = await task(service, "Sans lien", {}, "doing");
  const moved = await lifecycle.onTurnEnd("s-1");
  assert.equal(moved.length, 1);
  const after = await byId(service, mine.id);
  assert.equal(after.status, "review");
  assert.equal(after.branch, "agent/fix");
  assert.equal(after.commit, "0123456789abcdef");
  assert.match(after.comments.at(-1).text, /3 fichiers modifiés · branche agent\/fix · commit 0123456/);
  assert.equal((await byId(service, other.id)).status, "doing");
  assert.equal((await byId(service, unlinked.id)).status, "doing");
});

test("fin de tour sans modification : rien ne bouge", async (t) => {
  const { service, lifecycle } = await fixture(t, { deps: { turnChanges: async () => ({ changed: false }) } });
  const mine = await task(service, "Répondre à une question", { sessionId: "s-1" }, "doing");
  assert.deepEqual(await lifecycle.onTurnEnd("s-1"), []);
  assert.equal((await byId(service, mine.id)).status, "doing");
});

test("PR liée puis fusionnée : la tâche passe en revue puis se termine", async (t) => {
  const { service, lifecycle } = await fixture(t);
  const mine = await task(service, "Corriger le bouton", { sessionId: "s-1" }, "doing");
  await lifecycle.onPrLinked("s-1", { number: 12, url: "https://github.com/o/r/pull/12", provider: "github" });
  let after = await byId(service, mine.id);
  assert.equal(after.status, "review");
  assert.equal(after.pr.number, 12);
  await lifecycle.onPrState("s-1", 12, "MERGED");
  after = await byId(service, mine.id);
  assert.equal(after.status, "done");
  assert.equal(after.pr.state, "MERGED");
  assert.match(after.comments.at(-1).text, /fusionnée/);
});

test("autoClose désactivé : la fusion ne fait qu'une proposition", async (t) => {
  const { service, lifecycle } = await fixture(t, { autoClose: "off" });
  const mine = await task(service, "Corriger le bouton", { sessionId: "s-1", pr: { number: 3 } }, "review");
  await lifecycle.onPrState("s-1", 3, "MERGED");
  const after = await byId(service, mine.id);
  assert.equal(after.status, "review");
  assert.equal(after.proposal.kind, "done");
  // Valider la proposition (passage en terminé) l'efface.
  assert.equal((await service.update(mine.id, { status: "done" })).todo.proposal, undefined);
});

test("PR fermée sans fusion : la tâche reste ouverte", async (t) => {
  const { service, lifecycle } = await fixture(t);
  const mine = await task(service, "Corriger le bouton", { sessionId: "s-1", pr: { number: 4 } }, "review");
  await lifecycle.onPrState("s-1", 4, "CLOSED");
  const after = await byId(service, mine.id);
  assert.equal(after.status, "review");
  assert.equal(after.pr.state, "CLOSED");
});

test("passe périodique : PR fusionnée, PR trouvée sur la branche d'un ticket, commit livré", async (t) => {
  const calls = [];
  const { service, lifecycle } = await fixture(t, {
    deps: {
      prState: async ({ pr }) => (pr.number === 1 ? "MERGED" : "OPEN"),
      prForBranch: async ({ branch }) => (branch === "NOY-2-ticket" ? { number: 9, state: "OPEN", url: "https://github.com/o/r/pull/9" } : null),
      landed: async ({ commit }) => { calls.push(commit); return commit === "aaaaaaa"; },
    },
  });
  const merged = await task(service, "PR fusionnée", { pr: { number: 1 } }, "review");
  const open = await task(service, "PR ouverte", { pr: { number: 2 } }, "review");
  const ticket = await task(service, "Ticket", { key: "NOY-2", branch: "NOY-2-ticket" }, "doing");
  const landed = await task(service, "Commit livré", { commit: "aaaaaaa" }, "review");
  const pending = await task(service, "Commit en attente", { commit: "bbbbbbb" }, "review");
  const plain = await task(service, "Tâche simple sans lien");
  await lifecycle.reconcile();
  assert.equal((await byId(service, merged.id)).status, "done");
  assert.equal((await byId(service, open.id)).status, "review");
  const linked = await byId(service, ticket.id);
  assert.equal(linked.pr.number, 9);
  assert.equal(linked.status, "review");
  assert.equal((await byId(service, landed.id)).status, "done");
  assert.equal((await byId(service, pending.id)).status, "review");
  assert.equal((await byId(service, plain.id)).status, "todo");
  assert.deepEqual(calls.sort(), ["aaaaaaa", "bbbbbbb"]);
});

test("prise en charge : la tâche est liée à la session et passe en cours", async (t) => {
  const { service, lifecycle } = await fixture(t);
  const mine = await task(service, "Corriger le bouton");
  const result = await lifecycle.take(service, "alex", mine, "s-9", { branch: "agent/x" });
  assert.equal(result.todo.status, "doing");
  assert.equal(result.todo.sessionId, "s-9");
  assert.equal(result.todo.branch, "agent/x");
});

test("changements d'un tour lus dans git depuis l'instantané du début de tour", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-lifecycle-git-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.test" };
  const run = (...args) => execFileSync("git", args, { cwd: directory, env }).toString().trim();
  run("init", "-q", "-b", "main");
  await fs.writeFile(path.join(directory, "a.txt"), "1\n");
  run("add", ".");
  run("commit", "-qm", "init");
  assert.equal(await gitTurnChanges(directory, "s-1"), null);
  await snapshotTurn(directory, "s-1", "fix");
  assert.deepEqual(await gitTurnChanges(directory, "s-1"), { changed: false, files: 0, branch: null, head: run("rev-parse", "HEAD"), commits: 0 });
  run("switch", "-qc", "agent/fix");
  await fs.writeFile(path.join(directory, "a.txt"), "2\n");
  await fs.writeFile(path.join(directory, "b.txt"), "new\n");
  run("add", "a.txt");
  run("commit", "-qm", "fix");
  const changes = await gitTurnChanges(directory, "s-1");
  assert.equal(changes.changed, true);
  assert.equal(changes.files, 2);
  assert.equal(changes.branch, "agent/fix");
  assert.equal(changes.commits, 1);
  assert.equal(changes.head, run("rev-parse", "HEAD"));
});
