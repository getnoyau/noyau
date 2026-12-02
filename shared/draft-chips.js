// SPDX-License-Identifier: AGPL-3.0-only
// Références de contexte présentes dans le brouillon (citation, agent, tâche, compétence, fichier, modèle), affichées en puces retirables.
const PATTERNS = [
  { kind: "agent", re: /@([^\s@*$()]{1,80}) \(agent Noyau : [^)\s]{1,120}\)/gu, label: (m) => `@${m[1]}` },
  { kind: "todo", re: /\*([A-Z0-9]{2,8}) « ([^»\n]{0,400}) »/gu, label: (m) => `*${m[1]}`, title: (m) => m[2] },
  { kind: "skill", re: /compétence « ([^»\n]{1,80}) »/gu, label: (m) => `$${m[1]}` },
  { kind: "pr", re: /#(\d{1,7}) \(PR : ([^)\n]{1,160})\)/gu, label: (m) => `#${m[1]}`, title: (m) => m[2] },
  { kind: "model", re: /@([^\s@()]{1,120}) \(modèle ([^)\n]{1,40})\)/gu, label: (m) => `@${m[1]}`, title: (m) => m[2] },
  // Fichier : « @chemin » avec un « / » ou une extension, sans être une adresse e-mail.
  { kind: "file", re: /(?<=^|\s)@((?:[^\s@()]*\/)?[^\s@()/]+\.[^\s@()/.]{1,12}|[^\s@()]*\/[^\s@()]*)(?=$|[\s,;:!?])/gu, label: (m) => m[1].slice(m[1].lastIndexOf("/", m[1].length - 2) + 1), title: (m) => m[1] },
];

// « #42 (PR : titre) » : l'agent reçoit le titre, le compositeur n'affiche que la puce #42.
export function prReference(pr) {
  const title = String(pr?.title || "").replace(/[()\n\r]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 160);
  return title ? `#${pr.number} (PR : ${title})` : `#${pr.number}`;
}

export function draftChips(text, { skillTokens = [] } = {}) {
  const source = String(text || "");
  const chips = [];
  // Citation en tête : lignes « > … » jusqu'à la première ligne vide.
  const quote = /^(?:>[^\n]*\n)+\n?/u.exec(source);
  if (quote) {
    const author = /^> \*\*([^*\n]{1,80})\*\*/u.exec(quote[0]);
    chips.push({ kind: "quote", label: author ? author[1] : "", title: quote[0].replace(/^> ?/gmu, "").trim().slice(0, 300), start: 0, end: quote[0].length });
  }
  for (const pattern of PATTERNS) {
    for (const match of source.matchAll(pattern.re)) {
      chips.push({ kind: pattern.kind, label: pattern.label(match), title: pattern.title?.(match) || "", start: match.index, end: match.index + match[0].length });
    }
  }
  for (const token of new Set(skillTokens)) {
    if (!token || /\s/u.test(token)) continue;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    for (const match of source.matchAll(new RegExp(`(?<=^|\\s)${escaped}(?=$|[\\s.,;:!?])`, "gu"))) {
      chips.push({ kind: "skill", label: `$${token.slice(1)}`, title: "", start: match.index, end: match.index + match[0].length });
    }
  }
  const sorted = chips.sort((a, b) => a.start - b.start);
  return sorted.filter((chip, index) => !sorted.slice(0, index).some((other) => chip.start < other.end));
}

// Retire la référence et l'espace qui la suit, sans toucher au reste du texte.
export function removeChip(text, chip) {
  const source = String(text || "");
  const end = chip.kind !== "quote" && source[chip.end] === " " ? chip.end + 1 : chip.end;
  return `${source.slice(0, chip.start)}${source.slice(end)}`;
}
