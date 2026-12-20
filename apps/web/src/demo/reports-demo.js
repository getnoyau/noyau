// SPDX-License-Identifier: AGPL-3.0-only
import { localized } from "./demo-english.js";

// Reports tab of Orbit in the demo: the figures and reports its agents track. Atlas has none, so it shows no such tab.
const PROJECT = "orbit";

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
  const agent = (id) => ({ agentId: id, agentName: sessions.find((session) => session.id === id)?.name || "Orbit" });
  // Minutes since the last update; older holds earlier values, one per week before the previous one.
  const kpi = (label, value, note, previous = null, changedAgo = 1_440, { updatedAgo = 12, older = [] } = {}) => ({
    label, value, note, updatedAt: iso(updatedAgo),
    ...(previous ? {
      previous, changedAt: iso(changedAgo),
      history: [...older, previous, value].map((entry, index, all) => ({ value: entry, at: iso(changedAgo + (all.length - 1 - index) * 10_080) })),
    } : {}),
  });
  return [
    {
      id: "launch", title: "Lancement v2", ...agent("demo-orbit-billing"), updatedAt: iso(12),
      kpis: [
        kpi("Inscriptions (7 j)", "312", "+18 % en une semaine", "264", 12, { older: ["171", "208", "226"] }),
        kpi("Essai vers payant", "6,4 %", "objectif 8 %", "5,9 %", 2_880),
        kpi("Revenu mensuel", "18 420 €", "+2 130 € ce mois", "16 290 €"),
        kpi("Résiliations", "2,1 %", "par mois", "2,4 %"),
      ],
      reports: [
        { id: "benchmark", title: "Comparatif tarifaire de six concurrents", date: iso(1_440), rows: [["Prix médian, offre équipe", "24 € par mois"], ["Orbit, nouvelle offre Équipe", "19 € par mois"], ["Remise annuelle moyenne", "17 %"]] },
        { id: "cohorts", title: "Conversion des essais, cohortes d'octobre et novembre", date: iso(4_320), rows: [["Essais démarrés", "1 980"], ["Passés en payant", "127"], ["Taux de conversion", "6,4 %"]] },
      ],
    },
    {
      id: "audience", title: "Audience", ...agent("demo-orbit-billing"), updatedAt: iso(55),
      kpis: [
        kpi("Visiteurs (7 j)", "8 940", "hors robots", "8 110", 55),
        kpi("Sites qui font un lien", "57", "", "52", 8_600, { updatedAgo: 40_000 }),
        kpi("Abonnés, tous réseaux", "12 480", "quatre comptes", "12 530"),
        kpi("Prospects contactés", "94", "dont 11 réponses et 3 rendez-vous pris ; les relances partent après cinq jours sans réponse", "84"),
        kpi("Canal le plus actif", "Recherche naturelle, 61 % des visites", ""),
      ],
      reports: [],
    },
    {
      id: "perf", title: "Tableau de bord en moins d'une seconde", ...agent("demo-orbit-perf"), updatedAt: iso(140),
      kpis: [
        kpi("Affichage médian", "1,4 s", "objectif 1 s, 2,9 s au départ", "1,9 s", 300),
        kpi("Requêtes au chargement", "23", "41 au départ", "41", 3_100),
        kpi("JavaScript chargé", "412 Ko", "-38 %", "664 Ko", 900),
      ],
      reports: [{ id: "lighthouse", title: "Mesures de chargement avant et après", date: iso(300), rows: [["Affichage médian", "2,9 s → 1,4 s"], ["Requêtes", "41 → 23"], ["JavaScript", "664 Ko → 412 Ko"]] }],
    },
  ].map(localized);
}

export function createReportsDemo({ now = () => Date.now(), sessions = () => [] } = {}) {
  let boards = null;
  return function reports(projectId) {
    if (projectId !== PROJECT) return { boards: [] };
    boards ||= demoBoards(now(), sessions()).map((board) => ({ ...board, reports: board.reports.map(({ rows, ...report }) => ({ ...report, file: `${report.id}.html`, url: reportUrl(report.title, rows) })) }));
    return { boards };
  };
}
