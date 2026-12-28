// SPDX-License-Identifier: AGPL-3.0-only
// Italian copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "Lo spazio di lavoro self-hosted per i tuoi agenti IA.", accent: "Lo spazio di lavoro self-hosted", lead: "Claude Code, Codex e oltre 25 motori, sulla tua macchina." },
    demo: "Prova la demo",
    platforms: { web: "App web per telefono" },
    points: { engines: "I tuoi abbonamenti, qualsiasi motore.", review: "Un secondo modello controlla il lavoro.", browser: "Agenti che usano il web." },
    trust: ["Open source", "Self-hosted", "Zero telemetria"],
    now: {
      computer: {
        title: "I tuoi agenti usano il tuo computer, come faresti tu.",
        points: ["Qualsiasi app, qualsiasi impostazione di sistema.", "Supervisionato: approvi un piano. Oppure autonomo.", "Tocca il mouse e lo schermo torna tuo.", "Captcha e accessi arrivano a te, anche sul telefono."],
        note: "Disattivato di default. Linux e macOS; non ancora con l'installazione Windows standard.",
        cta: "Controllo del computer",
      },
      voice: { title: "Parla con Noyau.", text: "Apre pagine, risponde dai tuoi dati e propone un agente per il resto." },
      playbooks: { title: "Un lavoro che si controlla da solo.", text: "I playbook verificano ogni passaggio e riprendono dopo un crash. Le missioni non si bloccano mai." },
      plugins: { title: "Plugin, come Social.", text: "Account, calendario di pubblicazione, audit e tendenze, in un solo plugin." },
      soon: "Video in arrivo",
    },
  },
  scenes: {
    label: "Noyau, scena dopo scena", play: "Riproduci", pause: "Pausa", seek: "Posizione nella scena", speed: "Velocità doppia",
    tabs: { merge: "Uno schermo", tasks: "Attività", flows: "Flussi", away: "Di notte", quota: "Quote", handoff: "Passaggi", notes: "Note", plugins: "Plugin", team: "Team", phone: "Telefono" },
    caps: {
      merge: "Un solo schermo per tutti.",
      tasks: "I tuoi ticket, svolti dai tuoi agenti.",
      flows: "Fissa l'obiettivo, i passi seguono.",
      away: "Lavorano anche quando non ci sei.",
      quota: "Quota finita? Account successivo.",
      handoff: "Gli agenti si passano il lavoro.",
      notes: "Le tue note Obsidian, nei due sensi.",
      plugins: "Aggiungi solo ciò che serve.",
      team: "Tutto il team, un solo Noyau.",
      phone: "Dal tuo telefono.",
    },
    says: {
      merge: ["Cinque terminali aperti.", "Noyau li *riunisce*.", "Tutto su *un solo schermo*."],
      tasks: ["Scrivi l'attività.", "Falla *partire*.", "Branch, PR e test *sulla scheda*.", "Un secondo modello *vede l'errore*."],
      flows: ["Scegli *un obiettivo*.", "Applicalo *al progetto*.", "I passi *si susseguono*.", "L'ultima parola *è tua*."],
      away: ["Descrivi *il lavoro*.", "Noyau *lo divide*.", "Va avanti *di notte*.", "Al mattino, *il resoconto*."],
      quota: ["Quota *finita*?", "Noyau passa *all'account successivo*.", "La memoria *lo segue*.", "Le tue quote, *in diretta*."],
      handoff: ["Crea *un team*.", "Gli agenti *si scrivono*.", "Vedi *ogni messaggio*."],
      notes: ["Scrivi in *Obsidian*.", "La nota arriva *in Noyau*.", "Collega *il tuo vault* una volta.", "Si sincronizza *nei due sensi*."],
      plugins: ["Serve *altro*?", "Aggiungi *un plugin*.", "Attivo *subito*."],
      team: ["Qualcuno *si iscrive*.", "Scegli *i permessi*.", "Approva.", "Tutto il team, *un solo Noyau*."],
      phone: ["Un agente *attende la tua risposta*.", "Basta *un tocco*.", "Il lavoro *continua*.", "La scrivania *segue*."],
    },
  },
};
