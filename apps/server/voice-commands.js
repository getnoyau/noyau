// SPDX-License-Identifier: AGPL-3.0-only
// Interpretation of voice commands: pure, no side effects, so testable on its own. Commands are spoken in French.
// The voice model does not know proper names ("Kinvote" comes out as "keen vote", "Orbit" as "orbite"):
// the heard target is matched to real names by spelling and by sound.

const WAKE_WORDS = ["noyau", "noyaux", "noyo"];

const VIEW_WORDS = [
  { view: "dashboard", words: ["accueil", "tableau de bord", "dashboard", "vue générale"] },
  { view: "projects", words: ["projets", "projet", "mes projets"] },
  { view: "todos", words: ["todo", "todos", "tâches", "taches", "liste de tâches", "kanban", "trello"] },
  { view: "finances", words: ["budget", "finances", "dépenses", "depenses", "argent"] },
  { view: "settings", words: ["réglages", "reglages", "paramètres", "parametres", "options"] },
];

// Longest first once sorted: "passe à la" must not stop at "passe".
const byLength = (words) => [...words].sort((left, right) => right.length - left.length);
const TOWARDS = ["sur", "à", "dans", "vers"];
const MOVE_VERBS = ["va", "vas", "aller", "allez", "passe", "passes", "passer", "bascule", "basculer", "retourne", "retourner", "reviens", "revenir", "switch", "switche", "switcher", "change"];
// "ouvert" and "ouverts" are how the model often writes "ouvre".
const OPEN_VERBS = byLength([
  "ouvre", "ouvres", "ouvrir", "ouvrez", "ouvert", "affiche", "affiches", "afficher", "montre", "montrer", "montre moi", "affiche moi", "ouvre moi",
  "lance", "va voir", "parle à", "parler à", "parle avec", "parler avec", ...MOVE_VERBS.flatMap((verb) => TOWARDS.map((word) => `${verb} ${word}`)), "switch",
]);
const ARTICLES = ["les", "le", "la", "l", "des", "du", "de la", "de", "mes", "mon", "ma", "a l", "au", "a"];
// "l'agent" is sometimes heard as "la jambe".
const AGENT_WORDS = ["agent", "session", "jambe"];
const PROJECT_WORDS = ["projet"];
// "show the view of agent X", "switch to the conversation with X": a way to say it, not the target.
const SCREEN_WORDS = ["vue", "ecran", "page", "fenetre", "onglet", "conversation", "discussion", "fil", "chat"];
const FILLERS = byLength([...ARTICLES, ...SCREEN_WORDS, "avec", "sur", "dans", "vers", "de l", "nomme", "qui s appelle", "euh"]);
const POLITE_START = ["est ce que tu peux", "est ce que tu pourrais", "tu peux", "tu pourrais", "peux tu", "pourrais tu", "je veux", "je voudrais", "s il te plait", "s il vous plait", "alors", "donc", "bon", "ben", "euh", "maintenant", "et"];
const POLITE_END = / (s il te plait|s il vous plait|maintenant|merci|stp)$/;
// What separates the agent name from the message to pass to it.
const MESSAGE_JOINTS = [" que ", " qu ", " de ", " d ", " pour ", " qu il ", " ceci ", " ca "];
// Opening the wrong screen costs nothing: a medium score is enough. Acting on an agent needs a clear name, and a
// sentence that was perhaps not addressed to Noyau needs an even clearer one.
const OPEN_SCORE = 0.55;
const SURE_SCORE = 0.7;
const UNCALLED_SCORE = 0.75;

export function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const editDistance = (left, right) => levenshtein(normalize(left), normalize(right));

function levenshtein(a, b) {
  if (!a || !b) return Math.max(a.length, b.length);
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = current;
    }
  }
  return previous[b.length];
}

// How a French speaker says it, roughly: "keen vote", "qu'un vote" and "Kinvote" come out nearly the same.
const SOUNDS = [
  [/ph/g, "f"], [/sch|ch|sh/g, "C"], [/gu(?=[eiy])/g, "G"], [/g(?=[eiy])/g, "j"], [/ck|qu|q/g, "k"], [/c(?=[eiy])/g, "s"], [/c/g, "k"],
  [/eau|au/g, "o"], [/oin(?![aeiouy])/g, "wI"], [/(ain|ein|aim|een|in|im|yn|ym|un)(?![aeiouy])/g, "I"], [/(an|en|am|em)(?![aeiouy])/g, "A"],
  [/(on|om)(?![aeiouy])/g, "O"], [/oo|ou/g, "u"], [/ai|ei|ay|ey/g, "e"], [/ee|y/g, "i"], [/(?<=[a-z])er$|ez$/g, "e"], [/z/g, "s"], [/h/g, ""], [/(.)\1+/g, "$1"], [/(?<=..)e?s?$/g, ""],
];
function soundOf(value) {
  return normalize(value).split(" ").map((word) => SOUNDS.reduce((sound, [pattern, replacement]) => sound.replace(pattern, replacement), word)).join("");
}

