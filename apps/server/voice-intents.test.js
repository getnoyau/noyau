// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parseAnswer, parseIntent } from "./voice-intents.js";

const agents = [{ id: "a-noyau", name: "Noyau" }, { id: "a-atlas", name: "Atlas" }, { id: "a-harbor", name: "Harbor" }, { id: "a-social", name: "Plugin Social" }];
const pages = [{ id: "plugin:social/main", name: "Social", aliases: ["Social"] }, { id: "plugin:parcel/main", name: "Parcel", aliases: ["Parcel"] }];
const projects = [{ id: "p-harbor", name: "Harbor" }, { id: "p-lantern", name: "Lantern" }, { id: "p-orbit", name: "Orbit Scraper" }, { id: "p-orbit2", name: "Orbit Faker" }, { id: "p-quivote", name: "Quivote" }];
const now = new Date("2026-12-21T10:00:00");
const intent = (text, extra = {}) => parseIntent(text, { agents, projects, pages, now, ...extra });
const brief = (action) => {
  if (!action) return null;
  if (action.action === "view") return `view:${action.view}${action.section ? `:${action.section}` : ""}`;
  if (action.action === "propose") { const { kind, values } = action.proposal; return `${kind}:${values.projectId || "-"}:${values.text}${values.dueDate ? `:${values.dueDate}` : ""}`; }
  if (action.action === "ask-which") return `ask:${action.choices.map((choice) => choice.label).join("|")}`;
  return `${action.action}:${action.id ?? "-"}${action.tasks ? ":tasks" : ""}`;
};

const PHRASES = [
  // Views, French and English, with the founder's own sentences.
  ["go to the home page", "view:dashboard"],
  ["change page, go home", "view:dashboard"],
  ["Noyau, va sur l'accueil", "view:dashboard"],
  ["va sur l'accueil", "view:dashboard"],
  ["retourne au tableau de bord", "view:dashboard"],
  ["go to the project", "view:projects"],
  ["va dans les projets", "view:projects"],
  ["tasks", "view:todos"],
  ["my calendar", "view:todos"],
  ["ouvre mon agenda", "view:todos"],
  ["affiche les tâches", "view:todos"],
  ["open the notes", "view:notes"],
  ["va sur les playbooks", "view:playbooks"],
  ["show me the shared files", "view:shared"],
  ["ouvre les partages", "view:shared"],
  ["open settings", "view:settings"],
  ["ouvre les réglages", "view:settings"],
  ["open settings notifications", "view:settings:notifications"],
  ["va dans les paramètres de stockage", "view:settings:stockage"],
  ["go to appearance settings", "view:settings:apparence"],
  // Projects, conversations, tasks of a project.
  ["go to the Harbor project", "open-project:p-harbor"],
  ["va dans le projet harbour", "open-project:p-harbor"],
  ["Noyau, ouvre le projet lantern", "open-project:p-lantern"],
  ["open project Lantern", "open-project:p-lantern"],
  ["open the Atlas conversation", "open-agent:a-atlas"],
  ["ouvre la conversation Atlas", "open-agent:a-atlas"],
  ["la conversation Noyau", "open-agent:a-noyau"],
  ["go to agent Atlas", "open-agent:a-atlas"],
  ["tasks of project Lantern", "open-project:p-lantern:tasks"],
  ["tâches du projet lantern", "open-project:p-lantern:tasks"],
  ["new conversation in project Lantern", "new-agent:p-lantern"],
  ["nouvelle conversation dans le projet lantern", "new-agent:p-lantern"],
  // Several candidates: ask which one.
  ["open the Orbit project", "ask:Orbit Scraper|Orbit Faker"],
  ["va sur Harbor", "ask:Harbor (project)|Harbor (agent)"],
  // Creating a task: always a proposal.
  ["crée une nouvelle tâche pour le projet Harbour appeler Paul", "create-task:p-harbor:appeler Paul"],
  ["create a new task for the Harbor project call Paul", "create-task:p-harbor:call Paul"],
  ["add a task call Paul in the Lantern project tomorrow", "create-task:p-lantern:call Paul:2026-12-22"],
  ["ajoute une tâche pour lantern acheter du pain vendredi", "create-task:p-lantern:acheter du pain:2026-12-25"],
  ["create a task buy milk", "create-task:-:buy milk"],
  ["Noyau, nouvelle tâche envoyer la facture demain", "create-task:-:envoyer la facture:2026-12-22"],
  // Live failures of the founder: a plugin page is a target, and "va" is often misheard.
  ["va sur le plugin social", "view:plugin:social/main"],
  ["ouvre le plugin Social", "view:plugin:social/main"],
  ["le plugin social", "view:plugin:social/main"],
  ["va sur la page parcel", "view:plugin:parcel/main"],
  ["go to the Parcel plugin", "view:plugin:parcel/main"],
  ["va sur Quivote", "open-project:p-quivote"],
  ["Va sur Quivote.", "open-project:p-quivote"],
  ["ça va sur Quivote", "open-project:p-quivote"],
  ["vas sur quivote", "open-project:p-quivote"],
  ["vah sur Quivote", "open-project:p-quivote"],
  ["ouvert le projet Quivote", "open-project:p-quivote"],
  ["va sur social", "view:plugin:social/main"],
  // Something that belongs to a project is for the assistant, not a way to open the project.
  ["affiche-moi les ventes de Quivote", null],
  ["montre-moi les ventes de Quivote sur les 30 derniers jours", null],
  ["show me Lantern's sales", null],
  ["show the sales of the Lantern project", null],
  ["ouvre l'onglet de Quivote", "open-project:p-quivote"],
  // Nothing here: the older command parser or the dictation takes over.
  ["bonjour tout le monde", null],
  ["je pense que le projet avance bien", null],
  ["tell Atlas to fix the route", null],
];

