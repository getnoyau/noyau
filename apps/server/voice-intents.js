// SPDX-License-Identifier: AGPL-3.0-only
// Everything one can say to drive Noyau by voice, in French and English: one table, read by the server only.
// The client just runs the actions it receives. Pure and synchronous, so a table test covers the phrasings.
// Anything that creates or changes data becomes a proposal the person confirms; navigation runs at once.
import { randomUUID } from "node:crypto";
import { asksForPartOf, bestMatch, normalize, scoreCandidates } from "./voice-commands.js";

const WAKE = new Set(["noyau", "noyaux", "noyo"]);
export const PENDING_TTL_MS = 60_000;

// Sidebar views by every name people use. "calendar" and "agenda" have no page of their own: the tasks carry the dates.
export const VIEW_TABLE = [
  { view: "dashboard", names: ["accueil", "home", "tableau de bord", "dashboard", "page d accueil", "vue generale", "overview", "maison"] },
  { view: "projects", names: ["projets", "projects", "mes projets", "my projects", "liste des projets", "all projects"] },
  { view: "todos", names: ["taches", "tache", "tasks", "task", "todo", "todos", "mes taches", "my tasks", "liste de taches", "task list", "kanban", "trello", "calendrier", "calendar", "agenda", "mon calendrier", "my calendar", "mon agenda", "planning", "a faire", "to do"] },
  { view: "notes", names: ["notes", "mes notes", "my notes", "carnets", "notebooks", "bloc notes"] },
  { view: "plans", names: ["plans", "plan", "feuille de route", "roadmap"] },
  { view: "playbooks", names: ["playbooks", "playbook", "procedures", "scenarios"] },
  { view: "skills", names: ["skills", "competences", "skill", "competence"] },
  { view: "shared", names: ["partages", "partage", "shares", "shared", "fichiers", "files", "mes fichiers", "my files", "fichiers partages", "shared files"] },
  { view: "multichat", names: ["multichat", "multi chat", "comparer", "compare", "comparaison"] },
  { view: "missions", names: ["missions", "mission"] },
  { view: "settings", names: ["reglages", "parametres", "settings", "options", "preferences", "configuration", "mes reglages", "my settings"] },
  { view: "admin", names: ["administration", "admin"] },
];

// Settings pages: the id is the one of the Settings navigation. Said alone only when the name is unambiguous.
export const SETTINGS_TABLE = [
  { section: "compte", names: ["compte", "mon compte", "account", "my account", "profil", "profile"], alone: false },
  { section: "general", names: ["general"], alone: false },
  { section: "apparence", names: ["apparence", "appearance", "theme", "themes"], alone: true },
  { section: "notifications", names: ["notifications", "notification"], alone: true },
  { section: "moteurs", names: ["moteurs", "engines", "comptes ia", "ai accounts"], alone: false },
  { section: "agents", names: ["comportement des agents", "agent behaviour", "agent behavior"], alone: false },
  { section: "automations", names: ["automatisations", "automations", "automatisation", "automation", "crons", "timers"], alone: true },
  { section: "api", names: ["api", "mcp", "api et mcp"], alone: false },
  { section: "connections", names: ["connexions", "connections", "connecteurs", "connectors"], alone: true },
  { section: "telegram", names: ["telegram"], alone: true },
  { section: "runners", names: ["runners", "executeurs"], alone: true },
  { section: "depots", names: ["depots", "depots git", "git repositories", "repositories", "repos"], alone: false },
  { section: "stockage", names: ["stockage", "storage"], alone: true },
  { section: "machine", names: ["machine", "ordinateur"], alone: false },
  { section: "aide", names: ["aide", "help", "premiers pas", "getting started"], alone: true },
];

