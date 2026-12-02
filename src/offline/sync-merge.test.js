// SPDX-License-Identifier: AGPL-3.0-only
// Retour en ligne quand la même note (ou tâche, ou abonnement) a changé des deux côtés : fusion, jamais de perte.
// Les notes passent par le vrai NotesService et la vraie synchro Obsidian, comme sur le serveur.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NotesService } from "../../server/notes.js";
import { NoteFiles } from "../../server/note-files.js";
import { ObsidianSync } from "../../server/obsidian-sync.js";
import { createSyncEngine, memoryStorage, NetworkError } from "./sync-engine.js";
import { calendarAdapter, calendarOperation, noteOperation, notesAdapter, storeNoteBundle, todoOperation, todosAdapter } from "./adapters.js";
import { mergeSet, mergeText } from "./text-merge.js";

const PLAN = "# Plan\n\nIntro.\n\nBêta lundi.\n\nAnnonce jeudi.\n";

test("texte : passages distincts fusionnés, même passage en conflit avec les deux côtés", () => {
  const merged = mergeText(PLAN, PLAN.replace("Intro.", "Intro de Léa."), PLAN.replace("Annonce jeudi.", "Annonce vendredi."));
  assert.equal(merged.clean, true);
  assert.equal(merged.text, "# Plan\n\nIntro de Léa.\n\nBêta lundi.\n\nAnnonce vendredi.\n");

  const clash = mergeText(PLAN, PLAN.replace("Bêta lundi.", "Bêta mardi."), PLAN.replace("Bêta lundi.", "Bêta mercredi.").replace("# Plan", "# Plan v2"));
  assert.equal(clash.clean, false);
  assert.deepEqual(clash.conflicts, [{ base: "Bêta lundi.", server: "Bêta mardi.", mine: "Bêta mercredi." }]);
  assert.equal(clash.text, "# Plan v2\n\nIntro.\n\nBêta mardi.\n\nAnnonce jeudi.\n", "passage disputé : serveur ; le reste : fusionné");
  assert.equal(mergeText(PLAN, PLAN.replace("Bêta lundi.", "Bêta mardi."), PLAN.replace("Bêta lundi.", "Bêta mercredi."), { prefer: "mine" }).text, PLAN.replace("Bêta lundi.", "Bêta mercredi."));

  assert.equal(mergeText("a\nb", "a\nb\nc", "a\nb\nc").clean, true, "même ajout des deux côtés : une seule fois");
  assert.equal(mergeText("a\nb", "a\nb\nc", "a\nb\nc").text, "a\nb\nc");
  assert.equal(mergeText("a\nb\nc", "a\nX\nb\nc", "a\nY\nb\nc").clean, false, "deux insertions au même endroit : conflit, l'ordre n'est pas deviné");
  assert.equal(mergeText("a\r\nb", "a\nb\nc", "z\nb").text, "z\nb\nc", "fins de ligne Windows comprises");
  assert.deepEqual(mergeSet(["a", "b"], ["a", "b", "c"], ["b", "d"]), ["b", "c", "d"], "étiquettes : ajouts et retraits des deux côtés");
});

