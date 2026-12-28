// SPDX-License-Identifier: AGPL-3.0-only
// French copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "L'espace de travail auto-hébergé de vos agents IA.", accent: "L'espace de travail", lead: "Claude Code, Codex et 25+ moteurs, sur votre machine." },
    demo: "Essayer la démo",
    platforms: { web: "Application web mobile" },
    points: { engines: "Vos abonnements, tous les moteurs.", review: "Un second modèle vérifie le travail.", browser: "Des agents qui vont sur le web." },
    trust: ["Open source", "Auto-hébergé", "Zéro télémétrie"],
    now: {
      computer: {
        title: "Vos agents utilisent votre ordinateur, comme vous.",
        points: ["N'importe quelle appli, n'importe quel réglage système.", "Supervisé : vous approuvez un plan. Ou autonome.", "Touchez la souris et l'écran est de nouveau à vous.", "Captchas et connexions viennent à vous, même sur votre téléphone."],
        note: "Désactivé par défaut. Linux et macOS ; pas encore avec l'installation Windows habituelle.",
        cta: "Contrôle de l'ordinateur",
      },
      voice: { title: "Parlez à Noyau.", text: "Il ouvre des pages, répond à partir de vos données et propose un agent pour le reste." },
      playbooks: { title: "Un travail qui se vérifie tout seul.", text: "Les playbooks vérifient chaque étape et reprennent après un plantage. Les missions ne calent jamais." },
      plugins: { title: "Des plugins, comme Social.", text: "Comptes, calendrier de publication, audit et tendances, dans un seul plugin." },
      soon: "Vidéo bientôt disponible",
    },
  },
  scenes: {
    label: "Noyau, scène par scène", play: "Lecture", pause: "Pause", seek: "Position dans la scène", speed: "Vitesse double",
    tabs: { merge: "Un seul écran", tasks: "Les tâches", flows: "Les workflows", away: "La nuit", quota: "Les quotas", handoff: "Le relais", notes: "Les notes", plugins: "Les plugins", team: "L'équipe", phone: "Le téléphone" },
    caps: {
      merge: "Un seul écran pour tous.",
      tasks: "Vos tickets, faits par vos agents.",
      flows: "Fixez l'objectif, les étapes suivent.",
      away: "Ils travaillent en votre absence.",
      quota: "Plus de quota ? Compte suivant.",
      handoff: "Les agents se passent le relais.",
      notes: "Vos notes Obsidian, dans les deux sens.",
      plugins: "N'ajoutez que l'utile.",
      team: "Toute l'équipe, un seul Noyau.",
      phone: "Depuis votre téléphone.",
    },
    says: {
      merge: ["Cinq terminaux ouverts.", "Noyau les *réunit*.", "Tout sur *un seul écran*."],
      tasks: ["Écrivez la tâche.", "Faites-la *avancer*.", "Branche, PR et tests *sur la carte*.", "Un second modèle *voit l'erreur*."],
      flows: ["Choisissez *un objectif*.", "Appliquez-le *au projet*.", "Les étapes *s'enchaînent*.", "Vous gardez *le dernier mot*."],
      away: ["Décrivez *le travail*.", "Noyau *le répartit*.", "Ça avance *pendant la nuit*.", "Au matin, *le bilan*."],
      quota: ["Quota *atteint* ?", "Noyau passe *au compte suivant*.", "La mémoire *suit*.", "Vos quotas, *en direct*."],
      handoff: ["Montez *une équipe*.", "Les agents *s'écrivent*.", "Vous voyez *chaque échange*."],
      notes: ["Écrivez dans *Obsidian*.", "La note arrive *dans Noyau*.", "Reliez *votre coffre* une fois.", "Tout suit *dans les deux sens*."],
      plugins: ["Un besoin *en plus* ?", "Ajoutez *un plugin*.", "Actif *tout de suite*."],
      team: ["Quelqu'un *s'inscrit*.", "Choisissez *ses droits*.", "Validez.", "Toute l'équipe, *un seul Noyau*."],
      phone: ["Un agent *attend votre réponse*.", "Un geste *suffit*.", "Le travail *continue*.", "Le bureau *suit*."],
    },
  },
};