const SETTINGS_WORDS = ["reglages", "parametres", "settings", "options", "preferences", "configuration"];
// The model often writes "va sur" as "ça va sur", "vas", "vah" or "vois": those count as the verb too.
const VERBS = new Set(["ca", "vah", "vois", "vais", "vat", "bah", "ba", "ouvres", "ouvrent", "ouvert", "alle", "allons", "montres", "va", "vas", "aller", "allez", "go", "goto", "open", "ouvre", "ouvrir", "ouvrez", "affiche", "afficher", "montre", "montrer", "show", "take", "emmene", "change", "changer", "switch", "passe", "passer", "bascule", "retourne", "reviens", "back", "lance", "navigate"]);
const FILLERS = new Set(["sur", "a", "au", "aux", "dans", "vers", "to", "on", "in", "the", "la", "le", "les", "l", "ma", "mon", "mes", "my", "des", "du", "de", "un", "une", "me", "moi", "page", "pages", "view", "vue", "onglet", "ecran", "screen", "tab", "please", "stp", "svp", "s", "il", "te", "plait", "vous", "ce", "cette", "this", "that", "of", "d", "up", "mets", "mettre"]);
const TRAILING = new Set(["page", "view", "vue", "ecran", "screen", "tab", "onglet", "section", "please", "stp", "svp", "merci", "now", "maintenant"]);
const PROJECT_NOUNS = new Set(["projet", "project"]);
const PLUGIN_NOUNS = new Set(["plugin", "plugins", "extension", "extensions", "module", "modules", "integration"]);
const PAGE_WORDS = new Set(["page", "onglet", "ecran", "vue", "tab", "screen", "view"]);
// Without a word that says what kind of target it is, the nearest kind wins in this order; kinds that match about equally are asked.
const KIND_ORDER = ["project", "page", "plugin", "agent"];
const AGENT_NOUNS = new Set(["conversation", "discussion", "agent", "session", "fil", "chat", "thread"]);
const TASK_NOUNS = new Set(["tache", "taches", "task", "tasks", "todo", "todos"]);
const POLITE_START = [["est", "ce", "que", "tu", "peux"], ["tu", "peux"], ["peux", "tu"], ["pourrais", "tu"], ["can", "you"], ["could", "you"], ["please"], ["s", "il", "te", "plait"], ["alors"], ["donc"], ["bon"], ["ok"], ["je", "veux"], ["je", "voudrais"], ["i", "want", "to"], ["i", "d", "like", "to"], ["let", "s"], ["hey"], ["euh"]];
const CREATE_VERBS = new Set(["cree", "creer", "creez", "ajoute", "ajouter", "ajoutes", "nouvelle", "nouveau", "new", "create", "add", "make", "fais", "faire", "note", "noter", "enregistre"]);
const DETERMINERS = new Set(["une", "un", "a", "an", "the", "la", "le", "nouvelle", "nouveau", "new", "de", "d", "another", "autre"]);
const CONNECTORS = new Set(["pour", "for", "dans", "in", "sur", "on", "to", "a", "au", "du", "de", "of", "into", "within", "chez"]);
const TITLE_MARKERS = new Set(["que", "qu", "intitule", "intitulee", "titre", "titled", "called", "named", "nomme", "nommee", "libelle", "saying", "disant"]);
const WEEKDAYS = { lundi: 1, monday: 1, mardi: 2, tuesday: 2, mercredi: 3, wednesday: 3, jeudi: 4, thursday: 4, vendredi: 5, friday: 5, samedi: 6, saturday: 6, dimanche: 0, sunday: 0 };
const YES = [["oui"], ["yes"], ["yep"], ["yeah"], ["ok"], ["okay"], ["confirme"], ["confirm"], ["confirmer"], ["valide"], ["valider"], ["d", "accord"], ["vas", "y"], ["go"], ["go", "ahead"], ["fais", "le"], ["do", "it"], ["c", "est", "bon"], ["parfait"], ["exactement"], ["sure"]];
const NO = [["non"], ["no"], ["nope"], ["annule"], ["annuler"], ["cancel"], ["laisse", "tomber"], ["stop"], ["arrete"], ["never", "mind"], ["nevermind"], ["oublie"], ["pas", "du", "tout"]];
const ORDINALS = [[["premier", "premiere", "first", "one", "un", "1", "1er"], 0], [["deuxieme", "second", "two", "deux", "2"], 1], [["troisieme", "third", "three", "trois", "3"], 2]];

// Words with the place they start in the original text, so a title keeps its case and accents.
function tokenize(text) {
  return [...String(text || "").matchAll(/[\p{L}\p{N}]+/gu)].map((match) => ({ norm: normalize(match[0]).replaceAll(" ", ""), start: match.index, end: match.index + match[0].length })).filter((token) => token.norm);
}

