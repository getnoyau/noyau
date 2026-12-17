// SPDX-License-Identifier: AGPL-3.0-only
import { localized } from "./demo-english.js";

// Orbit planning in the demo: tracking boards with goal, indicators, columns and reports.
// Atlas stays without a board (project-optional-sections.spec shows the empty state).
const PROJECT = "orbit";
const COLUMNS = ["waiting", "inProgress", "planned", "done"];

// Report opened in a new tab: local HTML page, nothing goes to a server.
function reportUrl(title, rows) {
  if (typeof Blob === "undefined" || typeof URL?.createObjectURL !== "function") return null;
  const escape = (text) => String(text).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  const body = rows.map(([label, value]) => `<tr><th>${escape(label)}</th><td>${escape(value)}</td></tr>`).join("");
  const html = `<!doctype html><meta charset="utf-8"><title>${escape(title)}</title><style>body{font:15px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1d2420}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px;border-bottom:1px solid #d9dfdb}</style><h1>${escape(title)}</h1><table>${body}</table>`;
  return URL.createObjectURL(new Blob([html], { type: "text/html" }));
}

function demoBoards(at, sessions) {
  const iso = (minutesAgo) => new Date(at - minutesAgo * 60_000).toISOString();
  const day = (offset) => { const date = new Date(at + offset * 86_400_000); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
  const agent = (id) => ({ agentId: id, agentName: sessions.find((session) => session.id === id)?.name || "Orbit" });
  const item = (id, column, title, extra = {}) => ({ id, column, title, ...extra });
  const launch = {
    id: "launch", title: "Lancement v2", ...agent("demo-orbit-billing"), updatedAt: iso(12),
    objective: "Sortir la v2 d'Orbit avant la fin du mois : nouvelle grille tarifaire, plans annuels et factures PDF, sans perdre de client existant.",
    kpis: [
      { label: "Inscriptions (7 j)", value: "312", note: "+18 % en une semaine" },
      { label: "Essai vers payant", value: "6,4 %", note: "objectif 8 %" },
      { label: "Revenu mensuel", value: "18 420 €", note: "+2 130 € ce mois" },
      { label: "Résiliations", value: "2,1 %", note: "par mois" },
    ],
    items: [
      item("pricing", "waiting", "Publier la nouvelle grille tarifaire", { date: day(1), detail: "Trois offres au lieu de quatre, l'offre Équipe passe à 19 € par mois. Les clients actuels gardent leur prix pendant un an." }),
      item("annual-mail", "waiting", "Envoyer l'annonce des plans annuels aux clients actuels", { date: day(3), detail: "E-mail à 1 240 clients mensuels : deux mois offerts en passant à l'annuel, lien direct vers le changement de plan." }),
      item("annual", "inProgress", "Plans annuels avec avoir au prorata", { date: day(2), detail: "Migration Stripe prête ; reste la page de confirmation et le test d'un changement de plan en cours de mois." }),
      item("invoices", "inProgress", "Factures PDF conformes", { date: day(4), detail: "Numérotation continue, mentions légales et TVA par pays. Génération testée sur 50 factures réelles anonymisées." }),
      item("i18n", "planned", "Page tarifs traduite en anglais, allemand et espagnol", { date: day(6) }),
      item("banner", "planned", "Bannière de migration dans le tableau de bord", { date: day(8), detail: "Affichée aux clients mensuels seulement, masquable, rappel après sept jours." }),
      item("blog", "planned", "Article de lancement et newsletter", { date: day(10) }),
      item("coupons", "done", "Codes promo de lancement dans Stripe", { updatedAt: iso(180), decision: { value: "go", at: iso(2_900), note: "Limité à 200 utilisations." } }),
      item("checkout", "done", "Page de paiement en une étape", { updatedAt: iso(1_500) }),
      item("vat", "done", "Calcul de la TVA européenne", { updatedAt: iso(2_800), detail: "Taux par pays et autoliquidation pour les entreprises avec numéro de TVA valide." }),
      item("trial", "done", "Essai gratuit ramené à 14 jours", { updatedAt: iso(4_300), decision: { value: "go", at: iso(5_000) } }),
      item("legacy", "done", "Ancienne offre Solo retirée des nouvelles inscriptions", { updatedAt: iso(7_200), decision: { value: "no", at: iso(7_400), note: "On la garde pour les clients actuels." } }),
    ],
    reports: [
      { id: "benchmark", title: "Comparatif tarifaire de six concurrents", date: iso(1_440), rows: [["Prix médian, offre équipe", "24 € par mois"], ["Orbit, nouvelle offre Équipe", "19 € par mois"], ["Remise annuelle moyenne", "17 %"]] },
      { id: "cohorts", title: "Conversion des essais, cohortes d'octobre et novembre", date: iso(4_320), rows: [["Essais démarrés", "1 980"], ["Passés en payant", "127"], ["Taux de conversion", "6,4 %"]] },
    ],
  };
  const perf = {
    id: "perf", title: "Tableau de bord en moins d'une seconde", ...agent("demo-orbit-perf"), updatedAt: iso(140),
    objective: "Afficher le tableau de bord en moins d'une seconde sur une connexion 4G moyenne.",
    kpis: [
      { label: "Affichage médian", value: "1,4 s", note: "objectif 1 s, 2,9 s au départ" },
      { label: "Requêtes au chargement", value: "23", note: "41 au départ" },
      { label: "JavaScript chargé", value: "412 Ko", note: "-38 %" },
    ],
    items: [
      item("charts", "waiting", "Remplacer la bibliothèque de graphiques ?", { date: day(2), detail: "Gain estimé : 180 Ko et 0,3 s. Deux graphiques peu utilisés devront être refaits." }),
      item("cache", "inProgress", "Cache des indicateurs côté serveur", { date: day(1) }),
      item("images", "planned", "Images des avatars en WebP", { date: day(5) }),
      item("prefetch", "planned", "Préchargement de la page Factures", { date: day(7) }),
      item("split", "done", "Découpage du code par page", { updatedAt: iso(900) }),
      item("fonts", "done", "Polices hébergées localement", { updatedAt: iso(2_000) }),
      item("queries", "done", "Requêtes SQL du résumé regroupées", { updatedAt: iso(3_100), detail: "Neuf requêtes remplacées par une seule vue matérialisée." }),
    ],
    // Mission progress: each feature with the proof the agent attached (test, commit, capture).
    features: [
      { id: "f-split", title: "Découpage du code par page", status: "done", proof: { test: "e2e/dashboard-load.spec.mjs", commit: "4f9c2a1e7b" } },
      { id: "f-fonts", title: "Polices hébergées localement", status: "done", proof: { commit: "b81d03c9aa", capture: "lighthouse-fonts.png" } },
      { id: "f-queries", title: "Requêtes SQL du résumé regroupées", status: "done", proof: { test: "test/summary-view.test.js" } },
      { id: "f-cache", title: "Cache des indicateurs côté serveur", status: "inProgress", proof: {} },
      { id: "f-images", title: "Images des avatars en WebP", status: "planned", proof: {} },
    ].map((feature) => ({ ...feature, note: "", createdAt: iso(5_000), updatedAt: iso(300) })),
    reports: [{ id: "lighthouse", title: "Mesures de chargement avant et après", date: iso(300), rows: [["Affichage médian", "2,9 s → 1,4 s"], ["Requêtes", "41 → 23"], ["JavaScript", "664 Ko → 412 Ko"]] }],
  };
  return [launch, perf].map((board) => localized({
    ...board, items: board.items.map((entry) => ({ updatedAt: board.updatedAt, ...entry })),
    reports: board.reports.map(({ rows, ...report }) => ({ ...report, file: `${report.id}.html`, rows })),
  }));
}

export function createTrackingDemo({ now = () => Date.now(), sessions = () => [] } = {}) {
  let boards = null;
  const all = () => {
    if (boards) return boards;
    boards = demoBoards(now(), sessions());
    for (const board of boards) board.reports = board.reports.map(({ rows, ...report }) => { const url = reportUrl(report.title, rows); return url ? { ...report, url } : report; });
    return boards;
  };
  const summary = (board) => ({ id: board.id, title: board.title, agentId: board.agentId, agentName: board.agentName, updatedAt: board.updatedAt,
    counts: Object.fromEntries(COLUMNS.map((column) => [column, board.items.filter((entry) => entry.column === column).length])),
    progress: board.features?.length ? { done: board.features.filter((feature) => feature.status === "done").length, total: board.features.length } : null });
  return function route(method, url, parsed) {
    const { pathname } = new URL(url, "http://demo.local");
    const match = pathname.match(/^\/api\/projects\/([^/]+)\/tracking(?:\/([^/]+)(?:\/items\/([^/]+)\/decision)?)?$/);
    if (!match || decodeURIComponent(match[1]) !== PROJECT) return undefined;
    const [, , boardId, itemId] = match.map((part) => part && decodeURIComponent(part));
    if (method === "GET" && !boardId) {
      return { boards: all().map(summary), specs: [], waiting: all().flatMap((board) => board.items.filter((entry) => entry.column === "waiting").map((entry) => ({ ...entry, boardId: board.id, boardTitle: board.title, agentName: board.agentName }))) };
    }
    const board = all().find((entry) => entry.id === boardId);
    if (!board) return undefined;
    if (method === "GET" && !itemId) return board;
    if (method === "POST" && itemId) {
      // Go: the task moves to "Planned"; No: it is filed under "Done" with the verdict.
      const at = new Date(now()).toISOString();
      const decision = { value: parsed?.decision === "go" ? "go" : "no", at, note: String(parsed?.note || "").trim() || undefined };
      board.items = board.items.map((entry) => (entry.id === itemId ? { ...entry, decision, column: decision.value === "go" ? "planned" : "done", updatedAt: at } : entry));
      board.updatedAt = at;
      return { ok: true };
    }
    return undefined;
  };
}
