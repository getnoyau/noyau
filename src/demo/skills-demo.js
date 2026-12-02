// SPDX-License-Identifier: AGPL-3.0-only
// Demo skills and terminal screen: the skills manager and the terminal view show real-looking content without a server.
import { localized } from "./demo-english.js";

const ENGINES = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];
const DAY = 86_400_000;

const GLOBAL = [
  ["code-review", "Revue de code", "Relit un diff : bugs, cas limites, sécurité, puis propose les corrections.", "Qualité"],
  ["e2e-tests", "Tests de bout en bout", "Écrit et lance les tests Playwright du parcours touché, sur bureau et mobile.", "Qualité"],
  ["commit-conventions", "Commits propres", "Messages en anglais, un sujet par commit, jamais de secret dans l'historique.", "Git"],
  ["design-system", "Design system", "Couleurs, espacements et composants de l'app : rien d'inventé hors du système.", "Design"],
  ["release", "Mise en production", "Version, build, tests, puis déploiement groupé en fin de tâche.", "Livraison"],
  ["security-check", "Contrôle sécurité", "Vérifie entrées, jetons et dépendances avant une fusion sensible.", "Qualité"],
];
const AGENT = [
  ["payment-flows", "Parcours de paiement", "Apple Pay, Google Pay et carte : états d'erreur, reçus et remboursements.", "Atlas"],
  ["pdf-receipts", "Reçus PDF", "Génère le reçu après paiement et l'envoie par e-mail au client.", "Atlas"],
];

const skill = (scope, [name, title, description, category], index, now) => ({
  name, root: 0, title: localized(title), description: localized(description), category: localized(category),
  modified: now - (index + 1) * DAY, size: 1800 + index * 240, addedBy: "demo", addedByName: "Alex", addedAt: now - (index + 3) * DAY,
  linked: null, readOnly: false,
  ...(scope === "global" ? { targets: Object.fromEntries(ENGINES.map(([id], at) => [`engine:${id}`, index === 5 && at === 2 ? "absent" : "installed"])) } : {}),
});

function skillsList(sessions, now) {
  const agent = sessions.find((item) => item.id === "demo-atlas-checkout");
  return {
    scopes: [
      { id: "global", kind: "global", label: "Globaux", roots: [{ index: 0, path: "~/.noyau/skills", exists: true }], skills: GLOBAL.map((item, index) => skill("global", item, index, now)) },
      ...(agent ? [{ id: `agent:${agent.id}`, kind: "agent", label: agent.name, projectId: agent.projectId, projectName: agent.project?.name, roots: [{ index: 0, path: "~/.noyau/agents/skills", exists: true }], skills: AGENT.map((item, index) => skill("agent", item, index, now)) }] : []),
      { id: "project:atlas", kind: "project", label: "Atlas", roots: [{ index: 0, path: "atlas/.noyau/skills", exists: true }], skills: [] },
      ...ENGINES.map(([id, label]) => ({ id: `engine:${id}`, kind: "engine", engine: id, label, roots: [{ index: 0, path: `~/.${id}/skills`, exists: true }], skills: [] })),
    ],
    targets: ENGINES.map(([id, label]) => ({ id: `engine:${id}`, label, root: `~/.${id}/skills` })),
    folders: [], globalRoot: "~/.noyau/skills",
  };
}

// GET /api/skills*, read only: edits fall through to the demo's generic { ok: true }.
export function skillsDemo(method, url, sessions, now) {
  const { pathname } = new URL(url, "http://demo.local");
  if (method !== "GET" || !pathname.startsWith("/api/skills")) return undefined;
  if (pathname === "/api/skills") return skillsList(sessions, now);
  if (pathname === "/api/skills/trash") return { items: [] };
  const match = pathname.match(/^\/api\/skills\/([^/]+)\/(\d+)\/([^/]+)$/);
  if (!match) return undefined;
  const [scope, name] = [decodeURIComponent(match[1]), decodeURIComponent(match[3])];
  const found = [...GLOBAL, ...AGENT].find(([id]) => id === name);
  if (!found) return undefined;
  return { scope, root: Number(match[2]), name, content: `---\nname: ${name}\ndescription: ${localized(found[2])}\n---\n\n# ${localized(found[1])}\n\n${localized(found[2])}\n`, files: [] };
}

// What the terminal view shows for an agent: its engine at work, in plain ANSI.
export function terminalScreen(session) {
  const dim = (text) => `\x1b[2m${text}\x1b[0m`, green = (text) => `\x1b[32m${text}\x1b[0m`, accent = (text) => `\x1b[38;5;155m${text}\x1b[0m`, bold = (text) => `\x1b[1m${text}\x1b[0m`;
  const name = session?.name || "Agent";
  const checkout = session?.id === "demo-atlas-checkout";
  const lines = checkout ? [
    `${accent("›")} ${bold(localized("Ajoute le reçu PDF après paiement"))}`,
    "",
    `${green("●")} Read ${dim("src/checkout/confirm.ts")}`,
    `${green("●")} Write ${dim("src/receipts/pdf.ts")} ${dim("(+84)")}`,
    `${green("●")} Edit ${dim("src/checkout/confirm.ts")} ${dim("(+12 −3)")}`,
    `${green("●")} Write ${dim("tests/receipts.test.ts")} ${dim("(+61)")}`,
    `${green("●")} Bash ${dim("npm test")}`,
    `  ${dim("└")} ${green("57 passed")}${dim(", 0 failed (4.2 s)")}`,
    "",
    localized("Fait. Le reçu PDF part par e-mail après chaque paiement."),
  ] : [
    `${accent("›")} ${bold(name)}`,
    "",
    `${green("●")} Read ${dim("README.md")}`,
    `${green("●")} Bash ${dim("npm test")}`,
    `  ${dim("└")} ${green("passed")}`,
  ];
  return `\x1b[2J\x1b[H${dim(`${name} · ~/projects/atlas`)}\r\n\r\n${lines.join("\r\n")}\r\n\r\n${accent("›")} `;
}