const hasPrefix = (words, prefix) => prefix.every((word, index) => words[index] === word);
const sameWords = (words, list) => list.some((phrase) => phrase.length === words.length && hasPrefix(words, phrase));
const nameOf = (words) => words.join(" ");

// "yes" / "no" to a card waiting for an answer, or a choice among candidates. Whole short utterance only.
export function parseAnswer(text, pending) {
  let words = tokenize(text).map((token) => token.norm);
  if (WAKE.has(words[0])) words = words.slice(1);
  if (!words.length || words.length > 5) return null;
  if (sameWords(words, NO)) return { answer: "cancel" };
  if (pending?.kind === "choice") {
    const ordinal = ORDINALS.find(([names]) => names.includes(words.at(-1)));
    if (ordinal && ordinal[1] < pending.choices.length && words.length <= 3) return { answer: "choose", index: ordinal[1] };
    const heard = words.filter((word) => !FILLERS.has(word) && !AGENT_NOUNS.has(word) && !PROJECT_NOUNS.has(word)).join(" ");
    const scored = scoreCandidates(heard, pending.choices.map((choice, index) => ({ id: String(index), name: choice.label })));
    if (scored[0]?.score >= 0.7 && (!scored[1] || scored[0].score - scored[1].score >= 0.08)) return { answer: "choose", index: Number(scored[0].id) };
    return null;
  }
  return sameWords(words, YES) ? { answer: "confirm" } : null;
}

function candidatesFor(heardWords, list, threshold = 0.7) {
  const heard = nameOf(heardWords);
  if (!heard) return [];
  const scored = scoreCandidates(heard, list).filter((entry) => entry.score >= threshold);
  if (!scored.length) return [];
  // Several close names: the person decides.
  return scored.filter((entry) => scored[0].score - entry.score < 0.06 && entry.id !== undefined).slice(0, 4);
}