const ratioOf = (left, right) => { const size = Math.max(left.length, right.length); return size ? 1 - levenshtein(left, right) / size : 0; };

function similarity(spoken, target) {
  const written = ratioOf(spoken.replaceAll(" ", ""), target.replaceAll(" ", ""));
  return Math.max(written, 0.35 * written + 0.65 * ratioOf(soundOf(spoken), soundOf(target)));
}

// Every run of words about as long as the name, when the name is lost among other words.
function windowsOf(spoken, target) {
  const words = spoken.split(" ");
  const size = target.split(" ").length;
  const windows = [];
  for (let count = Math.max(1, size - 1); count <= Math.min(words.length - 1, size + 2); count += 1) {
    for (let start = 0; start + count <= words.length; start += 1) windows.push(words.slice(start, start + count).join(" "));
  }
  return windows;
}

const MIN_PARTIAL_LENGTH = 4;
function scoreName(spoken, target) {
  const whole = similarity(spoken, target);
  if (target.replaceAll(" ", "").length < MIN_PARTIAL_LENGTH) return whole;
  // One word of a longer name ("craft" for "Vector Craft") is a fair way to call it.
  const isPartOfName = spoken.length >= MIN_PARTIAL_LENGTH && ` ${target} `.includes(` ${spoken} `);
  const inside = Math.max(0, ...windowsOf(spoken, target).map((heard) => similarity(heard, target)));
  return Math.max(whole, isPartOfName ? 0.82 : 0, inside >= 0.75 ? inside * 0.88 : 0);
}

export function scoreCandidates(heard, candidates) {
  const spoken = normalize(heard);
  if (!spoken) return [];
  return candidates
    .map((candidate) => {
      let best = 0;
      let matched = candidate.name;
      for (const label of [candidate.name, ...(candidate.aliases || [])]) {
        const target = normalize(label);
        if (!target) continue;
        const value = scoreName(spoken, target);
        if (value > best) { best = value; matched = label; }
      }
      return { ...candidate, score: best, matched };
    })
    .sort((left, right) => right.score - left.score);
}

export function bestMatch(heard, candidates, threshold = OPEN_SCORE) {
  const [first] = scoreCandidates(heard, candidates);
  return first && first.score >= threshold ? first : null;
}

// "the followers of Harbor", "Harbor's followers": something that belongs to what is named is asked for, not the thing itself.
const RELATION_WORDS = new Set(["de", "du", "des", "d", "of", "from", "dans", "in", "within", "sur", "on", "pour", "for", "chez", "avec", "with"]);
const EMPTY_WORDS = new Set([
  ...ARTICLES.flatMap((word) => word.split(" ")), ...SCREEN_WORDS, ...AGENT_WORDS, ...PROJECT_WORDS, ...RELATION_WORDS, "agents", "projets", "euh", "moi",
  "the", "an", "my", "me", "to", "view", "screen", "tab", "window", "thread", "project", "projects", "this", "that", "ce", "cette", "un", "une", "s", "noyau", "please",
]);
export function asksForPartOf(spoken, hit) {
  const words = normalize(spoken).split(" ");
  const names = (list) => bestMatch(list.join(" "), [hit], hit.score) !== null;
  const hasContent = (list) => list.some((word) => !EMPTY_WORDS.has(word));
  return words.some((word, index) => {
    const [before, after] = [words.slice(0, index), words.slice(index + 1)];
    if (word === "s" && hasContent(after) && names(before) && !names(after)) return true;
    // A name may hold such a word itself ("Plan de Paris"): then the part after it names it less well than the whole.
    return RELATION_WORDS.has(word) && hasContent(before) && names(after) && !names(before);
  });
}

// Each place where Noyau is called, first to last: people often say something before ("sur l'onglet, Noyau, va sur ...").
function afterWake(spoken) {
  const words = spoken.split(" ");
  return words.flatMap((word, index) => (WAKE_WORDS.includes(word) ? [words.slice(index + 1).join(" ")] : []));
}

export const hasWakeWord = (text) => afterWake(normalize(text)).length > 0;
export const startsWithWakeWord = (text) => WAKE_WORDS.includes(normalize(text).split(" ")[0]);

function stripLeading(rest, words) {
  for (const word of words) {
    const normalized = normalize(word);
    if (rest === normalized) return "";
    if (rest.startsWith(`${normalized} `)) return rest.slice(normalized.length + 1).trim();
  }
  return rest;
}