test("spoken phrasings map to the expected intent", () => {
  for (const [phrase, expected] of PHRASES) assert.equal(brief(intent(phrase)), expected, phrase);
  assert.ok(PHRASES.length >= 30);
});

test("a task without a title is understood but not proposed", () => {
  const result = intent("create a new task for the Harbor project");
  assert.equal(result.action, "unknown");
  assert.equal(result.understood, "create-task-without-title");
});

test("while dictating, only a called or clear navigation command counts", () => {
  const dictating = (text) => brief(intent(text, { isDictating: true }));
  assert.equal(dictating("Noyau, crée une tâche acheter du pain"), "create-task:-:acheter du pain");
  // A clear "create a task" reaches the card even without the call word: it only proposes.
  assert.equal(dictating("crée une tâche acheter du pain"), "create-task:-:acheter du pain");
  assert.equal(dictating("tasks"), null);
  assert.equal(dictating("va sur l'accueil"), "view:dashboard");
  assert.equal(dictating("il faut ouvrir la conversation Atlas demain matin avec toute l'équipe"), null);
});

test("answers to a card: yes, no, a number or a name", () => {
  const confirm = { kind: "confirm" };
  assert.deepEqual(parseAnswer("oui", confirm), { answer: "confirm" });
  assert.deepEqual(parseAnswer("Noyau, confirme", confirm), { answer: "confirm" });
  assert.deepEqual(parseAnswer("yes", confirm), { answer: "confirm" });
  assert.deepEqual(parseAnswer("annule", confirm), { answer: "cancel" });
  assert.equal(parseAnswer("oui mais plutôt demain", confirm), null);
  const choice = { kind: "choice", choices: [{ label: "Orbit Scraper" }, { label: "Orbit Faker" }] };
  assert.deepEqual(parseAnswer("the second", choice), { answer: "choose", index: 1 });
  assert.deepEqual(parseAnswer("faker", choice), { answer: "choose", index: 1 });
  assert.equal(parseAnswer("oui", choice), null);
});

