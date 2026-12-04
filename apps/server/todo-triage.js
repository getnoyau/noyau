// SPDX-License-Identifier: AGPL-3.0-only
import { RESUME_MARKER } from "./resume-marker.js";
// Sorting of user requests: the local model decides whether a prompt deserves a task,
// whether it duplicates an existing task, and under which title. No AI quota is used.

const SYSTEM = [
  "You classify requests sent to a development agent.",
  "Reply only with compact JSON, no surrounding text, no code block.",
  'Format: {"type":"bug"|"evolution"|"autre","titre":"…","doublon":"REF"|null,"priorite":"high"|"medium"|"low","dossier":"NAME_OR_ID"|null}',
  "bug: something that does not work and must be fixed in the code or product.",
  "evolution: a request to change, add, move, or a product preference, even phrased softly.",
  "autre: a question, discussion, one-off command (run tests, read a file, git), OR a Noyau/agent control action (handover, hand off, switch agent, restart agent, dictate).",
  'STRICT RULE: NEVER create a task for controlling Noyau or agents (e.g. "prepare handover to codex", "hand off", "restart agent", "open codex"). These are ALWAYS type "autre" with no task.',
  "titre: a short infinitive phrase, under 90 characters, in the request's language.",
  "doublon: the reference of an existing task if the request is about the same topic, otherwise null.",
  "priorite: high for a blocking bug, outage, or urgent/critical need; low for cosmetic, polish, or secondary task; medium for normal evolution or standard bug.",
  "dossier: if subfolders are listed, choose the most suitable one by topic (e.g. code, dev, tests, api, backend -> code/development folder; design, mockup, visual, ui, css, graphics, logo -> design folder; marketing, sales -> marketing folder; personal -> personal). Otherwise null.",
  'Example: "I would prefer the button on the right" -> {"type":"evolution","titre":"Move the button to the right","doublon":null,"priorite":"low","dossier":null}',
  'Example: "the app crashes on startup" -> {"type":"bug","titre":"Fix crash on startup","doublon":null,"priorite":"high","dossier":"Development"}',
  'Example: "what is this file?" -> {"type":"autre","titre":"","doublon":null,"priorite":"medium","dossier":null}',
  'Example: "prepare handover to codex" -> {"type":"autre","titre":"","doublon":null,"priorite":"medium","dossier":null}',
  'Example: "create a figma mockup and adjust fonts" -> {"type":"evolution","titre":"Create mockup and adjust fonts","doublon":null,"priorite":"medium","dossier":"Design"}',
].join("\n");

const EXAMPLE_TITLES = new Set(["déplacer le bouton à droite", "corriger le crash au démarrage", "créer la maquette et ajuster les polices", "move the button to the right", "fix crash on startup", "create mockup and adjust fonts"]);

