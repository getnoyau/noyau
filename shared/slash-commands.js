// SPDX-License-Identifier: AGPL-3.0-only
// Commandes natives des CLI, proposées dans la saisie du mode conversation (envoyées telles quelles au terminal).
const CLAUDE = [
  ["/btw", "question", "Question rapide à côté, sans interrompre ni polluer le travail en cours"],
  ["/compact", "consigne", "Résume la conversation pour libérer du contexte"],
  ["/clear", "", "Repart d'une conversation vide (le contexte actuel est oublié)"],
  ["/context", "", "Affiche l'occupation du contexte"],
  ["/model", "modèle", "Change de modèle (opus, sonnet, haiku…)"],
  ["/usage", "", "Affiche les quotas d'utilisation du compte"],
  ["/cost", "", "Affiche le coût et la durée de la session"],
  ["/status", "", "Affiche version, modèle, compte et connexions"],
  ["/memory", "", "Ouvre les fichiers de mémoire CLAUDE.md"],
  ["/resume", "", "Reprend une conversation précédente"],
  ["/rewind", "", "Revient à un point antérieur de la conversation ou du code"],
  ["/review", "", "Demande une relecture du code modifié"],
  ["/init", "", "Crée un CLAUDE.md décrivant le projet"],
  ["/agents", "", "Gère les sous-agents"],
  ["/mcp", "", "Gère les serveurs MCP"],
  ["/permissions", "", "Affiche ou modifie les autorisations d'outils"],
  ["/config", "", "Ouvre les réglages du CLI"],
  ["/export", "", "Exporte la conversation"],
  ["/doctor", "", "Vérifie l'installation du CLI"],
  ["/help", "", "Liste toutes les commandes disponibles"],
  ["/exit", "", "Quitte le CLI (Noyau peut le relancer)"],
];
const CODEX = [
  ["/model", "", "Change de modèle et de niveau de raisonnement"],
  ["/compact", "", "Résume la conversation pour libérer du contexte"],
  ["/new", "", "Repart d'une conversation vide"],
  ["/status", "", "Affiche modèle, quotas et configuration"],
  ["/approvals", "", "Change ce que Codex peut faire sans demander"],
  ["/review", "", "Demande une relecture des changements"],
  ["/diff", "", "Affiche les modifications git en cours"],
  ["/init", "", "Crée un AGENTS.md décrivant le projet"],
  ["/mcp", "", "Liste les outils MCP"],
  ["/mention", "fichier", "Joint un fichier à la conversation"],
  ["/quit", "", "Quitte le CLI (Noyau peut le relancer)"],
];
// Relevées dans le menu « / » d'Antigravity CLI 1.5 (les compétences installées n'y figurent pas).
const ANTIGRAVITY = [
  ["/btw", "question", "Question rapide à côté, sans interrompre le travail en cours"],
  ["/compact", "", "Résume la conversation pour libérer du contexte"],
  ["/clear", "", "Repart d'une conversation vide"],
  ["/context", "", "Affiche l'occupation du contexte"],
  ["/model", "modèle", "Change de modèle, ou lance un seul message sur un autre modèle"],
  ["/effort", "", "Change le niveau de raisonnement"],
  ["/usage", "", "Affiche les quotas des modèles"],
  ["/credits", "", "Affiche les crédits restants"],
  ["/plan", "tâche", "Planifie soigneusement avant d'exécuter"],
  ["/goal", "objectif", "Travaille jusqu'à ce que l'objectif soit atteint"],
  ["/grill-me", "", "T'interroge pour aligner un plan"],
  ["/learn", "", "Tire des règles réutilisables des réussites et corrections récentes"],
  ["/diff", "", "Affiche les modifications en cours, tour par tour"],
  ["/codesearch", "recherche", "Cherche dans le code du projet"],
  ["/open", "fichier", "Ouvre un fichier ou liste les fichiers modifiés"],
  ["/artifact", "", "Affiche et relit les artefacts"],
  ["/copy", "", "Copie la dernière réponse"],
  ["/rewind", "", "Revient à un message précédent"],
  ["/fork", "", "Crée une branche de la conversation à ce point"],
  ["/resume", "", "Reprend une conversation précédente"],
  ["/rename", "nom", "Renomme la conversation"],
  ["/browser", "tâche", "Lance un agent navigateur"],
  ["/boost", "tâche", "Lance l'orchestrateur multi-agents Boost"],
  ["/teamwork", "tâche", "Confie un gros projet à une équipe d'agents"],
  ["/swarm", "tâche", "Plusieurs agents en parallèle sur une tâche (gourmand en quota)"],
  ["/schedule", "consigne", "Lance une consigne à intervalle régulier ou à heure fixe"],
  ["/tasks", "", "Affiche les tâches en arrière-plan"],
  ["/agents", "", "Liste les agents personnalisés"],
  ["/skills", "", "Liste les compétences disponibles"],
  ["/mcp", "", "Gère les serveurs MCP"],
  ["/plugin", "", "Gère les extensions"],
  ["/hooks", "", "Gère les hooks"],
  ["/permissions", "", "Gère les autorisations d'outils"],
  ["/add-dir", "dossier", "Ajoute un dossier à l'espace de travail"],
  ["/projects", "", "Crée et modifie les projets"],
  ["/thinking", "", "Affiche ou masque le raisonnement complet"],
  ["/config", "", "Ouvre les réglages du CLI"],
  ["/changelog", "", "Affiche les nouveautés"],
  ["/feedback", "", "Envoie un retour sur l'agent"],
  ["/help", "", "Liste toutes les commandes disponibles"],
  ["/exit", "", "Quitte le CLI (Noyau peut le relancer)"],
];
const LISTS = { claude: CLAUDE, "claude-design": CLAUDE, codex: CODEX, antigravity: ANTIGRAVITY };

export function slashCommands(assistant) {
  return (LISTS[assistant] || []).map(([name, args, description]) => ({ name, args, description }));
}

// Menu ouvert tant que le message est « /mot » sans espace : la commande n'est pas encore choisie.
export function slashSuggestions(assistant, draft) {
  const match = /^\/([\w-]*)$/.exec(String(draft || ""));
  if (!match) return [];
  const query = match[1].toLowerCase();
  const list = slashCommands(assistant);
  return [...list.filter((item) => item.name.slice(1).startsWith(query)), ...list.filter((item) => !item.name.slice(1).startsWith(query) && item.name.includes(query))];
}

export function isSlashCommand(text) {
  return /^\/[\w-]+(?:\s|$)/.test(String(text || "").trim()) && !String(text).trim().includes("\n");
}
