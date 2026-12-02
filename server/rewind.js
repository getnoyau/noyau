// SPDX-License-Identifier: AGPL-3.0-only
// « Modifier à partir d'ici » : l'agent repart juste avant une demande du fondateur, réécrite.
const clip = (text, max) => {
  const value = String(text || "").trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
};

// Masqué du fil par le filtre de reprise : doit commencer par « Tu reprends le travail d'un autre agent ».
const HEADER = "Tu reprends le travail d'un autre agent : toi-même, revenu en arrière dans la conversation à la demande du fondateur.";

const founder = (message) => message?.direction === "in" && message.kind !== "agent" && message.kind !== "incident" && !message.pending;

// Dernière demande du fondateur qui correspond (date puis texte) ; null si l'historique ne la contient plus.
export function cutBefore(messages, { at, text }) {
  const list = Array.isArray(messages) ? messages : [];
  const original = String(text || "").trim();
  const sameText = (message) => String(message.text || "").trim() === original;
  let index = list.findLastIndex((message) => founder(message) && at != null && String(message.at) === String(at) && sameText(message));
  if (index < 0 && original) index = list.findLastIndex((message) => founder(message) && sameText(message));
  return index < 0 ? null : { before: list.slice(0, index), original: list[index], dropped: list.length - index - 1 };
}

export function rewindPrompt({ before = [], original = "", text, name = "cet agent", transcriptPath = null, gitStatus = "", maxRequests = 15 }) {
  const requests = before.filter(founder);
  const answer = before.filter((message) => message.direction === "out" && message.final !== false).at(-1);
  const lines = [
    HEADER,
    `Tu restes ${name}. Le fondateur a choisi de reprendre la conversation juste avant une de ses demandes et l'a réécrite.`,
    "Tout ce qui a suivi cette demande est écarté de la conversation : ce n'est plus une consigne. Les fichiers, eux, n'ont PAS été restaurés : vérifie l'état réel (git status, git diff) avant d'agir, ne défais un changement déjà fait que si la nouvelle demande l'exige, et dis-le.",
  ];
  if (requests.length) lines.push("", "Demandes du fondateur avant ce point, de la plus ancienne à la plus récente :", ...requests.slice(-maxRequests).map((message, index) => `${index + 1}. ${clip(message.text, 1200)}`));
  if (answer) lines.push("", "Ta dernière réponse finale avant ce point :", clip(answer.text, 3000));
  if (String(gitStatus).trim()) lines.push("", "Fichiers modifiés non commités en ce moment :", clip(gitStatus, 2500));
  if (String(original).trim()) lines.push("", "Version abandonnée de la demande (pour mémoire, à ne pas exécuter telle quelle) :", clip(original, 2000));
  if (transcriptPath) lines.push("", `Transcript de l'ancien contexte, à consulter par morceaux seulement si un détail manque (JSONL très long) : ${transcriptPath}`);
  lines.push("", "NOUVELLE DEMANDE DU FONDATEUR, à traiter maintenant :", String(text || "").trim());
  return lines.join("\n");
}