// A handover, an interruption or a system instruction is not a user request.
const NOT_A_REQUEST = /^(?:tu réponds comme un modèle de complétion|\[message inter-agent|\[system\]|you are (?:a|an|the) |\[mission\]|\[incident\]|\[contrôle\]|tu es (?:claude|codex|antigravity)|this session is being continued|\[request interrupted|caveat:|<|you are taking over from|prepare a handover to|handover summary|tu reprends le? travail|récapitulatif de passation|passation vers|passer? la main|reprendre le travail|ouvre (?:l'agent|codex|claude|antigravity)|relance (?:l'agent|codex|claude|antigravity)|ferme (?:l'agent|codex|claude|antigravity)|lance les tests|npm (?:test|run build)|git (?:commit|push|checkout|status))/i;

export function isRequest(text) {
  const value = String(text || "").trim();
  if (!value || value.startsWith(RESUME_MARKER) || value.startsWith("/") || NOT_A_REQUEST.test(value)) return false;
  // A script's system prompt (LLM proxy, content generator): never a founder's request.
  if (/^\[SYSTEM\]$/m.test(value)) return false;
  if (/^(?:(?:ok|merci|oui|non|salut|bonjour|super|parfait|merci beaucoup)[.! ]*)+$/i.test(value)) return false;
  if (/(?:passation vers|passer? la main à|reprendre le travail|changer d'agent|relancer? l'agent|ouvrir l'agent|take over from|handover to|switch to)\b/i.test(value)) return false;
  return true;
}

export function parseTriage(raw) {
  const text = String(raw || "").trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let payload = null;
  try {
    payload = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  // The small model sometimes contradicts itself: a typed request with a title is tracked, whatever it says.
  const declared = payload.suivi === true || payload.suivi === "true";
  const typed = payload.type === "bug" ? "bug" : payload.type === "evolution" ? "evolution" : null;
  if (!typed && !declared) return { follow: false };
  const type = typed || "evolution";
  const title = String(payload.titre || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const duplicate = typeof payload.doublon === "string" && /^\*?[0-9a-fA-F]{4}$/.test(payload.doublon.trim())
    ? payload.doublon.trim().replace(/^\*/, "").toUpperCase()
    : null;
  if (!title && !duplicate) return { follow: false };
  const prioRaw = String(payload.priorite || payload.priority || "").trim().toLowerCase();
  const priority = ["high", "medium", "low"].includes(prioRaw)
    ? prioRaw
    : (/crash|plante|bloquant|panne|urgence|sécurité/i.test(title) ? "high" : "medium");
  const folderTarget = typeof payload.dossier === "string" && payload.dossier.trim()
    ? payload.dossier.trim()
    : null;
  return { follow: true, type, title, duplicate, priority, folderTarget };
}

export function reference(id) {
  return String(id || "").split("-").pop().slice(-4).toUpperCase();
}

export class TodoTriage {
  constructor({ localLlm, maxCandidates = 12 }) {
    this.localLlm = localLlm;
    this.maxCandidates = maxCandidates;
    this.queue = Promise.resolve();
    this.pending = 0;
  }

  enqueue(operation) {
    if (this.pending >= 20) return Promise.reject(new Error("Sort queue full."));
    this.pending += 1;
    const next = this.queue.then(operation).finally(() => { this.pending -= 1; });
    this.queue = next.catch(() => {});
    return next;
  }

  // Recent tasks serve as a reference to recognise a duplicate.
  candidates(todos) {
    return todos
      .filter((todo) => todo.status !== "done" && !todo.completed)
      .sort((left, right) => String(right.activityAt || "").localeCompare(String(left.activityAt || "")))
      .slice(0, this.maxCandidates);
  }

  async triage(prompt, todos = [], availableFolders = []) {
    const text = String(prompt || "").trim();
    if (!isRequest(text)) return { follow: false };
    const open = this.candidates(todos);
    const listing = open.length
      ? open.map((todo) => `${reference(todo.id)}: ${todo.text.slice(0, 110)}`).join("\n")
      : "(none)";
    const foldersListing = availableFolders.length
      ? `\nSous-dossiers / dossiers disponibles :\n${availableFolders.map((f) => `- ${f.name}`).join("\n")}`
      : "";

    const reply = await this.localLlm.chat([
      { role: "system", content: SYSTEM },
      { role: "user", content: `Existing tasks:\n${listing}${foldersListing}\n\nRequest:\n${text.slice(0, 1200)}` },
    ], { maxTokens: 180 });

    const parsed = parseTriage(reply);
    if (!parsed || !parsed.follow) return { follow: false };
    // Title copied from an example in the prompt or from a task reference: the model's invention, not a request.
    if (parsed.title && (EXAMPLE_TITLES.has(parsed.title.trim().toLowerCase()) || /^[0-9A-F]{4}\s*:/.test(parsed.title.trim()))) return { follow: false };
    const duplicate = parsed.duplicate ? open.find((todo) => reference(todo.id) === parsed.duplicate) : null;
    if (!duplicate && !parsed.title) return { follow: false };
    return { ...parsed, duplicate: duplicate ? { id: duplicate.id, text: duplicate.text } : null };
  }
}

export async function suggestEmojiForFolder(name, localLlm = null) {
  const raw = String(name || "").trim();
  if (!raw) return "📁";
  const lower = raw.toLowerCase();

  const rules = [
    [/dév|dev\b|code|prog|soft|backend|api|server|algo|web|front|react/i, "💻"],
    [/design|ui|ux|maquette|graph|css|visuel|logo|art|asset/i, "🎨"],
    [/market|pub|com|social|x\b|twitter|reseau|ventes|ads/i, "📣"],
    [/idée|brainstorm|concept|vision|piste/i, "💡"],
    [/bug|fix|correct|crash|panne|erreur|incident/i, "🐛"],
    [/mobile|app|ios|android|phone/i, "📱"],
    [/test|qa|valid|check|audit/i, "🧪"],
    [/finance|compta|argent|bourse|crypto|paiement|banque/i, "💰"],
    [/doc|guide|note|redac|wiki|readme/i, "📝"],
    [/secu|auth|login|mdp|pass|token/i, "🔒"],
    [/stat|data|analyt|mesure|metriq/i, "📊"],
    [/tool|outil|infra|config|admin|docker|script/i, "🔧"],
    [/release|prod|deploi|lancement|livraison/i, "🚀"],
    [/son|audio|musique|music|midi/i, "🎵"],
    [/video|clip|anim|media/i, "🎬"],
  ];
  for (const [re, em] of rules) {
    if (re.test(lower)) return em;
  }

  if (localLlm && typeof localLlm.chat === "function") {
    try {
      const reply = await localLlm.chat([
        {
          role: "system",
          content: "Assign a single relevant emoji to a folder name. Reply ONLY with the chosen emoji character, with no text or punctuation."
        },
        { role: "user", content: raw }
      ], { maxTokens: 10, temperature: 0.1 });
      const match = reply.match(/\p{Extended_Pictographic}/u);
      if (match) return match[0];
    } catch {}
  }
  return "📁";
}