const todos = [
  { id: "t1", name: "appeler Paul", projectId: "p-harbor" },
  { id: "t2", name: "Call Paul about the invoice", projectId: "p-lantern" },
  { id: "t3", name: "write the release notes", projectId: "p-harbor" },
  { id: "t4", name: "write the release plan", projectId: "p-harbor" },
];
test("marking a task done finds the task, in its project when named, and asks on several", () => {
  const done = (text) => {
    const action = intent(text, { todos });
    if (action?.action === "propose") return `${action.proposal.kind}:${action.proposal.values.todoId}`;
    return brief(action);
  };
  assert.equal(done("marque la tâche appeler Paul comme faite"), "complete-task:t1");
  assert.equal(done("mark call Paul as done"), "complete-task:t2");
  assert.equal(done("mark the task call Paul in project Lantern as done"), "complete-task:t2");
  assert.equal(done("coche la tâche release notes"), "complete-task:t3");
  assert.equal(done("termine la tâche write the release"), "ask:write the release notes|write the release plan");
  assert.equal(intent("mark the task xyz abc as done", { todos }).understood, "mark-done-no-match");
  assert.equal(done("mark the project as ready"), null);
});

// The founder's live transcripts (Parakeet garbles the project name) and variants: never dropped, the closest projects are offered.
const founder = [
  ["Crée une tâche pour le creger et quoi une vote pour demain pour manger un cafard.", "ask:Harbor|"],
  ["Crée une tâche pour le projet Harbor pour demain pour manger un café", "create-task:p-harbor:manger un café:2026-12-22"],
  ["Crée une tâche pour le projet har bor pour demain appeler Paul", "create-task:p-harbor:appeler Paul:2026-12-22"],
  ["créer une tâche pour le projet harbour demain appeler Paul", "create-task:p-harbor:appeler Paul:2026-12-22"],
  ["ajoute une tâche pour acheter du pain demain", "create-task:-:acheter du pain:2026-12-22"],
  ["crée une tâche pour demain acheter du pain", "create-task:-:acheter du pain:2026-12-22"],
  ["create a task for the Harbor project for tomorrow call Paul", "create-task:p-harbor:call Paul:2026-12-22"],
];
test("live transcripts of the founder reach the intent layer while dictating", () => {
  const withSimilar = [...projects, { id: "p-quivote", name: "Quivote" }];
  for (const [phrase, expected] of founder) {
    const result = intent(phrase, { isDictating: true, projects: withSimilar });
    if (expected.startsWith("ask:")) {
      assert.equal(result.action, "ask-which", phrase);
      assert.equal(result.choices.length, 3, phrase);
      assert.ok(result.choices.every((choice) => choice.action.proposal.values.text === "manger un cafard" && choice.action.proposal.values.dueDate === "2026-12-22"), phrase);
      // The garbled name sounds like Quivote: it is the first of the three offered.
      assert.equal(result.choices[0].label, "Quivote", phrase);
    } else assert.equal(brief(result), expected, phrase);
  }
});

test("a view name followed by words naming something else is left to the assistant, a bare view or plugin name still opens at once", () => {
  const ctx = { pages: [{ id: "plugin:charts/main", name: "Charts" }], projects: [{ id: "p1", name: "Harbor" }], agents: [] };
  for (const phrase of ["ouvre le calendrier dans Charts", "ouvre le calendrier dans Social", "open the calendar in Charts", "affiche les tâches dans Charts"]) assert.equal(parseIntent(phrase, ctx), null, phrase);
  assert.deepEqual(parseIntent("ouvre le calendrier", ctx), { action: "view", view: "todos" });
  assert.deepEqual(parseIntent("va sur les tâches", ctx), { action: "view", view: "todos" });
  assert.deepEqual(parseIntent("va sur charts", ctx), { action: "view", view: "plugin:charts/main" });
  assert.deepEqual(parseIntent("ouvre le plugin charts", ctx), { action: "view", view: "plugin:charts/main" });
});
