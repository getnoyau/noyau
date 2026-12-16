// SPDX-License-Identifier: AGPL-3.0-only
// French copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "L'espace de travail auto-hébergé de vos agents IA.", accent: "espace de travail", lead: "Claude Code, Codex et 25+ moteurs, sur votre machine." },
    demo: "Essayer la démo",
    platforms: { web: "Application web mobile" },
    points: { engines: "Vos abonnements, tous les moteurs.", review: "Un second modèle vérifie le travail.", browser: "Des agents qui vont sur le web." },
    trust: ["Open source", "Auto-hébergé", "Zéro télémétrie"],
  },
  scenes: {
    label: "Noyau, scène par scène", play: "Lecture", pause: "Pause",
    caps: {
      merge: "Un seul écran pour tous.",
      away: "Ils travaillent en votre absence.",
      quota: "Plus de quota ? Compte suivant.",
      handoff: "Les agents se passent le relais.",
      phone: "Depuis votre téléphone.",
    },
    mergeLead: "Chaque agent, son moteur, son quota et ce qu'il attend, au même endroit. Répondez depuis votre bureau ou votre téléphone.",
    states: { working: "Travaille", waiting: "Vous attend", done: "Terminé" },
    chat: { ask: "Ajoute Apple Pay au paiement.", did: "C'est fait. 48 tests passent.", ship: "Livre.", shipped: "Pull request ouverte, CI au vert." },
    plan: ["Exporter les factures", "Écrire les tests", "Relire le code", "Ouvrir la pull request"],
    quota: { before: "14 tests passent. Je continue.", note: "Plus de quota sur Perso. Passage sur Équipe.", after: "Même fil, même mémoire. Je reprends.", accounts: ["Perso", "Équipe"] },
    handoff: { ask: "La page de doc est en ligne. Tu peux la tester ?", reply: "Les deux exemples marchent." },
    phone: { ask: "Lancer le test de paiement ?", allow: "Autoriser", deny: "Refuser", reply: "C'est lancé." },
  },
};
