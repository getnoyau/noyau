// SPDX-License-Identifier: AGPL-3.0-only
// Italian copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Self-hosted · Multiutente", title: "Lo spazio di lavoro self-hosted per i tuoi agenti IA.", accent: "spazio di lavoro self-hosted", lead: "Esegui Claude Code, Codex e oltre 25 motori IA sulla tua macchina — da solo o in team, dal computer al telefono." },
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
    section: { kicker: "Il prodotto", title: "Guardalo all'opera.", accent: "Scena dopo scena." },
    label: "Noyau, scena dopo scena", play: "Riproduci", pause: "Pausa",
    tabs: [["cockpit", "Agenti"], ["models", "Qualsiasi motore"], ["board", "Bacheca con Git"], ["plans", "Piani notturni"], ["multi", "Multichat"], ["browser", "Browser di missione"]],
    caps: {
      models: ["Cambia motore a metà thread.", "Scegli un altro modello o motore; il thread conserva la memoria."],
      board: ["La bacheca segue il codice.", "Branch, PR, CI e la revisione di un secondo modello su ogni scheda."],
      plans: ["Descrivilo stasera. Leggilo domani.", "Noyau divide il lavoro in parti e le esegue mentre dormi."],
      multi: ["Quattro riquadri, in ogni combinazione.", "Thread di progetti diversi, con un modulo accanto."],
      browser: ["L'agente guida un vero browser.", "Guardi dal vivo, lasci una nota o prendi il volante."],
    },
  },
};
