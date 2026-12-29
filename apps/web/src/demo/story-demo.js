// SPDX-License-Identifier: AGPL-3.0-only
// Public demo story: automatic account switch at quota, then moving to another engine in one click, shared memory re-read after the switch,
// agents delegating work to each other. Everything is fake and stays in memory.
import { localized } from "./demo-english.js";

const MIN = 60_000;
export const STORY_SESSION = "demo-helix-api";

export function storyConversation(now) {
  const at = (minutes) => now - minutes * MIN;
  return localized({
    messages: [
      { direction: "in", kind: "founder", text: "Ajoute la pagination par curseur à l'API v2 (/v2/events et /v2/sources) et documente-la.", at: at(96) },
      { direction: "out", kind: "reply", text: "C'est parti. Je note le plan dans ma mémoire commune :\n\n1. curseur opaque en base64 (`id` + `created_at`)\n2. `/v2/events` puis `/v2/sources`\n3. page de documentation avec exemples `curl`", at: at(94) },
      { direction: "out", kind: "reply", text: "`/v2/events` est paginé, 14 tests au vert. Je passe à `/v2/sources`.", at: at(71) },
      { direction: "in", kind: "incident", from: "Noyau", text: "Quota Claude atteint sur le compte « Perso » (fenêtre de 5 h). Noyau a basculé l'agent sur le compte « Équipe », sans relancer la conversation.", at: at(70) },
      { direction: "out", kind: "reply", text: "Je continue sur `/v2/sources`, même contexte.", at: at(69) },
      { direction: "in", kind: "incident", from: "Noyau", text: "Plus de quota Claude sur aucun compte avant 14 h. L'agent est passé sur Codex en un clic : même fil, même mémoire, mêmes demandes en attente.", at: at(41) },
      { direction: "out", kind: "reply", text: "Je reprends là où Claude s'est arrêté. D'après la **mémoire commune** de l'agent :\n\n- `/v2/events` : fait, 14 tests\n- `/v2/sources` : curseur en place, tests à écrire\n- reste : la documentation\n\nJ'écris les tests de `/v2/sources`, puis la page de doc.", at: at(39) },
      { direction: "in", kind: "agent", from: "Articles de lancement", text: "Pour l'article de lancement, peux-tu me donner un exemple `curl` de pagination par curseur ?", at: at(22) },
      { direction: "out", kind: "reply", text: "```bash\ncurl \"https://api.helix.example/v2/events?limit=50&cursor=eyJpZCI6NDJ9\"\n```\nLa réponse contient `next_cursor` tant qu'il reste des pages.", at: at(21) },
      { direction: "out", kind: "reply", text: "Tests de `/v2/sources` au vert (9 nouveaux). J'ai délégué la relecture de la documentation à l'agent **Tests de bout en bout** via l'outil inter-agents ; je te préviens dès qu'il a validé.", at: at(9) },
    ],
    contextEvents: [{ kind: "switch", from: "claude", to: "codex", at: at(40) }],
  });
}

const NOTES_FR = [
  "Plan pagination v2 : curseur opaque base64 (id + created_at), limite 1 à 200, défaut 50.",
  "/v2/events : fait, 14 tests. /v2/sources : curseur en place, tests à écrire.",
  "Contrainte : ne jamais exposer l'id interne dans le curseur en clair.",
  "Prochaine étape : documentation avec exemples curl, relecture par l'agent Tests de bout en bout.",
];

// /api/agent-tools/agents/:id/memory* routes: same memory whatever the engine.
export function createStoryMemory({ now }) {
  const NOTES = localized(NOTES_FR);
  const notes = NOTES.join("\n\n");
  const at = (minutes) => new Date(now - minutes * MIN).toISOString();
  const handoff = `# ${localized("Mémoire commune")}\n\n${notes}\n\n## ${localized("Dernière passation (claude → codex)")}\n${localized("Reprendre /v2/sources, tests puis documentation.")}`;
  const memory = { notes, text: handoff, revision: 3 };
  const list = { active: NOTES.map((text, index) => ({ id: `n${index + 1}`, text, createdAt: at(94 - index * 18) })), archived: [] };
  const versions = [
    { id: "v3", at: at(40), author: "Noyau", assistant: "codex", reason: localized("Passation de Claude à Codex"), size: notes.length, notes },
    { id: "v2", at: at(71), author: "agent", assistant: "claude", reason: localized("Note de l'agent"), size: NOTES.slice(0, 2).join("\n\n").length, notes: NOTES.slice(0, 2).join("\n\n") },
    { id: "v1", at: at(94), author: "agent", assistant: "claude", reason: localized("Note de l'agent"), size: NOTES[0].length, notes: NOTES[0] },
  ];
  return function route(method, url) {
    const match = new URL(url, "http://demo.local").pathname.match(/^\/api\/agent-tools\/agents\/([^/]+)\/memory(?:\/(.+))?$/);
    if (!match) return undefined;
    const rest = match[2] || "";
    if (decodeURIComponent(match[1]) !== STORY_SESSION) return rest === "usage" ? { used: 0, limit: 32000 } : rest === "notes" ? { active: [], archived: [] } : rest === "history" ? { versions: [] } : rest === "tidy" ? { revision: 1, notes: [] } : { notes: "", text: "", revision: 1 };
    if (rest === "usage") return { used: memory.notes.length, limit: 32000 };
    if (rest === "notes") return list;
    if (rest === "tidy") return { revision: memory.revision, notes: [] };
    if (rest === "history") return { versions: versions.map(({ notes: _notes, ...version }) => version) };
    const version = rest.match(/^history\/([^/]+)$/);
    if (version) return versions.find((item) => item.id === version[1]) || {};
    if (method === "GET" && !rest) return memory;
    return memory;
  };
}
