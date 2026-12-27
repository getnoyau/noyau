// SPDX-License-Identifier: AGPL-3.0-only
// Mission boards of the demo: an agent with two of them, one waiting for an answer, one finished and one whose agent is gone.
import { missionSteps, summarizeSteps } from "../../../../packages/shared/mission-steps.js";
import { inEnglish } from "./demo-english.js";

const MIN = 60_000;
const step = (id, title, status, extra = {}) => ({ id, title, status, proof: {}, note: "", ...extra });

const BOARDS = [
  { boardId: "one-tap", projectId: "atlas", sessionId: "demo-atlas-checkout", title: "Paiement en un geste", minutes: 1, features: [
    step("sheet", "Feuille de paiement commune", "done", { proof: { test: "npm test payment", commit: "4f2a91c0" } }),
    step("wallets", "Apple Pay et Google Pay", "done", { proof: { test: "npm run e2e checkout" } }),
    step("dark", "Thème sombre", "inProgress"),
  ] },
  { boardId: "cancellations", projectId: "atlas", sessionId: "demo-atlas-tests", title: "Annulations et remboursements", minutes: 3, features: [
    step("free", "Annulation gratuite", "done", { proof: { commit: "9be01d44" } }),
    step("late", "Annulation tardive", "blocked", { question: { text: "L'annulation tardive doit-elle rembourser les frais de service ?", choices: ["Oui, en entier", "Non"] } }),
  ] },
  { boardId: "annual-plans", projectId: "orbit", sessionId: "demo-orbit-perf", title: "Temps de chargement du tableau de bord", minutes: 140, features: [
    step("measure", "Mesurer chaque page", "done"), step("cache", "Mettre les graphiques en cache", "inProgress"),
  ] },
  { boardId: "import", projectId: "helix", sessionId: null, agentName: "Import historique", title: "Reprendre l'historique des données", minutes: 2900, features: [
    step("read", "Lire les anciens fichiers", "done"), step("check", "Vérifier les totaux", "planned"),
  ] },
  { boardId: "launch", projectId: "lumen", sessionId: "demo-lumen-blog", title: "Articles de lancement", minutes: 260, features: [
    step("draft", "Rédiger les articles", "done"), step("publish", "Programmer la publication", "done"),
  ] },
];

export function createMissionsDemo({ now, projects }) {
  const answered = new Set();
  const boardOf = ({ minutes, features, ...board }) => ({
    ...board,
    updatedAt: new Date(now() - minutes * MIN).toISOString(),
    features: features.map((feature) => (answered.has(`${board.boardId}/${feature.id}`) ? { ...feature, status: "inProgress", question: undefined } : feature)),
  });
  const list = () => BOARDS.map(boardOf).map(({ features, sessionId, ...board }) => ({
    ...board,
    ...summarizeSteps(missionSteps({ features })),
    features: features.map(({ id, title, status, question }) => ({ id, title, status, ...(question ? { question } : {}) })),
    sessionId,
    isRunning: Boolean(sessionId),
    projectName: projects().find((project) => project.id === board.projectId)?.name || board.projectId,
    canAnswer: true,
  }));
  return {
    list: () => inEnglish({ missions: list() }),
    attention: () => ({ questions: list().reduce((sum, mission) => sum + mission.features.filter((feature) => feature.question).length, 0) }),
    board: (projectId, boardId) => {
      const found = BOARDS.find((board) => board.projectId === projectId && board.boardId === boardId);
      if (!found) return null;
      const board = boardOf(found);
      return inEnglish({ id: board.boardId, title: board.title, updatedAt: board.updatedAt, features: board.features });
    },
    answer: (boardId, featureId) => { answered.add(`${boardId}/${featureId}`); },
  };
}
