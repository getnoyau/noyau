// SPDX-License-Identifier: AGPL-3.0-only
// French copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Auto-hébergé · Multi-utilisateur", title: "L'espace de travail auto-hébergé de vos agents IA.", accent: "espace de travail", lead: "Pilotez Claude Code, Codex et 25+ moteurs IA sur votre machine — seul ou en équipe, du PC au téléphone." },
    jobs: {
      kicker: "Fait pour le vrai travail", title: "Du premier prompt", accent: "à la branche fusionnée.",
      lead: "Les développeurs voient les branches, les pull requests et la CI. Les autres suivent la même avancée en mots simples : c'est le profil choisi à l'installation qui décide.",
      items: {
        board: ["Tableau", "Chaque carte connaît sa branche.", "Branche, pull request, CI et revue s'affichent sur la carte pendant que l'agent travaille, et la carte avance toute seule."],
        plans: ["Plans", "Passez le relais le soir.", "Décrivez le travail, vérifiez les étapes, et Noyau les exécute dans le créneau horaire que vous fixez."],
        review: ["Revue", "Un second modèle vérifie le travail.", "Un autre moteur relit chaque changement avant qu'il ne vous parvienne et classe les corrections par gravité."],
        browser: ["Navigateur de mission", "Des agents qui vont sur le web.", "L'agent pilote un vrai navigateur sous vos yeux. Épinglez une note sur la page, ou prenez la main en un clic."],
        multichat: ["Multichat", "Quatre fils, un seul écran.", "Suivez côte à côte les agents de plusieurs projets, avec vos notes, le tableau ou votre agenda dans le panneau voisin."],
        team: ["Équipe", "Un seul serveur pour toute l'équipe.", "Comptes, SSO et bacs à sable sur votre propre matériel. Chacun a ses agents, vous gardez les clés."],
      },
    },
    trust: {
      kicker: "Chez vous, pour de bon", title: "Rien à croire sur parole.", accent: "Vérifiez par vous-même.",
      items: [
        ["Auto-hébergé", "Noyau tourne sur votre machine ou votre serveur. Votre code, vos prompts et votre mémoire ne passent jamais par nos serveurs."],
        ["Open source", "AGPL-3.0. Lisez chaque ligne, forkez-le ou auditez-le avant de l'installer."],
        ["Signé", "Applications de bureau signées et notarisées, tags de version signés, et un installateur qui refuse tout ce qui n'est pas signé."],
        ["Gratuit", "Toutes les fonctions sont gratuites sur votre propre matériel. Noyau Connect, l'accès à distance sans VPN, est la seule option payante."],
      ],
    },
    compareCta: "Voir la comparaison complète",
  },
  scenes: {
    section: { kicker: "Le produit", title: "Voyez-le à l'œuvre.", accent: "Scène par scène.", lead: "Enregistré dans l’app, en mode démo : vos agents, leur avancement et les décisions qui vous attendent." },
    label: "Noyau, scène par scène", play: "Lecture", pause: "Pause",
    tabs: [["cockpit", "Agents"], ["models", "Tous les moteurs"], ["board", "Tableau et Git"], ["plans", "Plans de nuit"], ["multi", "Multichat"], ["browser", "Navigateur de mission"]],
    caps: {
      cockpit: ["Tous vos agents au même endroit.", "La conversation au centre, sa vue d’ensemble sur le côté."],
      models: ["Changez de moteur en cours de fil.", "Choisissez un autre modèle ou moteur ; le fil garde sa mémoire."],
      board: ["Le tableau suit le code.", "Branche, PR, CI et revue par un second modèle sur chaque carte."],
      plans: ["Décrivez-le ce soir. Lisez le résultat demain.", "Noyau découpe le travail en étapes et les exécute pendant que vous dormez."],
      multi: ["Quatre panneaux, à composer.", "Des fils de projets différents, et un module à côté."],
      browser: ["L'agent pilote un vrai navigateur.", "Vous suivez en direct, épinglez une note ou prenez le volant."],
    },
  },
};