// Serveur Noyau réel en mémoire : NotesService + ObsidianSync, routes /api/notes rejouées comme par Express.
async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-offline-merge-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const dir = path.join(base, "data");
  const roots = path.join(base, "coffres");
  const vault = path.join(roots, "Coffre");
  await fs.mkdir(vault, { recursive: true });
  let clock = Date.UTC(2026, 10, 29, 9);
  const now = () => (clock += 1000);
  const notes = new NotesService({ dir, now });
  await notes.load();
  const files = new NoteFiles({ dir, notes, now });
  await files.load();
  const sync = new ObsidianSync({ dir, notes, files, isAdmin: (id) => id === "alex", dataDir: dir, appRoot: path.join(base, "app"), home: path.join(base, "home"), now, log: { error() {}, warn() {} }, watch: false });
  await sync.load();
  let mtime = clock / 1000;
  const write = async (rel, text) => { const full = path.join(vault, rel); await fs.mkdir(path.dirname(full), { recursive: true }); await fs.writeFile(full, text); mtime += 10; await fs.utimes(full, mtime, mtime); };
  const read = (rel) => fs.readFile(path.join(vault, rel), "utf8");
  const calls = [];
  const network = { online: true };
  const reply = (status, body) => ({ ok: status < 400, status, body });
  const as = (profile) => async (url, { method = "GET", body } = {}) => {
    if (!network.online) throw new NetworkError();
    const data = body ? JSON.parse(body) : {};
    calls.push(`${method} ${url}`);
    const match = /^\/api\/notes(?:\/([^/?]+))?$/.exec(url);
    try {
      if (match && !match[1] && method === "POST") return reply(200, { note: await notes.create(profile, data) });
      if (match?.[1] && method === "GET") return reply(200, { note: notes.get(profile, match[1]) });
      if (match?.[1] && method === "PATCH") return reply(200, { note: await notes.update(profile, match[1], data) });
      if (match?.[1] && method === "DELETE") return reply(200, await notes.trash(profile, match[1]));
    } catch (error) {
      return reply(error.statusCode || 500, { error: error.message, ...(error.current ? { current: error.current } : {}) });
    }
    return reply(404, { error: "route" });
  };
  const device = async (profile) => {
    const engine = createSyncEngine({ storage: memoryStorage(), request: as(profile), adapters: { notes: notesAdapter() } });
    await engine.ready(profile);
    storeNoteBundle(engine, notes.offlineBundle(profile));
    return engine;
  };
  const edit = (engine, id, changes) => engine.enqueue(noteOperation(`/api/notes/${id}`, "PATCH", JSON.stringify(changes), engine));
  return { notes, sync, roots, vault, write, read, calls, network, device, edit };
}

const live = (notes) => Object.values(notes.notes.all()).filter((note) => !note.trashedAt);

test("note partagée : modifiée en direct par Léa pendant que je l'édite hors ligne → paragraphes fusionnés, sans copie", async (t) => {
  const { notes, network, device, edit } = await setup(t);
  const note = await notes.create("alex", { title: "Plan", body: PLAN, sharing: { mode: "everyone", access: "write" } });
  const phone = await device("alex");
  network.online = false;
  edit(phone, note.id, { body: PLAN.replace("Annonce jeudi.", "Annonce vendredi.") });
  edit(phone, note.id, { body: PLAN.replace("Annonce jeudi.", "Annonce vendredi, 10 h.") });
  await notes.update("lea", note.id, { body: PLAN.replace("Intro.", "Intro relue par Léa.") });
  network.online = true;
  await phone.sync();
  const after = notes.get("alex", note.id);
  assert.equal(after.body, "# Plan\n\nIntro relue par Léa.\n\nBêta lundi.\n\nAnnonce vendredi, 10 h.\n");
  assert.equal(phone.conflicts().length, 0);
  assert.equal(live(notes).length, 1, "aucune copie quand la fusion est propre");
  assert.equal(phone.pending().length, 0);
});

test("note partagée : même passage modifié des deux côtés → rien d'écrasé, copie visible, puis « garder ma version »", async (t) => {
  const { notes, network, device, edit } = await setup(t);
  const note = await notes.create("alex", { title: "Plan", body: PLAN, tags: ["lancement"], sharing: { mode: "everyone", access: "write" } });
  const phone = await device("alex");
  network.online = false;
  edit(phone, note.id, { body: PLAN.replace("Bêta lundi.", "Bêta mercredi.").replace("Annonce jeudi.", "Annonce vendredi."), tags: "lancement, urgent" });
  await notes.update("lea", note.id, { body: PLAN.replace("Bêta lundi.", "Bêta mardi.").replace("Intro.", "Intro de Léa."), tags: ["lancement", "bêta"] });
  network.online = true;
  await phone.sync();

  const original = notes.get("alex", note.id);
  assert.equal(original.body, "# Plan\n\nIntro de Léa.\n\nBêta mardi.\n\nAnnonce vendredi.\n", "le passage de Léa reste, mes passages non disputés entrent");
  assert.deepEqual(original.tags, ["lancement", "bêta", "urgent"]);
  const [conflict] = phone.conflicts();
  assert.equal(conflict.kind, "note-copy");
  assert.equal(conflict.passages, 1);
  assert.deepEqual(conflict.fields.body, { mine: "Bêta mercredi.", server: "Bêta mardi." });
  const copy = notes.get("alex", conflict.copyId);
  assert.match(copy.title, /version hors ligne/);
  assert.equal(copy.body, "# Plan\n\nIntro de Léa.\n\nBêta mercredi.\n\nAnnonce vendredi.\n", "la copie a mon passage");

  await notes.update("lea", note.id, { body: original.body.replace("Intro de Léa.", "Intro de Léa, v2.") });
  await phone.resolve(conflict.id, "mine");
  assert.equal(notes.get("alex", note.id).body, "# Plan\n\nIntro de Léa, v2.\n\nBêta mercredi.\n\nAnnonce vendredi.\n", "ma version du passage, la nouvelle intro de Léa gardée");
  assert.equal(live(notes).length, 1, "la copie part à la corbeille");
});

