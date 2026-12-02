// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Textes des bulles de visite ; phone remplace text quand l'ancre du téléphone diffère (menu •••, onglet Plus).
export function stepCopy(id, { phone = false, anchor = "" } = {}) {
  const copy = {
    "new-agent": [tr("Lancer un agent"), tr("Choisis un moteur (Claude, Codex, Antigravity…) et un dossier de code : l'agent travaille seul, tu suis et tu réponds quand il le demande.")],
    conversation: [tr("La conversation"), tr("Écris ici à l'agent. @ cite un autre agent ou une note, / ouvre les commandes, # lie une PR. Tes messages partent même s'il est occupé : ils attendent leur tour.")],
    terminal: [tr("Vue terminal"), anchor === "thread-more"
      ? tr("Le menu ••• bascule vers le vrai terminal de l'agent, change de moteur et montre le contexte encore libre.")
      : tr("Bascule entre la conversation lisible et le vrai terminal de l'agent, pour voir chaque commande qu'il lance.")],
    files: [tr("Fichiers du projet"), anchor === "thread-more"
      ? tr("Les fichiers partagés du projet sont dans le menu ••• : déposer, prévisualiser, envoyer à l'agent.")
      : tr("Les fichiers partagés du projet : déposer un document, le prévisualiser ou le donner à l'agent.")],
    quotas: [tr("Quotas des abonnements"), tr("Ce qu'il te reste sur chaque abonnement, par fenêtre de 5 heures et de 7 jours. Noyau prévient avant la limite et peut changer de moteur.")],
    projects: [tr("Projets"), tr("Un projet regroupe un dossier, ses agents, ses fichiers et ses tâches. Les agents d'un même projet se passent des messages et partagent leur mémoire.")],
    search: [tr("Recherche et commandes"), phone
      ? tr("Cherche un agent, un projet, une conversation ou un réglage, et lance une action.")
      : tr("Ctrl K, partout : agents, projets, conversations, réglages et actions, au clavier.")],
    settings: [tr("Réglages"), anchor === "more"
      ? tr("Les réglages sont dans l'onglet Plus : thème, notifications, moteurs, accès à distance.")
      : tr("Thème, notifications, moteurs, accès à distance et modules : tout se change ici.")],
    help: [tr("Aide toujours à portée"), anchor === "more"
      ? tr("L'aide est dans l'onglet Plus : fiches, petites visites et checklist de prise en main.")
      : tr("Rouvre la visite, les fiches et la checklist ici, ou avec la touche ? hors d'un champ de texte.")],
  };
  const [title, text] = copy[id] || [id, ""];
  return { title, text };
}

// Message quand l'étape vise un fil alors qu'aucun agent n'existe encore.
export const NO_THREAD_TEXT = () => tr("Cet écran apparaît dès que tu as lancé un premier agent.");

// Fiches du centre d'aide ; tour = mini-visite lancée par « Montre-moi ».
export function helpTopics() {
  return [
    { id: "agents", icon: "robot", tour: "agents", title: tr("Lancer un agent"), text: tr("« Nouvel agent » : un moteur, un dossier, une consigne. Chaque agent a son terminal et travaille avec ton propre abonnement."), keywords: ["nouvel", "session", "claude", "codex", "antigravity"] },
    { id: "conversation", icon: "chat", tour: "conversation", title: tr("Parler à un agent"), text: tr("Écris dans la conversation. @ cite un agent ou une note, / ouvre les commandes, # lie une PR. Les messages envoyés pendant qu'il travaille attendent leur tour."), keywords: ["message", "prompt", "composer", "mention"] },
    { id: "terminal", icon: "terminal", tour: "terminal", title: tr("Vue terminal"), text: tr("La même session en terminal brut : utile pour suivre une commande longue ou répondre à un programme interactif."), keywords: ["console", "tmux", "shell"] },
    { id: "files", icon: "folder", tour: "files", title: tr("Fichiers du projet"), text: tr("Dépose des documents dans le projet ; les agents les lisent et y déposent leurs livrables. Une corbeille garde 30 jours ce qui est supprimé."), keywords: ["document", "upload", "partage", "livrable"] },
    { id: "quotas", icon: "gauge", tour: "quotas", title: tr("Quotas des abonnements"), text: tr("Le reste de chaque abonnement sur 5 h et 7 jours. Le détail par jour s'ouvre d'un clic sur les quotas."), keywords: ["limite", "abonnement", "usage"] },
    { id: "projects", icon: "folder", tour: "projects", title: tr("Projets"), text: tr("Un dossier de code, ses agents, ses fichiers, ses tâches et sa carte des échanges entre agents."), keywords: ["dossier", "équipe", "carte"] },
    { id: "search", icon: "robot", tour: "search", title: tr("Copilote IA, recherche et commandes"), text: tr("Ctrl K (ou Ctrl J pour le mode IA direct / dictée) pilote Noyau en langage naturel : basculer un agent, archiver les inactifs, relayer une demande à un autre agent, ou chercher dans les conversations."), keywords: ["palette", "ctrl", "ia", "copilote", "voix", "raccourci", "clavier"] },
    { id: "settings", icon: "settings", tour: "settings", title: tr("Réglages"), text: tr("Apparence, notifications, comptes des moteurs, accès à distance, modules et profils."), keywords: ["thème", "notifications", "profil"] },
    { id: "phone", icon: "phone", title: tr("Sur le téléphone"), text: tr("Installe l'application ou ouvre Noyau dans le navigateur du téléphone : mêmes agents, mêmes conversations, notifications quand un agent t'attend."), keywords: ["mobile", "android", "iphone", "application"], action: "phone" },
    { id: "team", icon: "people", title: tr("Équipes d'agents"), text: tr("« Lancer une équipe » démarre plusieurs agents sur une même mission ; ils se répartissent le travail et se parlent."), keywords: ["plusieurs", "mission", "équipe"] },
  ];
}

export function checklistCopy(id) {
  return {
    engine: [tr("Connecter un moteur"), tr("Claude Code, Codex ou Antigravity, connecté avec ton abonnement.")],
    project: [tr("Créer un premier projet"), tr("Un dossier de code que les agents partagent.")],
    agent: [tr("Lancer un premier agent"), tr("Une tâche, un agent, dans ce projet.")],
    tour: [tr("Faire la visite guidée"), tr("Deux minutes pour repérer chaque écran.")],
    phone: [tr("Ouvrir Noyau sur le téléphone"), tr("Application ou navigateur, pour répondre de partout.")],
  }[id];
}
