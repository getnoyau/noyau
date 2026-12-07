// SPDX-License-Identifier: AGPL-3.0-only
// Italian copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Self-hosted · Gratis", title: "Tutti i tuoi agenti IA in un unico cockpit.", accent: "un unico cockpit", lead: "Claude Code, Codex, Gemini e oltre 25 motori lavorano fianco a fianco sulla tua macchina. Seguili, approva ciò che conta e rilascia, dalla scrivania o dal telefono." },
    jobs: {
      kicker: "Fatto per il lavoro vero", title: "Dal primo prompt", accent: "al branch unito.",
      lead: "Gli sviluppatori vedono branch, pull request e CI. Tutti gli altri vedono gli stessi progressi in parole semplici: decide il profilo che scegli all'installazione.",
      items: {
        board: ["Bacheca", "Ogni scheda conosce il suo branch.", "Branch, pull request, CI e revisione compaiono sulla scheda mentre l'agente lavora, e la scheda avanza da sola."],
        plans: ["Piani", "Affidaglielo per la notte.", "Descrivi il lavoro, controlla le parti e Noyau le esegue nella fascia oraria che hai scelto."],
        review: ["Revisione", "Un secondo modello controlla il lavoro.", "Un altro motore rivede ogni modifica prima che arrivi a te e ordina le correzioni per gravità."],
        browser: ["Browser di missione", "Agenti che usano il web.", "L'agente guida un vero browser mentre guardi. Lascia una nota sulla pagina o prendi il comando con un clic."],
        multichat: ["Multichat", "Quattro thread, un solo schermo.", "Segui gli agenti di più progetti affiancati, con note, bacheca o calendario nel riquadro accanto."],
        team: ["Team", "Un solo server per tutto il team.", "Account, SSO e sandbox sul tuo hardware. Ognuno ha i suoi agenti; le chiavi restano a te."],
      },
    },
    trust: {
      kicker: "Resta tuo", title: "Niente da prendere sulla fiducia.", accent: "Verifica tu stesso.",
      items: [
        ["Self-hosted", "Noyau gira sulla tua macchina o sul tuo server. Codice, prompt e memoria non passano mai dai nostri."],
        ["Open source", "AGPL-3.0. Leggi ogni riga, fai un fork o verificalo prima di installarlo."],
        ["Firmato", "App desktop firmate e notarizzate, tag di release firmati e un installer che rifiuta tutto ciò che non è firmato."],
        ["Gratis", "Ogni funzione è gratuita sul tuo hardware. Noyau Connect, l'accesso remoto senza VPN, è l'unica opzione a pagamento."],
      ],
    },
    compareCta: "Vedi il confronto completo",
  },
  scenes: {
    section: { kicker: "Il prodotto", title: "Guardalo all'opera.", accent: "Scena dopo scena.", lead: "Questa è la vera interfaccia, disegnata dal vivo: i tuoi agenti, i loro progressi e le decisioni che aspettano te." },
    label: "Noyau, scena dopo scena", play: "Riproduci", pause: "Pausa",
    tabs: [["cockpit", "Cockpit"], ["models", "Qualsiasi motore"], ["board", "Bacheca con Git"], ["plans", "Piani notturni"], ["multi", "Multichat"], ["browser", "Browser di missione"]],
    caps: {
      cockpit: ["Ogni agente, un solo cockpit.", "Il thread al centro, il suo piano e le modifiche di lato."],
      models: ["Cambia motore a metà thread.", "Scegli un altro modello o motore; il thread conserva la memoria."],
      board: ["La bacheca segue il codice.", "Branch, PR, CI e la revisione di un secondo modello su ogni scheda."],
      plans: ["Descrivilo stasera. Leggilo domani.", "Noyau divide il lavoro in parti e le esegue mentre dormi."],
      multi: ["Quattro riquadri, in ogni combinazione.", "Thread di progetti diversi, con un modulo accanto."],
      browser: ["L'agente guida un vero browser.", "Guardi dal vivo, lasci una nota o prendi il volante."],
    },
    you: "tu", today: "Oggi", message: "Messaggio", effort: "alto", agentsLabel: "Agenti",
    status: { working: "al lavoro", waiting: "aspetta te", done: "fatto" },
    agents: { checkout: "Checkout con un tocco", e2e: "Test end-to-end", a11y: "Accessibilità", billing: "Fatturazione Stripe", api: "API pubblica v2", articles: "Articoli di lancio" },
    cockpit: { ask: "Aggiungi Apple Pay e Google Pay al checkout. Tieni le carte come alternativa.", reply: "Un solo PaymentSheet per i tre metodi, pulsante nativo su ogni piattaforma. Ora scrivo i test.", done: "Fatto e testato su iPhone e Pixel, modalità scura compresa.", overview: "Panoramica", history: "Cronologia", plan: "Piano", steps: ["Leggere il flusso di checkout", "Aggiungere un PaymentSheet condiviso", "Collegare Apple Pay e Google Pay", "Eseguire i test end-to-end"], pending: "Aspetta te", question: "Le cancellazioni tardive rimborsano la commissione di servizio?", later: "Dopo", answer: "Rispondi", answered: "risposto", changes: "Modifiche" },
    models: { progress: "I piani annuali ci sono. Note di credito pro rata: 14 casi su 22 coperti.", switchHint: "Stesso thread, stessa memoria: il motore successivo riprende da dove si era fermato il precedente.", more: "Altre opzioni", switched: "Ora su Codex", kept: "Memoria e contesto trasferiti", resume: "Riprendo dal caso 15: rimborsi dopo un cambio di piano, poi le fatture.", memory: "Trasferito", notes: ["Piano e domande aperte", "File toccati su questo branch", "Lezioni e convenzioni del progetto"], hint: "Ogni motore legge lo stesso thread e la stessa memoria di progetto." },
    board: { board: "Bacheca", list: "Elenco", missions: "Missioni", dev: "Sviluppatore", plain: "Parole semplici", cols: ["Da fare", "In corso", "Da rivedere", "Fatto"], tags: ["a11y", "contenuti"], cards: ["Apple Pay e Google Pay", "Verifica screen reader", "Bozza articolo di lancio", "Paginazione API v2", "Piani annuali", "Fatture PDF"], reviewing: "In revisione", approved: "Approvato", checking: "In verifica", ok: "Tutto a posto", merged: "unito", shipped: "Rilasciato", plainWorking: "Modifiche in corso", plainReady: "Modifiche pronte · controlli superati" },
    plans: { overnight: "Notturno", all: "Tutti i piani", title: "API pubblica v2, da cima a fondo", running: "In esecuzione", window: "23:00 → 07:00", autonomous: "Procede senza chiedere", engines: "Claude e Codex", parts: ["Paginazione a cursore", "Header di rate limit", "Riferimento OpenAPI", "Esempi SDK", "Voce di changelog"], status: { done: "Fatto", run: "In corso", review: "In revisione", todo: "In attesa" }, pace: "La fascia di stanotte", paceNote: "3 parti su 5 completate", morning: "Il riepilogo del mattino è pronto", morningNote: "4 parti fatte, 1 da rivedere" },
    multi: { layout: "Layout", addModule: "Modulo", module: "Bacheca", cardA: "Riferimento OpenAPI", cardB: "Rate limit", cells: [["Adatta il pulsante di pagamento alla modalità scura", "Ora i pulsanti nativi seguono il tema di sistema su entrambe le piattaforme."], ["Scrivi la bozza dell'email di rimborso", "Bozza pronta, con l'importo pro rata e la prossima data di fatturazione."], ["Trasforma le note di rilascio in un post", ""]] },
    browser: { live: "Live", drives: "Guida l'agente", you: "Guidi tu", mission: "Missione", goal: "Controlla la pagina di lancio su mobile e sistema ciò che non va.", steps: ["Aperta la pagina di lancio a 390 px", "Cliccato su “Inizia la prova gratuita”", "Trovato il pulsante sotto la piega", "Lo sposto sopra la tabella prezzi"], note: "Lascia il pulsante verde", takeOver: "Prendi il comando" },
    phone: { notif: "attende il tuo OK: git merge", now: "ora", ask: "Unisci il checkout con un tocco quando la revisione passa.", review: "La revisione è passata su Codex. Chiederò prima di unire.", permission: "permesso", request: "L'agente chiede di eseguire:", allow: "Consenti", deny: "Nega", allowed: "consentito", merged: "Unito come" },
  },
};