test("Obsidian : fichier modifié dans le coffre pendant que j'édite hors ligne → fusion, une seule réécriture, pas de boucle", async (t) => {
  const { notes, sync, roots, vault, write, read, network, device, edit, calls } = await setup(t);
  await write("Plan.md", PLAN);
  await sync.setRoots("alex", [roots]);
  const link = await sync.addLink("alex", { mode: "server", path: vault });
  assert.equal((await sync.sync("alex", link.id)).created, 1);
  const note = live(notes).find((item) => item.title === "Plan");
  const laptop = await device("alex");

  network.online = false;
  edit(laptop, note.id, { body: note.body.replace("Annonce jeudi.", "Annonce vendredi.") });
  await write("Plan.md", PLAN.replace("Intro.", "Intro revue dans Obsidian."));
  assert.equal((await sync.sync("alex", link.id)).updated, 1, "la synchro Obsidian lit le coffre pendant que je suis hors ligne");

  network.online = true;
  calls.length = 0;
  await laptop.sync();
  assert.deepEqual(calls.map((call) => call.split(" ")[0]), ["PATCH", "PATCH"], "refus 409 puis écriture fusionnée par la route des notes, comme l'éditeur");
  assert.equal(laptop.conflicts().length, 0);
  assert.equal(notes.get("alex", note.id).body.trim(), "# Plan\n\nIntro revue dans Obsidian.\n\nBêta lundi.\n\nAnnonce vendredi.");

  assert.equal((await sync.sync("alex", link.id)).pushed, 1, "la fusion repart vers le coffre une fois");
  assert.match(await read("Plan.md"), /Intro revue dans Obsidian\.\n\nBêta lundi\.\n\nAnnonce vendredi\./);
  const idle = await sync.sync("alex", link.id);
  assert.equal(idle.pushed + idle.updated + idle.created + idle.conflicts.length, 0, "aucune boucle d'écritures");
});

test("Obsidian : même passage modifié dans le coffre et hors ligne → les deux versions gardées, côté Noyau et côté coffre", async (t) => {
  const { notes, sync, roots, vault, write, read, network, device, edit } = await setup(t);
  await write("Plan.md", PLAN);
  await sync.setRoots("alex", [roots]);
  const link = await sync.addLink("alex", { mode: "server", path: vault });
  await sync.sync("alex", link.id);
  const note = live(notes).find((item) => item.title === "Plan");
  const laptop = await device("alex");

  network.online = false;
  edit(laptop, note.id, { body: note.body.replace("Bêta lundi.", "Bêta mercredi.") });
  await write("Plan.md", PLAN.replace("Bêta lundi.", "Bêta mardi (Obsidian)."));
  await sync.sync("alex", link.id);
  network.online = true;
  await laptop.sync();

  const [conflict] = laptop.conflicts();
  assert.equal(conflict.kind, "note-copy");
  assert.match(notes.get("alex", note.id).body, /Bêta mardi \(Obsidian\)\./, "la version d'Obsidian n'est pas écrasée");
  assert.match(notes.get("alex", conflict.copyId).body, /Bêta mercredi\./, "la mienne est dans la copie");
  const pushed = await sync.sync("alex", link.id);
  assert.equal(pushed.conflicts.length, 0);
  assert.match(await read("Plan.md"), /Bêta mardi \(Obsidian\)\./, "le fichier du coffre garde son texte");
  const files = await fs.readdir(vault);
  assert.ok(files.some((name) => /version hors ligne/.test(name)), "la copie apparaît aussi dans Obsidian");
  const idle = await sync.sync("alex", link.id);
  assert.equal(idle.pushed + idle.updated + idle.created + idle.conflicts.length, 0, "aucune boucle d'écritures");
});