// Strips the words around a name one after the other. The steps are kept: "Page Builder" or "Agent Smith" are names too.
function targetSteps(text) {
  const steps = [];
  let rest = text;
  let wants = null;
  while (rest) {
    steps.push(rest);
    const agent = stripLeading(rest, AGENT_WORDS);
    const project = agent === rest ? stripLeading(rest, PROJECT_WORDS) : rest;
    if (agent !== rest) wants ||= "agent";
    if (project !== rest) wants ||= "project";
    const next = agent !== rest ? agent : project !== rest ? project : stripLeading(rest, FILLERS);
    if (next === rest) break;
    rest = next;
  }
  return { steps, wants, name: rest };
}

// The whole name at one of the steps, or the best resemblance in what is left.
function findNamed(steps, candidates, threshold) {
  let best = null;
  for (const step of steps) {
    const match = bestMatch(step, candidates, step === steps.at(-1) ? threshold : 0.95);
    if (match && (!best || match.score > best.score)) best = match;
  }
  return best;
}

function stripPolite(text) {
  let rest = text;
  for (let next = stripLeading(rest, POLITE_START); next !== rest; next = stripLeading(rest, POLITE_START)) rest = next;
  return rest.replace(POLITE_END, "").trim();
}

// "tell atlas to fix the route": the name first, the message after the linking word. A name may hold such a word itself.
function splitMessage(rest, agents) {
  let best = null;
  for (const joint of MESSAGE_JOINTS) {
    for (let index = rest.indexOf(joint, 1); index > 0; index = rest.indexOf(joint, index + 1)) {
      const { steps } = targetSteps(rest.slice(0, index).trim());
      const agent = steps.length ? findNamed(steps, agents, SURE_SCORE) : null;
      const isBetter = agent && (!best || agent.score > best.agent.score || (agent.score === best.agent.score && index < best.index));
      if (isBetter) best = { agent, index, message: rest.slice(index + joint.length).trim() };
    }
  }
  return best;
}

// Returns the action to run, or null if the sentence says nothing usable.
// Without a wake word, only a sentence that starts with a known verb and targets a known target
// is kept: a conversation that does not concern Noyau triggers nothing.
export function parseCommand(text, { agents = [], projects = [] } = {}) {
  const spoken = normalize(text);
  const calls = afterWake(spoken);
  for (const rest of [...calls, ...(calls.length ? [spoken] : [])]) {
    const isAwake = rest !== spoken;
    const command = rest && interpret(stripPolite(rest), { agents, projects, isAwake });
    if (command) return command;
  }
  if (!calls.length) return interpret(stripPolite(spoken), { agents, projects, isAwake: false });
  return calls.some(Boolean) ? { action: "unknown", target: calls.find(Boolean), heard: String(text).trim() } : { action: "wake" };
}

function interpret(rest, { agents, projects, isAwake }) {
  if (!rest) return null;

  if (/^(stop|arrete|arreter|silence|chut|tais toi)$/.test(rest) || /^(stop|arrete|arreter|coupe|couper) (d ecouter|le micro|micro|l ecoute)$/.test(rest)) {
    return { action: "stop-listening" };
  }
  // "coupe le son" often comes out as "couple sont".
  if (/^(coupe|couper|couple|mets) (le )?sont?$/.test(rest) || /^(coupe|couper) (le )?son /.test(rest) || rest === "muet") return { action: "mute" };
  if (/^(remets|remettre|active|rallume) (le )?sont?\b/.test(rest)) return { action: "unmute" };
  if (/^(dicte|dictee|ecris|note)\b/.test(rest)) {
    return { action: "dictate", text: stripLeading(rest, ["dicte", "dictee", "ecris", "note"]) };
  }

  // Interrupting an agent: "stop agent atlas", "cancel what it is doing".
  const interrupt = rest.match(/^(arrete|arretes|arreter|stoppe|stop|annule|annuler|interromps|coupe) (.*)$/);
  if (interrupt) {
    const { steps, name } = targetSteps(interrupt[2]);
    const agent = findNamed(steps, agents, SURE_SCORE);
    if (agent) return { action: "interrupt", id: agent.id, name: agent.name };
    if (/^(sa tache|tache|ce qu il fait|tout|ca)$/.test(name)) return { action: "interrupt", id: null, name: null };
  }

  // Voice maintenance of an agent: context too heavy, or agent to restart.
  const upkeep = rest.match(/^(compacte|compacter|compresse|reduis|allege|vide|nettoie|clear|redemarre|relance) (.*)$/);
  if (upkeep) {
    const { steps } = targetSteps(stripLeading(upkeep[2], ["le contexte", "la conversation", "le fil"]));
    const agent = findNamed(steps, agents, SURE_SCORE);
    if (agent) {
      if (/^(redemarre|relance)$/.test(upkeep[1])) return { action: "restart", id: agent.id, name: agent.name };
      const mode = /^(vide|nettoie|clear)$/.test(upkeep[1]) ? "clear" : "compact";
      return { action: "optimize", mode, id: agent.id, name: agent.name };
    }
  }

  // Orchestration: Noyau passes the request to the targeted agent, without the user opening its view.
  const relay = rest.match(/^(dis lui|dis|dit|demande|demandes|envoie|envoi|transmets|transmet|previens|parle) (.*)$/);
  if (relay) {
    const relayed = splitMessage(stripLeading(relay[2], ["un message", "le message", "message"]), agents);
    if (relayed?.message) return { action: "send-agent", id: relayed.agent.id, name: relayed.agent.name, text: relayed.message, score: relayed.agent.score };
  }

  return openTarget(rest, { agents, projects, isAwake });
}

