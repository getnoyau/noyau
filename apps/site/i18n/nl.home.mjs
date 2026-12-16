// SPDX-License-Identifier: AGPL-3.0-only
// Dutch copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "De self-hosted workspace voor je AI-agents.", accent: "self-hosted workspace", lead: "Claude Code, Codex en 25+ engines, op je eigen machine." },
    demo: "Probeer de demo",
    platforms: { web: "Webapp op je telefoon" },
    points: { engines: "Jouw abonnementen, elke engine.", review: "Een tweede model controleert het werk.", browser: "Agents die het web gebruiken." },
    trust: ["Open source", "Self-hosted", "Nul telemetrie"],
  },
  scenes: {
    label: "Noyau, scène voor scène", play: "Afspelen", pause: "Pauzeren",
    caps: {
      merge: "Eén scherm voor allemaal.",
      away: "Ze werken door als jij weg bent.",
      quota: "Quota op? Volgend account.",
      handoff: "Agents dragen werk aan elkaar over.",
      phone: "Vanaf je telefoon.",
    },
    mergeLead: "Elke agent, zijn engine, zijn quota en waar hij op wacht, op één plek. Antwoord vanaf je bureau of je telefoon.",
    states: { working: "Bezig", waiting: "Wacht op jou", done: "Klaar" },
    chat: { ask: "Voeg Apple Pay toe aan de checkout.", did: "Klaar. 48 tests slagen.", ship: "Zet maar live.", shipped: "Pull request open, CI groen." },
    plan: ["Facturen exporteren", "Tests schrijven", "Code reviewen", "Pull request openen"],
    quota: { before: "14 tests slagen. Ik ga door.", note: "Quota van Privé is op. Overgestapt op Team.", after: "Zelfde thread, zelfde geheugen. Ik ga verder.", accounts: ["Privé", "Team"] },
    handoff: { ask: "De docs-pagina staat live. Kun jij hem testen?", reply: "Beide voorbeelden werken." },
    phone: { ask: "Betaaltest starten?", allow: "Toestaan", deny: "Weigeren", reply: "Hij loopt." },
  },
};
