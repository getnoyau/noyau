// SPDX-License-Identifier: AGPL-3.0-only
// Dutch copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Self-hosted · Gratis", title: "Al je AI-agents vanuit één cockpit.", accent: "één cockpit", lead: "Claude Code, Codex, Gemini en 25+ engines werken zij aan zij op je eigen machine. Volg ze, keur goed wat ertoe doet en lever op, vanaf je bureau of je telefoon." },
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
    section: { kicker: "Het product", title: "Zie het werken.", accent: "Scène voor scène.", lead: "Dit is de echte interface, live getekend: je agents, hun voortgang en de beslissingen die op jou wachten." },
    label: "Noyau, scène voor scène", play: "Afspelen", pause: "Pauzeren",
    tabs: [["cockpit", "Cockpit"], ["models", "Elke engine"], ["board", "Bord met Git"], ["plans", "Nachtplannen"], ["multi", "Multichat"], ["browser", "Missiebrowser"]],
    caps: {
      cockpit: ["Elke agent, één cockpit.", "De thread in het midden, het plan en de wijzigingen ernaast."],
      models: ["Wissel van engine midden in een thread.", "Kies een ander model of engine; de thread houdt zijn geheugen."],
      board: ["Het bord volgt de code.", "Branch, PR, CI en een review door een tweede model op elke kaart."],
      plans: ["Vanavond beschrijven. Morgen lezen.", "Noyau deelt de klus op in onderdelen en voert ze uit terwijl jij slaapt."],
      multi: ["Vier panelen, elke combinatie.", "Threads uit verschillende projecten, met een module ernaast."],
      browser: ["De agent bestuurt een echte browser.", "Je kijkt live mee, prikt een notitie of neemt het stuur over."],
    },
    you: "jij", today: "Vandaag", message: "Bericht", effort: "hoog", agentsLabel: "Agents",
    status: { working: "bezig", waiting: "wacht op jou", done: "klaar" },
    agents: { checkout: "Afrekenen in één tik", e2e: "End-to-end-tests", a11y: "Toegankelijkheid", billing: "Stripe-facturatie", api: "Publieke API v2", articles: "Lanceringsartikelen" },
    cockpit: { ask: "Voeg Apple Pay en Google Pay toe aan de checkout. Houd kaarten als terugvaloptie.", reply: "Eén PaymentSheet voor alle drie de methodes, een native knop per platform. Ik schrijf nu de tests.", done: "Klaar en getest op iPhone en Pixel, dark mode inbegrepen.", overview: "Overzicht", history: "Geschiedenis", plan: "Plan", steps: ["Checkout-flow doorlezen", "Gedeelde PaymentSheet toevoegen", "Apple Pay en Google Pay koppelen", "End-to-end-tests draaien"], pending: "Wacht op jou", question: "Moeten late annuleringen de servicekosten terugbetalen?", later: "Later", answer: "Antwoorden", answered: "beantwoord", changes: "Wijzigingen" },
    models: { progress: "Jaarabonnementen staan erin. Creditnota's naar rato: 14 van 22 gevallen gedekt.", switchHint: "Zelfde thread, zelfde geheugen: de volgende engine gaat verder waar de vorige stopte.", more: "Meer opties", switched: "Nu op Codex", kept: "Geheugen en context meegenomen", resume: "Ik ga verder bij geval 15: terugbetalingen na een abonnementswissel, daarna de facturen.", memory: "Meegenomen", notes: ["Plan en open vragen", "Gewijzigde bestanden op deze branch", "Lessen en conventies van het project"], hint: "Elke engine leest dezelfde thread en hetzelfde projectgeheugen." },
    board: { board: "Bord", list: "Lijst", missions: "Missies", dev: "Developer", plain: "Gewone taal", cols: ["To do", "Bezig", "Te reviewen", "Done"], tags: ["a11y", "content"], cards: ["Apple Pay en Google Pay", "Screenreadercheck", "Concept lanceringsartikel", "API v2 pagineren", "Jaarabonnementen", "Pdf-facturen"], reviewing: "In review", approved: "Goedgekeurd", checking: "Wordt gecontroleerd", ok: "Ziet er goed uit", merged: "gemerged", shipped: "Live", plainWorking: "Wijzigingen in uitvoering", plainReady: "Wijzigingen klaar · checks geslaagd" },
    plans: { overnight: "'s Nachts", all: "Alle plannen", title: "Publieke API v2, van begin tot eind", running: "Loopt", window: "23:00 → 07:00", autonomous: "Draait zonder te vragen", engines: "Claude en Codex", parts: ["Cursorpaginering", "Rate-limit-headers", "OpenAPI-referentie", "SDK-voorbeelden", "Changelog-item"], status: { done: "Klaar", run: "Bezig", review: "In review", todo: "Wacht" }, pace: "Het tijdvak van vannacht", paceNote: "3 van 5 onderdelen klaar", morning: "Je ochtendoverzicht staat klaar", morningNote: "4 onderdelen klaar, 1 te reviewen" },
    multi: { layout: "Indeling", addModule: "Module", module: "Bord", cardA: "OpenAPI-referentie", cardB: "Rate limits", cells: [["Laat de betaalknop meegaan met dark mode", "Native knoppen volgen nu het systeemthema op beide platforms."], ["Schrijf een concept voor de terugbetalingsmail", "Concept klaar, met het bedrag naar rato en de volgende factuurdatum."], ["Maak van de release notes een blogpost", ""]] },
    browser: { live: "Live", drives: "De agent stuurt", you: "Jij stuurt", mission: "Missie", goal: "Controleer de lanceringspagina op mobiel en los op wat er stukgaat.", steps: ["Lanceringspagina geopend op 390 px", "Op “Start gratis proefperiode” geklikt", "Knop staat onder de vouw", "Ik verplaats hem boven de prijstabel"], note: "Houd de knop groen", takeOver: "Overnemen" },
    phone: { notif: "wacht op je OK: git merge", now: "nu", ask: "Merge afrekenen in één tik zodra de review slaagt.", review: "De review is geslaagd op Codex. Ik vraag het voordat ik merge.", permission: "toestemming", request: "De agent vraagt om uit te voeren:", allow: "Toestaan", deny: "Weigeren", allowed: "toegestaan", merged: "Gemerged als" },
  },
};