function openTarget(rest, { agents, projects, isAwake }) {
  // Called by its name, Noyau finds the verb even after a few stray words.
  const places = isAwake ? rest.split(" ").map((_, index, words) => words.slice(index).join(" ")) : [rest];
  const order = places.map((place) => ({ place, target: stripLeading(place, OPEN_VERBS) })).find(({ place, target }) => target !== place);
  if (!order && !isAwake) return null;
  const { steps, wants } = targetSteps(order ? order.target : rest);
  if (!steps.length) return null;

  for (const { view, words } of VIEW_WORDS) {
    if (words.some((word) => steps.includes(normalize(word)))) return { action: "view", view };
  }
  const threshold = isAwake ? (order ? OPEN_SCORE : SURE_SCORE) : UNCALLED_SCORE;
  const spoken = order ? order.target : rest;
  const wholeOf = (hit) => (hit && !asksForPartOf(spoken, hit) ? hit : null);
  const agent = wholeOf(findNamed(steps, agents, threshold));
  const project = wholeOf(findNamed(steps, projects, threshold));
  // "open agent X" goes to the agent even when a project has the same name, and conversely.
  const isProject = project && (!agent || (wants === "project") || (wants !== "agent" && project.score > agent.score));
  if (isProject) return { action: "open-project", id: project.id, name: project.name, score: project.score };
  return agent ? { action: "open-agent", id: agent.id, name: agent.name, score: agent.score } : null;
}

// Navigation while dictating: the sentence is the message unless it clearly asks to open something. A long sentence
// is never a command, and without the call word only a sure match on a real agent or project counts.
const DICTATION_MAX_WORDS = 8;
const DICTATION_NOUN = "(?:la conversation|la discussion|le fil|l agent|la session|le projet|the conversation|the chat|the agent|the project|conversation|agent|project)";
const DICTATION_EN_VERB = /^(?:open|go to|switch to|show me|show|take me to)\s+/;
const DICTATION_EN_FILLER = /^(?:the\s+)?(?:(?:conversation|chat|agent|project)\s+)?(?:with\s+|of\s+|called\s+|named\s+)?/;

// Spoken English and noun-only phrases ("la conversation Noyau") rewritten as the French verb phrase parseCommand knows.
function toOpenPhrase(rest) {
  if (DICTATION_EN_VERB.test(rest)) {
    const target = rest.replace(DICTATION_EN_VERB, "");
    const noun = target.match(/^(?:the\s+)?(project)\b/) ? "projet" : "";
    return `ouvre ${noun} ${target.replace(DICTATION_EN_FILLER, "")}`.replace(/\s+/g, " ").trim();
  }
  if (new RegExp(`^${DICTATION_NOUN}\\s+\\S`).test(rest)) {
    const isProject = /^(le projet|the project|project)\b/.test(rest);
    const target = rest.replace(new RegExp(`^${DICTATION_NOUN}\\s+`), "").replace(/^(?:with|of|called|named)\s+/, "");
    return `ouvre ${isProject ? "projet " : ""}${target}`.trim();
  }
  if (/^(?:the\s+)?\S+\s+(?:conversation|chat)$/.test(rest)) return `ouvre ${rest.replace(/^(?:the\s+)?/, "").replace(/\s+(?:conversation|chat)$/, "")}`;
  return null;
}

export function parseDictationNavigation(text, { agents = [], projects = [] } = {}) {
  const spoken = normalize(text);
  const words = spoken.split(" ").filter(Boolean);
  if (!words.length || words.length > DICTATION_MAX_WORDS) return null;
  const isCalled = WAKE_WORDS.includes(words[0]);
  const rest = isCalled ? words.slice(1).join(" ") : spoken;
  // "Noyau" alone is just a word of the message while dictating.
  if (!rest) return null;
  const open = toOpenPhrase(stripPolite(rest));
  const command = parseCommand(isCalled ? `noyau ${open || rest}` : open || rest, { agents, projects });
  if (!command) return null;
  if (command.action === "view") return command;
  const isOpening = command.action === "open-agent" || command.action === "open-project";
  return isOpening && command.score >= SURE_SCORE ? command : null;
}
