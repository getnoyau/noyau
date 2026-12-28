// SPDX-License-Identifier: AGPL-3.0-only
// Dutch copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "De self-hosted workspace voor je AI-agents.", accent: "self-hosted workspace", lead: "Claude Code, Codex en 25+ engines, op je eigen machine." },
    demo: "Probeer de demo",
    platforms: { web: "Webapp op je telefoon" },
    points: { engines: "Jouw abonnementen, elke engine.", review: "Een tweede model controleert het werk.", browser: "Agents die het web gebruiken." },
    trust: ["Open source", "Self-hosted", "Nul telemetrie"],
    now: {
      computer: {
        title: "Je agents gebruiken je computer, zoals jij dat doet.",
        points: [
          "Elke app, elke systeeminstelling.",
          "Onder toezicht: jij keurt een plan goed. Of autonoom.",
          "Raak de muis aan en het scherm is weer van jou.",
          "Captcha's en logins komen naar jou, ook op je telefoon."
        ],
        note: "Standaard uit. Linux en macOS; nog niet met de gewone Windows-installatie.",
        cta: "Computerbediening"
      },
      voice: {
        title: "Praat met Noyau.",
        text: "Het opent pagina's, antwoordt uit je data en biedt een agent aan voor de rest."
      },
      playbooks: {
        title: "Werk dat zichzelf controleert.",
        text: "Playbooks controleren elke stap en gaan na een crash verder. Missies lopen nooit vast."
      },
      plugins: {
        title: "Plugins, zoals Social.",
        text: "Accounts, een publicatiekalender, een audit en trends, in één plugin."
      },
      soon: "Video binnenkort"
    },
  },
  scenes: {
    label: "Noyau, scène voor scène", play: "Afspelen", pause: "Pauzeren", seek: "Positie in de scène", speed: "Dubbele snelheid",
    tabs: { merge: "Eén scherm", tasks: "Taken", flows: "Workflows", away: "'s Nachts", quota: "Quota", handoff: "Overdracht", notes: "Notities", plugins: "Plug-ins", team: "Team", phone: "Telefoon" },
    caps: {
      merge: "Eén scherm voor allemaal.",
      tasks: "Jouw tickets, gedaan door je agents.",
      flows: "Kies het doel, de stappen volgen.",
      away: "Ze werken door als jij weg bent.",
      quota: "Quota op? Volgend account.",
      handoff: "Agents dragen werk aan elkaar over.",
      notes: "Je Obsidian-notities, in beide richtingen.",
      plugins: "Voeg alleen toe wat je nodig hebt.",
      team: "Het hele team, één Noyau.",
      phone: "Vanaf je telefoon.",
    },
    says: {
      merge: ["Vijf open terminals.", "Noyau brengt ze *samen*.", "Alles op *één scherm*."],
      tasks: ["Schrijf de taak.", "Breng hem *in beweging*.", "Branch, PR en tests *op de kaart*.", "Een tweede model *ziet de fout*."],
      flows: ["Kies *een doel*.", "Pas het toe *op je project*.", "De stappen *volgen elkaar*.", "Jij houdt *het laatste woord*."],
      away: ["Beschrijf *het werk*.", "Noyau *verdeelt het*.", "Het gaat *'s nachts* door.", "'s Ochtends *het verslag*."],
      quota: ["Quota *op*?", "Noyau pakt *het volgende account*.", "Het geheugen *gaat mee*.", "Je quota, *live*."],
      handoff: ["Stel *een team* samen.", "Agents *schrijven elkaar*.", "Je ziet *elk bericht*."],
      notes: ["Schrijf in *Obsidian*.", "De notitie komt *in Noyau*.", "Koppel *je vault* één keer.", "Sync *in beide richtingen*."],
      plugins: ["Iets *extra's* nodig?", "Voeg *een plug-in* toe.", "*Meteen* actief."],
      team: ["Iemand *meldt zich aan*.", "Kies *de rechten*.", "Keur goed.", "Het hele team, *één Noyau*."],
      phone: ["Een agent *wacht op je antwoord*.", "Eén tik *is genoeg*.", "Het werk *gaat door*.", "Je bureau *volgt*."],
    },
  },
};
