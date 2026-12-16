// SPDX-License-Identifier: AGPL-3.0-only
// Italian copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "Lo spazio di lavoro self-hosted per i tuoi agenti IA.", accent: "spazio di lavoro self-hosted", lead: "Claude Code, Codex e oltre 25 motori, sulla tua macchina." },
    demo: "Prova la demo",
    platforms: { web: "App web per telefono" },
    points: { engines: "I tuoi abbonamenti, qualsiasi motore.", review: "Un secondo modello controlla il lavoro.", browser: "Agenti che usano il web." },
    trust: ["Open source", "Self-hosted", "Zero telemetria"],
  },
  scenes: {
    label: "Noyau, scena dopo scena", play: "Riproduci", pause: "Pausa",
    caps: {
      merge: "Un solo schermo per tutti.",
      away: "Lavorano anche quando non ci sei.",
      quota: "Quota finita? Account successivo.",
      handoff: "Gli agenti si passano il lavoro.",
      phone: "Dal tuo telefono.",
    },
    mergeLead: "Ogni agente, il suo motore, la sua quota e ciò che aspetta, in un unico posto. Rispondi dalla scrivania o dal telefono.",
    states: { working: "Al lavoro", waiting: "Ti aspetta", done: "Fatto" },
    chat: { ask: "Aggiungi Apple Pay al checkout.", did: "Fatto. 48 test superati.", ship: "Pubblica.", shipped: "Pull request aperta, CI verde." },
    plan: ["Esportare le fatture", "Scrivere i test", "Rivedere il codice", "Aprire la pull request"],
    quota: { before: "14 test superati. Vado avanti.", note: "Quota di Personale finita. Passaggio a Team.", after: "Stesso thread, stessa memoria. Continuo.", accounts: ["Personale", "Team"] },
    handoff: { ask: "La pagina dei documenti è online. La provi?", reply: "Entrambi gli esempi funzionano." },
    phone: { ask: "Avvio il test di pagamento?", allow: "Consenti", deny: "Rifiuta", reply: "Avviato." },
  },
};
