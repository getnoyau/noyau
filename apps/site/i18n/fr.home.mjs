// SPDX-License-Identifier: AGPL-3.0-only
// French copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Auto-hébergé · Gratuit", title: "Pilotez tous vos agents IA depuis un seul cockpit.", accent: "un seul cockpit", lead: "Claude Code, Codex, Gemini et plus de 25 moteurs travaillent côte à côte sur votre propre machine. Suivez-les, validez ce qui compte et livrez, depuis votre bureau ou votre téléphone." },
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
    section: { kicker: "Le produit", title: "Voyez-le à l'œuvre.", accent: "Scène par scène.", lead: "C'est la vraie interface, dessinée en direct : vos agents, leur avancée et les décisions qui vous attendent." },
    label: "Noyau, scène par scène", play: "Lecture", pause: "Pause",
    tabs: [["cockpit", "Cockpit"], ["models", "Tous les moteurs"], ["board", "Tableau et Git"], ["plans", "Plans de nuit"], ["multi", "Multichat"], ["browser", "Navigateur de mission"]],
    caps: {
      cockpit: ["Tous vos agents, un seul cockpit.", "Le fil au centre, son plan et ses changements sur le côté."],
      models: ["Changez de moteur en cours de fil.", "Choisissez un autre modèle ou moteur ; le fil garde sa mémoire."],
      board: ["Le tableau suit le code.", "Branche, PR, CI et revue par un second modèle sur chaque carte."],
      plans: ["Décrivez-le ce soir. Lisez le résultat demain.", "Noyau découpe le travail en étapes et les exécute pendant que vous dormez."],
      multi: ["Quatre panneaux, à composer.", "Des fils de projets différents, et un module à côté."],
      browser: ["L'agent pilote un vrai navigateur.", "Vous suivez en direct, épinglez une note ou prenez le volant."],
    },
    you: "vous", today: "Aujourd'hui", message: "Message", effort: "élevé", agentsLabel: "Agents",
    status: { working: "en cours", waiting: "vous attend", done: "terminé" },
    agents: { checkout: "Paiement en un geste", e2e: "Tests de bout en bout", a11y: "Accessibilité", billing: "Facturation Stripe", api: "API publique v2", articles: "Articles de lancement" },
    cockpit: { ask: "Ajoutez Apple Pay et Google Pay au paiement. Gardez la carte bancaire en solution de repli.", reply: "Une seule PaymentSheet pour les trois moyens, avec le bouton natif de chaque plateforme. J'écris les tests.", done: "Terminé et testé sur iPhone et Pixel, mode sombre compris.", overview: "Vue d'ensemble", history: "Historique", plan: "Plan", steps: ["Lire le parcours de paiement", "Ajouter une PaymentSheet commune", "Brancher Apple Pay et Google Pay", "Lancer les tests de bout en bout"], pending: "Vous attend", question: "Faut-il rembourser les frais de service en cas d'annulation tardive ?", later: "Plus tard", answer: "Répondre", answered: "répondu", changes: "Changements" },
    models: { progress: "Les abonnements annuels sont en place. Avoirs au prorata : 14 cas sur 22 couverts.", switchHint: "Même fil, même mémoire : le moteur suivant reprend là où le précédent s'est arrêté.", more: "Plus d'options", switched: "Désormais sur Codex", kept: "Mémoire et contexte conservés", resume: "Je reprends au cas 15 : les remboursements après un changement d'offre, puis les factures.", memory: "Conservé", notes: ["Plan et questions ouvertes", "Fichiers modifiés sur cette branche", "Leçons et conventions du projet"], hint: "Chaque moteur lit le même fil et la même mémoire de projet." },
    board: { board: "Tableau", list: "Liste", missions: "Missions", dev: "Développeur", plain: "Mots simples", cols: ["À faire", "En cours", "À valider", "Terminé"], tags: ["a11y", "contenu"], cards: ["Apple Pay et Google Pay", "Test lecteur d'écran", "Brouillon d'article", "Pagination API v2", "Abonnements annuels", "Factures PDF"], reviewing: "En revue", approved: "Approuvée", checking: "En vérification", ok: "Tout est bon", merged: "fusionné", shipped: "Livré", plainWorking: "Changements en cours", plainReady: "Changements prêts · contrôles réussis" },
    plans: { overnight: "Cette nuit", all: "Tous les plans", title: "API publique v2, de bout en bout", running: "En cours", window: "23:00 → 07:00", autonomous: "Avance sans rien demander", engines: "Claude et Codex", parts: ["Pagination par curseur", "En-têtes rate limit", "Référence OpenAPI", "Exemples SDK", "Entrée du changelog"], status: { done: "Terminé", run: "En cours", review: "En relecture", todo: "En attente" }, pace: "Le créneau de cette nuit", paceNote: "3 étapes sur 5 terminées", morning: "Votre résumé du matin est prêt", morningNote: "4 étapes terminées, 1 à valider" },
    multi: { layout: "Disposition", addModule: "Module", module: "Tableau", cardA: "Référence OpenAPI", cardB: "Limites de débit", cells: [["Adaptez le bouton de paiement au mode sombre", "Les boutons natifs suivent désormais le thème du système sur les deux plateformes."], ["Rédigez l'e-mail de remboursement", "Brouillon prêt, avec le montant au prorata et la prochaine date de facturation."], ["Transformez les notes de version en article", ""]] },
    browser: { live: "En direct", drives: "L'agent pilote", you: "Vous pilotez", mission: "Mission", goal: "Vérifiez la page de lancement sur mobile et corrigez ce qui casse.", steps: ["Page de lancement ouverte en 390 px", "Clic sur « Essai gratuit »", "Bouton trouvé sous la ligne de flottaison", "Déplacement au-dessus des tarifs"], note: "Gardez le bouton vert", takeOver: "Prendre la main" },
    phone: { notif: "attend votre accord : git merge", now: "maintenant", ask: "Fusionnez le paiement en un geste dès que la revue est passée.", review: "La revue est passée sur Codex. Je vous demanderai avant de fusionner.", permission: "autorisation", request: "L'agent demande à exécuter :", allow: "Autoriser", deny: "Refuser", allowed: "autorisé", merged: "Fusionné, commit" },
  },
};
