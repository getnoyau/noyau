// SPDX-License-Identifier: AGPL-3.0-only
// Dutch copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Self-hosted · Multi-user", title: "De self-hosted workspace voor je AI-agents.", accent: "self-hosted workspace", lead: "Draai Claude Code, Codex en 25+ AI-engines op je eigen machine — alleen of met je team, van desktop tot telefoon." },
    jobs: {
      kicker: "Gemaakt voor het echte werk", title: "Van de eerste prompt", accent: "tot de gemergede branch.",
      lead: "Developers zien branches, pull requests en CI. De rest ziet dezelfde voortgang in gewone taal: het profiel dat je bij de installatie kiest, bepaalt het.",
      items: {
        board: ["Bord", "Elke kaart kent zijn branch.", "Branch, pull request, CI en review verschijnen op de kaart terwijl de agent werkt, en de kaart schuift vanzelf door."],
        plans: ["Plannen", "Geef het 's nachts uit handen.", "Beschrijf de klus, controleer de onderdelen en Noyau voert ze uit binnen het tijdvak dat je kiest."],
        review: ["Review", "Een tweede model controleert het werk.", "Een andere engine reviewt elke wijziging voordat die bij jou komt en sorteert wat er moet worden opgelost op ernst."],
        browser: ["Missiebrowser", "Agents die het web gebruiken.", "De agent bestuurt een echte browser terwijl jij meekijkt. Prik een notitie op de pagina, of neem het met één klik over."],
        multichat: ["Multichat", "Vier threads, één scherm.", "Volg agents uit meerdere projecten naast elkaar, met notities, het bord of je agenda in het paneel ernaast."],
        team: ["Team", "Eén server voor het hele team.", "Accounts, SSO en sandboxes op je eigen hardware. Iedereen krijgt zijn eigen agents; jij houdt de sleutels."],
      },
    },
    trust: {
      kicker: "Van jou, en dat blijft zo", title: "Niets op goed vertrouwen.", accent: "Controleer het zelf.",
      items: [
        ["Self-hosted", "Noyau draait op je eigen machine of server. Je code, prompts en geheugen komen nooit langs de onze."],
        ["Open source", "AGPL-3.0. Lees elke regel, fork het of audit het voordat je installeert."],
        ["Ondertekend", "Ondertekende en genotariseerde desktop-apps, ondertekende release-tags en een installer die alles weigert wat niet ondertekend is."],
        ["Gratis", "Elke functie is gratis op je eigen hardware. Noyau Connect, toegang op afstand zonder VPN, is de enige betaalde optie."],
      ],
    },
    compareCta: "Bekijk de volledige vergelijking",
  },
  scenes: {
    section: { kicker: "Het product", title: "Zie het werken.", accent: "Scène voor scène." },
    label: "Noyau, scène voor scène", play: "Afspelen", pause: "Pauzeren",
    tabs: [["cockpit", "Agents"], ["models", "Elke engine"], ["board", "Bord met Git"], ["plans", "Nachtplannen"], ["multi", "Multichat"], ["browser", "Missiebrowser"]],
    caps: {
      models: ["Wissel van engine midden in een thread.", "Kies een ander model of engine; de thread houdt zijn geheugen."],
      board: ["Het bord volgt de code.", "Branch, PR, CI en een review door een tweede model op elke kaart."],
      plans: ["Vanavond beschrijven. Morgen lezen.", "Noyau deelt de klus op in onderdelen en voert ze uit terwijl jij slaapt."],
      multi: ["Vier panelen, elke combinatie.", "Threads uit verschillende projecten, met een module ernaast."],
      browser: ["De agent bestuurt een echte browser.", "Je kijkt live mee, prikt een notitie of neemt het stuur over."],
    },
  },
};