const dateOf = (now, offsetDays) => {
  const date = new Date(now.getTime() + offsetDays * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

// A due date said at the end of the title: "demain", "tomorrow", "lundi", "pour vendredi".
function trailingDue(words, now) {
  const last = words.at(-1);
  const lead = (count) => (["pour", "for", "avant", "before", "by", "on", "le", "this", "ce", "next", "prochain"].includes(words[words.length - 1 - count]) ? 1 : 0);
  const afterTomorrow = words.at(-2) === "apres" && last === "demain";
  if (afterTomorrow) return { count: 2 + lead(2), date: dateOf(now, 2) };
  if (last === "demain" || last === "tomorrow") return { count: 1 + lead(1), date: dateOf(now, 1) };
  if (last === "today" || (last === "hui" && words.at(-2) === "aujourd")) return { count: (last === "today" ? 1 : 2) + lead(last === "today" ? 1 : 2), date: dateOf(now, 0) };
  if (last in WEEKDAYS) {
    const ahead = (WEEKDAYS[last] - now.getDay() + 7) % 7 || 7;
    return { count: 1 + lead(1), date: dateOf(now, ahead) };
  }
  return null;
}

// The project name is the first words after the marker; the title starts where the name stops: the best resemblance wins.
function splitProject(words, projects) {
  let best = null;
  const limit = Math.min(4, words.length);
  const marker = words.findIndex((word, index) => index > 0 && TITLE_MARKERS.has(word));
  if (marker > 0 && marker <= 4) {
    const found = candidatesFor(words.slice(0, marker), projects, 0.65);
    if (found.length) return { found, used: marker };
  }
  for (let size = 1; size <= limit; size += 1) {
    const found = candidatesFor(words.slice(0, size), projects, 0.7);
    if (found.length && (!best || found[0].score > best.found[0].score + 0.001)) best = { found, used: size };
  }
  return best;
}

// A date said in the middle of the sentence: "pour demain", "tomorrow", "avant vendredi". {start, end, date}: its words, lead connector included.
function middleDate(tail, from, now) {
  const LEAD = new Set(["pour", "for", "avant", "before", "by", "on", "le", "ce", "this", "next", "prochain"]);
  for (let at = from; at < tail.length; at += 1) {
    const word = tail[at];
    let length = 0;
    let date = null;
    if (word === "apres" && tail[at + 1] === "demain") { length = 2; date = dateOf(now, 2); }
    else if (word === "demain" || word === "tomorrow") { length = 1; date = dateOf(now, 1); }
    else if (word === "today") { length = 1; date = dateOf(now, 0); }
    else if (word === "aujourd" && tail[at + 1] === "hui") { length = 2; date = dateOf(now, 0); }
    else if (word in WEEKDAYS) { length = 1; date = dateOf(now, (WEEKDAYS[word] - now.getDay() + 7) % 7 || 7); }
    if (!length) continue;
    return { start: at > from && LEAD.has(tail[at - 1]) ? at - 1 : at, end: at + length, date };
  }
  return null;
}

// "pour le <project, however garbled> pour demain <title>": the project is what stands between the connector and the date.
// A garbled name never drops the command: when no project is sure, the three closest are offered on a card.
function boundedProject(words, tokens, text, ctx, index, cursor, tail) {
  const hit = middleDate(tail, cursor, ctx.now);
  if (!hit || hit.start <= cursor) return null;
  let clause = tail.slice(cursor, hit.start);
  const hasMarker = PROJECT_NOUNS.has(clause[0]);
  if (hasMarker) clause = clause.slice(1);
  let titleFrom = hit.end;
  while (titleFrom < tail.length && (["pour", "de", "d", "to", "que", "qu"].includes(tail[titleFrom]) || TITLE_MARKERS.has(tail[titleFrom]))) titleFrom += 1;
  if (!clause.length || clause.length > 8 || titleFrom >= tail.length) return null;
  const hadDeterminer = tail.slice(0, cursor).some((word) => DETERMINERS.has(word));
  const heard = nameOf(clause);
  const scored = scoreCandidates(heard, ctx.projects);
  const sure = candidatesFor(clause, ctx.projects, 0.7);
  if (!sure.length && !hasMarker && !hadDeterminer && !(scored[0]?.score >= 0.6)) return null;
  const first = index + titleFrom;
  const title = text.slice(tokens[first].start, tokens[tokens.length - 1].end).trim().replace(/[.!?]+$/, "");
  const make = (project) => ({ action: "propose", proposal: { kind: "create-task", values: { text: title, projectId: project?.id || null, projectName: project?.name || null, dueDate: hit.date } } });
  if (!ctx.projects.length) return make(null);
  const options = sure.length ? sure : scored.slice(0, 3);
  if (options.length === 1) return make(options[0]);
  return { action: "ask-which", heard: text.trim(), choices: options.map((project) => ({ label: project.name, action: make(project) })) };
}

function createTask(words, tokens, text, ctx) {
  let index = 0;
  if (!CREATE_VERBS.has(words[0])) return null;
  index = 1;
  while (index < words.length && DETERMINERS.has(words[index])) index += 1;
  if (!TASK_NOUNS.has(words[index])) return null;
  index += 1;
  const tail = words.slice(index);
  let projectMatch = null;
  let titleFrom = index;
  let titleTo = words.length;
  let laterDue = null;
  let cursor = 0;
  while (cursor < tail.length && (CONNECTORS.has(tail[cursor]) || DETERMINERS.has(tail[cursor]))) cursor += 1;
  if (cursor > 0) {
    const bounded = boundedProject(words, tokens, text, ctx, index, cursor, tail);
    if (bounded) return bounded;
  }
  const markerAt = tail.findIndex((word, position) => position >= cursor && PROJECT_NOUNS.has(word) && position <= cursor);
  if (cursor > 0 && (markerAt === cursor || tail.slice(0, cursor).some((word) => CONNECTORS.has(word)))) {
    let from = cursor;
    if (PROJECT_NOUNS.has(tail[from])) from += 1;
    const hit = splitProject(tail.slice(from), ctx.projects);
    if (hit) {
      projectMatch = hit.found;
      titleFrom = index + from + hit.used;
      while (TITLE_MARKERS.has(words[titleFrom]) || ["to", "pour", "de", "d", "qu"].includes(words[titleFrom])) titleFrom += 1;
      // "for the Harbor project": the noun after the name is not the title.
      while (titleFrom < words.length && PROJECT_NOUNS.has(words[titleFrom])) titleFrom += 1;
    }
  }
  if (!projectMatch) {
    // "create a task call Paul in the Harbor project": the project closes the sentence.
    const marker = tail.findIndex((word, position) => PROJECT_NOUNS.has(word) && position > 0);
    if (marker > 0) {
      const hit = splitProject(tail.slice(marker + 1), ctx.projects);
      if (hit) {
        projectMatch = hit.found;
        let end = marker;
        while (end > 0 && (CONNECTORS.has(tail[end - 1]) || DETERMINERS.has(tail[end - 1]))) end -= 1;
        titleTo = index + end;
        laterDue = trailingDue(tail.slice(marker + 1 + hit.used), ctx.now);
      } else {
        // English order: "in the Harbor project".
        let back = marker - 1;
        while (back >= 0 && marker - back <= 4 && !CONNECTORS.has(tail[back])) back -= 1;
        const name = tail.slice(back + 1, marker).filter((word) => !DETERMINERS.has(word));
        const found = back >= 0 ? candidatesFor(name, ctx.projects, 0.7) : [];
        if (found.length) {
          projectMatch = found;
          titleTo = index + back;
          laterDue = trailingDue(tail.slice(marker + 1), ctx.now);
        }
      }
    }
  }
  // "pour acheter du pain", "pour demain acheter du pain": the connector and a leading date are not the title.
  while (titleFrom < titleTo && ["pour", "to", "de", "d", "que", "qu", "for"].includes(words[titleFrom])) titleFrom += 1;
  const leading = middleDate(words.slice(titleFrom, titleTo), 0, ctx.now);
  if (leading && leading.start === 0) {
    laterDue = laterDue || { count: 0, date: leading.date };
    titleFrom += leading.end;
    while (titleFrom < titleTo && ["pour", "to", "de", "d", "que", "qu", "for"].includes(words[titleFrom])) titleFrom += 1;
  }
  const titleWords = words.slice(titleFrom, titleTo);
  const due = laterDue || trailingDue(titleWords, ctx.now);
  if (due && !laterDue) titleTo -= due.count;
  if (titleTo <= titleFrom || words.slice(titleFrom, titleTo).every((word) => PROJECT_NOUNS.has(word) || DETERMINERS.has(word) || CONNECTORS.has(word))) return { action: "unknown", heard: text.trim(), understood: "create-task-without-title" };
  const title = text.slice(tokens[titleFrom].start, tokens[titleTo - 1].end).trim();
  const make = (project) => ({ action: "propose", proposal: { kind: "create-task", values: { text: title, projectId: project?.id || null, projectName: project?.name || null, dueDate: due?.date || null } } });
  if (projectMatch && projectMatch.length > 1) return { action: "ask-which", heard: text.trim(), choices: projectMatch.map((project) => ({ label: project.name, action: make(project) })) };
  return make(projectMatch?.[0] || null);
}

const DONE_VERBS = new Set(["marque", "marquer", "coche", "cocher", "termine", "terminer", "finis", "finir", "cloture", "clore", "mark", "complete", "finish", "check", "tick", "close", "valide"]);
const DONE_WORDS = new Set(["faite", "fait", "terminee", "termine", "terminees", "finie", "finis", "done", "complete", "completed", "finished"]);

// "marque la tâche appeler Paul comme faite", "mark call Paul as done": the task is found among the open ones, in the project if one is named.
function markDone(words, tokens, text, ctx) {
  if (!DONE_VERBS.has(words[0])) return null;
  let from = 1;
  while (from < words.length && DETERMINERS.has(words[from])) from += 1;
  const hasNoun = TASK_NOUNS.has(words[from]);
  if (hasNoun) from += 1;
  let end = words.length;
  // Trailing "comme faite" / "as done".
  if (DONE_WORDS.has(words[end - 1])) { end -= 1; if (["comme", "as", "is"].includes(words[end - 1])) end -= 1; }
  const hasStatus = end < words.length;
  if (!hasNoun && !hasStatus) return null;
  let body = words.slice(from, end);
  let scope = ctx.todos;
  const marker = body.findIndex((word, index) => PROJECT_NOUNS.has(word) && index > 0);
  if (marker > 0) {
    let back = marker;
    while (back > 0 && (CONNECTORS.has(body[back - 1]) || DETERMINERS.has(body[back - 1]))) back -= 1;
    const named = splitProject(body.slice(marker + 1), ctx.projects);
    const found = named?.found || candidatesFor(body.slice(Math.max(back, 0) - 0, marker).filter((word) => !CONNECTORS.has(word) && !DETERMINERS.has(word)), ctx.projects, 0.7);
    if (found?.length === 1) { scope = ctx.todos.filter((todo) => todo.projectId === found[0].id); body = body.slice(0, back); }
  }
  while (body.length && DETERMINERS.has(body[0])) body = body.slice(1);
  if (!body.length) return null;
  const hits = candidatesFor(body, scope, 0.7);
  if (!hits.length) return { action: "unknown", heard: text.trim(), understood: "mark-done-no-match" };
  const projectName = (todo) => ctx.projects.find((project) => project.id === todo.projectId)?.name || null;
  const make = (todo) => ({ action: "propose", proposal: { kind: "complete-task", values: { todoId: todo.id, text: todo.name, projectId: todo.projectId || null, projectName: projectName(todo) } } });
  if (hits.length > 1) return { action: "ask-which", heard: text.trim(), choices: hits.map((todo) => ({ label: todo.name, action: make(todo) })) };
  return make(hits[0]);
}

function newAgent(words, ctx) {
  const rest = words.filter((word) => !DETERMINERS.has(word));
  if (!(rest[0] === "nouvelle" || rest[0] === "nouveau" || rest[0] === "new" || CREATE_VERBS.has(words[0]))) return null;
  const at = words.findIndex((word) => AGENT_NOUNS.has(word) && word !== "fil");
  if (at < 0 || at > 4 || (words[0] !== "nouvelle" && words[0] !== "nouveau" && words[0] !== "new" && !CREATE_VERBS.has(words[0]))) return null;
  let from = at + 1;
  while (from < words.length && (CONNECTORS.has(words[from]) || DETERMINERS.has(words[from]) || PROJECT_NOUNS.has(words[from]))) from += 1;
  const found = candidatesFor(words.slice(from), ctx.projects, 0.7);
  if (!found.length) return from >= words.length ? { action: "new-agent", id: null, name: null } : null;
  const make = (project) => ({ action: "new-agent", id: project.id, name: project.name });
  if (found.length > 1) return { action: "ask-which", heard: nameOf(words), choices: found.map((project) => ({ label: project.name, action: make(project) })) };
  return make(found[0]);
}

function openNamed(words, ctx, { wantsProject, wantsAgent, toTasks }) {
  const toAction = (kind, entry) => ({ action: kind, id: entry.id, name: entry.name, score: entry.score, ...(toTasks ? { tasks: true } : {}) });
  const projects = wantsAgent ? [] : candidatesFor(words, ctx.projects);
  const agents = wantsProject ? [] : candidatesFor(words, ctx.agents);
  const scored = [...projects.map((entry) => ({ kind: "open-project", entry })), ...agents.map((entry) => ({ kind: "open-agent", entry }))].sort((a, b) => b.entry.score - a.entry.score);
  if (!scored.length) return null;
  // A name shared by a project and an agent, with no hint: ask unless one is clearly closer.
  const close = scored.filter((item) => scored[0].entry.score - item.entry.score < 0.06);
  if (close.length > 1 && !wantsProject && !wantsAgent) {
    return { action: "ask-which", heard: nameOf(words), choices: close.slice(0, 4).map((item) => ({ label: item.kind === "open-project" ? `${item.entry.name} (project)` : item.entry.name, action: toAction(item.kind, item.entry) })) };
  }
  if (close.length > 1) return { action: "ask-which", heard: nameOf(words), choices: close.slice(0, 4).map((item) => ({ label: item.entry.name, action: toAction(item.kind, item.entry) })) };
  return toAction(scored[0].kind, scored[0].entry);
}

function viewOf(phrase, { fuzzy }) {
  const target = nameOf(phrase);
  if (!target) return null;
  for (const entry of VIEW_TABLE) if (entry.names.includes(target)) return { action: "view", view: entry.view };
  if (phrase.length > 4) return null;
  const hit = bestMatch(target, VIEW_TABLE.map((entry) => ({ id: entry.view, name: entry.names[0], aliases: entry.names })), fuzzy ? 0.86 : 0.97);
  if (!hit) return null;
  // "open the calendar in Social": a view name followed by words that name something else is a request for the assistant, not the view.
  const named = new Set(normalize(hit.matched).split(" "));
  const extra = phrase.filter((word) => !named.has(word) && !CONNECTORS.has(word) && !FILLERS.has(word) && !DETERMINERS.has(word));
  return extra.length ? null : { action: "view", view: hit.id };
}

function settingsOf(phrase, hadSettingsWord) {
  const target = nameOf(phrase);
  for (const entry of SETTINGS_TABLE) {
    if (entry.names.includes(target) && (hadSettingsWord || entry.alone)) return { action: "view", view: "settings", section: entry.section };
  }
  return null;
}

function navigate(words, ctx, { called, hadVerb }) {
  // Words that only say "go to": removed until the target is left.
  let start = 0;
  let verbs = 0;
  while (start < words.length && (VERBS.has(words[start]) || FILLERS.has(words[start]))) { if (VERBS.has(words[start])) verbs += 1; start += 1; }
  let target = words.slice(start);
  while (target.length > 1 && TRAILING.has(target.at(-1))) target = target.slice(0, -1);
  if (!target.length) return null;
  const isAsked = called || hadVerb || verbs > 0;
  if (!isAsked && ctx.isDictating) return null;
  // Bare names of views ("tasks", "my calendar") are fine to say alone, never names of agents.
  const strip = (list) => { let out = list; while (out.length && (FILLERS.has(out[0]) || DETERMINERS.has(out[0]))) out = out.slice(1); return out; };

  // "tasks of the Harbor project", "taches du projet X"
  if (TASK_NOUNS.has(target[0]) && target.length > 1) {
    let name = strip(target.slice(1).filter((word, index) => !(index === 0 && CONNECTORS.has(word)) || true));
    name = strip(name);
    if (PROJECT_NOUNS.has(name[0])) name = name.slice(1);
    const hit = isAsked || !ctx.isDictating ? openNamed(name, ctx, { wantsProject: true, toTasks: true }) : null;
    if (hit) return hit;
  }
  // "the Social plugin", "plugin social": the plugin pages only.
  if (PLUGIN_NOUNS.has(target[0]) || PLUGIN_NOUNS.has(target.at(-1))) {
    const isLeading = PLUGIN_NOUNS.has(target[0]);
    const name = strip(isLeading ? target.slice(1) : target.slice(0, -1)).filter((word) => !["avec", "with", "of", "called", "named", "nomme", "de", "du"].includes(word));
    if (!name.length) return null;
    const hits = candidatesFor(name, ctx.pages || [], 0.7);
    if (!hits.length) return null;
    const open = (page) => ({ action: "view", view: page.id });
    if (hits.length > 1) return { action: "ask-which", heard: nameOf(name), choices: hits.slice(0, 4).map((page) => ({ label: page.name, action: open(page) })) };
    return open(hits[0]);
  }
  if (PROJECT_NOUNS.has(target[0]) || AGENT_NOUNS.has(target[0]) || PROJECT_NOUNS.has(target.at(-1)) || AGENT_NOUNS.has(target.at(-1))) {
    const isProject = PROJECT_NOUNS.has(target[0]) || PROJECT_NOUNS.has(target.at(-1));
    const isLeading = PROJECT_NOUNS.has(target[0]) || AGENT_NOUNS.has(target[0]);
    // "the followers of the Harbor project" is for the assistant.
    if (!isLeading && candidatesFor(target.slice(0, -1), isProject ? ctx.projects : ctx.agents).some((hit) => asksForPartOf(nameOf(target.slice(0, -1)), hit))) return null;
    const name = strip(isLeading ? target.slice(1) : target.slice(0, -1)).filter((word) => !["avec", "with", "of", "called", "named", "nomme", "nommee"].includes(word));
    // "go to the project": the list of projects.
    if (!name.length && isProject) return { action: "view", view: "projects" };
    if (!name.length) return { action: "view", view: "dashboard" };
    if (!isAsked && !(isLeading && target.length <= 5)) return null;
    return openNamed(name, ctx, { wantsProject: isProject, wantsAgent: !isProject });
  }
  const phrase = strip(target);
  const leading = SETTINGS_WORDS.includes(phrase[0]) && phrase.length > 1;
  const trailing = !leading && SETTINGS_WORDS.includes(phrase.at(-1)) && phrase.length > 1;
  const section = settingsOf(leading ? strip(phrase.slice(1)) : trailing ? phrase.slice(0, -1) : phrase, leading || trailing);
  if (section) return section;
  return rankTargets(phrase, ctx, { isAsked, pageHint: words.some((word) => PAGE_WORDS.has(word)) });
}

// No word says what kind of target it is: every kind is looked at, the nearest wins (project, page, plugin, agent on a tie),
// and kinds that match about equally are asked rather than guessed.
function rankTargets(phrase, ctx, { isAsked, pageHint }) {
  const entries = [];
  const view = viewOf(phrase, { fuzzy: isAsked });
  if (view) entries.push({ kind: "page", score: 1, label: nameOf(phrase), action: view });
  // A plugin page counts only when the name covers what was said: "the calendar in Social" is for the assistant (a tab of the page), not the page.
  const covers = (page) => { const named = new Set(normalize(page.matched || page.name).split(" ")); return phrase.every((word) => named.has(word) || CONNECTORS.has(word) || FILLERS.has(word) || DETERMINERS.has(word)); };
  for (const page of candidatesFor(phrase, ctx.pages || [], isAsked ? 0.7 : 0.95)) if (covers(page)) entries.push({ kind: "plugin", score: page.score, label: page.name, action: { action: "view", view: page.id } });
  if (isAsked && !(pageHint && entries.length)) {
    const wholes = (list) => candidatesFor(phrase, list).filter((hit) => !asksForPartOf(nameOf(phrase), hit));
    for (const project of wholes(ctx.projects)) entries.push({ kind: "project", score: project.score, label: project.name, action: { action: "open-project", id: project.id, name: project.name, score: project.score } });
    for (const agent of wholes(ctx.agents)) entries.push({ kind: "agent", score: agent.score, label: agent.name, action: { action: "open-agent", id: agent.id, name: agent.name, score: agent.score } });
  }
  if (!entries.length) return null;
  entries.sort((a, b) => b.score - a.score || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const close = entries.filter((entry) => entries[0].score - entry.score < 0.06);
  if (close.length > 1) {
    const kinds = new Set(close.map((entry) => entry.kind));
    return { action: "ask-which", heard: nameOf(phrase), choices: close.slice(0, 4).map((entry) => ({ label: kinds.size > 1 ? `${entry.label} (${entry.kind})` : entry.label, action: entry.action })) };
  }
  return entries[0].action;
}

// text: what was said. Returns an action for the client, or null when nothing here understands it.
// isDictating: the person is writing a message by voice, so only a called command or a clear "go to" counts.
export function parseIntent(text, { agents = [], projects = [], pages = [], todos = [], now = new Date(), isDictating = false } = {}) {
  const tokens = tokenize(text);
  let words = tokens.map((token) => token.norm);
  if (!words.length || words.length > 24) return null;
  let from = 0;
  let called = false;
  const skip = () => { for (const phrase of POLITE_START) if (hasPrefix(words.slice(from), phrase)) { from += phrase.length; return true; } return false; };
  if (WAKE.has(words[0])) { called = true; from = 1; }
  while (skip());
  // "Noyau, Noyau": the second is the name of the agent.
  if (called && !words.slice(from).length) return null;
  const rest = words.slice(from);
  const ctx = { agents, projects, pages, todos, now, isDictating };
  const restTokens = tokens.slice(from);
  const hadVerb = VERBS.has(rest[0]);
  // "Crée une tâche ...", "marque la tâche ... comme faite" are clear enough to run while dictating: they only propose a card.
  const created = createTask(rest, restTokens, text, ctx);
  if (created) return created;
  const done = markDone(rest, restTokens, text, ctx);
  if (done) return done;
  if (!isDictating || called) {
    const agent = newAgent(rest, ctx);
    if (agent) return agent;
  }
  if (isDictating && !called && rest.length > 8) return null;
  return navigate(rest, ctx, { called, hadVerb });
}

export function makeProposal(proposal, now = new Date()) {
  return { id: randomUUID(), expiresAt: now.getTime() + PENDING_TTL_MS, ...proposal };
}

export const EXAMPLES = ["go to the home page", "open the Atlas conversation", "go to the project Atlas", "tasks of project Atlas", "create a task for project Atlas call Paul tomorrow", "open settings notifications"];