test("tâches : fusion par champ, chaque champ non disputé passe des deux côtés", async () => {
  const server = { todos: [{ id: "t1", text: "Préparer la bêta", status: "todo", completed: false, priority: "medium", dueDate: "2026-12-01", folderId: "root" }] };
  const reply = (status, body) => ({ ok: status < 400, status, body });
  const request = async (url, { method = "GET", body } = {}) => {
    if (url === "/api/todos" && method === "GET") return reply(200, { todos: structuredClone(server.todos) });
    const todo = server.todos.find((item) => url === `/api/todos/${item.id}`);
    if (todo && method === "PATCH") { Object.assign(todo, JSON.parse(body)); return reply(200, { todo }); }
    return reply(404, {});
  };
  const engine = createSyncEngine({ storage: memoryStorage(), request, adapters: { todos: todosAdapter } });
  await engine.ready("alex");
  engine.setSnapshot("todos", { todos: structuredClone(server.todos), folders: [], columns: [] });
  engine.enqueue(todoOperation("/api/todos/t1", "PATCH", JSON.stringify({ priority: "high", dueDate: "2026-12-03" }), { view: engine.snapshot("todos"), serverView: engine.snapshot("todos") }));
  Object.assign(server.todos[0], { text: "Préparer la bêta publique", dueDate: "2026-12-02" });
  await engine.sync();
  assert.equal(server.todos[0].text, "Préparer la bêta publique", "texte changé ailleurs gardé");
  assert.equal(server.todos[0].priority, "high", "ma priorité passe");
  assert.equal(server.todos[0].dueDate, "2026-12-02", "échéance disputée : rien d'écrasé d'office");
  const [conflict] = engine.conflicts();
  assert.deepEqual(conflict.fields.dueDate, { mine: "2026-12-03", server: "2026-12-02", base: "2026-12-01" });
});

test("calendrier : abonnement renommé ici et recoloré ailleurs → fusion par champ ; même champ → conflit", async () => {
  const server = { subscriptions: [{ id: "c1", name: "Équipe", color: "blue", enabled: true }] };
  const reply = (status, body) => ({ ok: status < 400, status, body });
  const request = async (url, { method = "GET", body } = {}) => {
    if (url === "/api/calendar/subscriptions" && method === "GET") return reply(200, { subscriptions: structuredClone(server.subscriptions) });
    if (url === "/api/calendar/subscriptions/c1" && method === "PATCH") { Object.assign(server.subscriptions[0], JSON.parse(body)); return reply(200, server.subscriptions[0]); }
    return reply(404, {});
  };
  const engine = createSyncEngine({ storage: memoryStorage(), request, adapters: { calendar: calendarAdapter } });
  await engine.ready("alex");
  engine.setSnapshot("calendar", { events: [], subscriptions: structuredClone(server.subscriptions) });
  engine.enqueue(calendarOperation("/api/calendar/subscriptions/c1", "PATCH", JSON.stringify({ name: "Équipe produit" }), engine.snapshot("calendar")));
  engine.enqueue(calendarOperation("/api/calendar/subscriptions/c1", "PATCH", JSON.stringify({ enabled: false }), engine.snapshot("calendar")));
  assert.equal(engine.pending().length, 1, "les modifications successives fusionnent");
  server.subscriptions[0].color = "green";
  await engine.sync();
  assert.deepEqual(server.subscriptions[0], { id: "c1", name: "Équipe produit", color: "green", enabled: false });
  assert.equal(engine.conflicts().length, 0);

  engine.setSnapshot("calendar", { events: [], subscriptions: structuredClone(server.subscriptions) });
  engine.enqueue(calendarOperation("/api/calendar/subscriptions/c1", "PATCH", JSON.stringify({ name: "Produit" }), engine.snapshot("calendar")));
  server.subscriptions[0].name = "Équipe produit 2027";
  await engine.sync();
  assert.equal(server.subscriptions[0].name, "Équipe produit 2027", "rien d'écrasé d'office");
  const [conflict] = engine.conflicts();
  assert.deepEqual(conflict.fields.name, { mine: "Produit", server: "Équipe produit 2027", base: "Équipe produit" });
  await engine.resolve(conflict.id, "mine");
  assert.equal(server.subscriptions[0].name, "Produit");
});
