// SPDX-License-Identifier: AGPL-3.0-only
// Polish copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "Self-hosted przestrzeń robocza dla Twoich agentów AI.", accent: "Self-hosted przestrzeń robocza", lead: "Claude Code, Codex i 25+ silników, na Twojej maszynie." },
    demo: "Wypróbuj demo",
    platforms: { web: "Aplikacja webowa w telefonie" },
    points: { engines: "Twoje subskrypcje, dowolny silnik.", review: "Drugi model sprawdza pracę.", browser: "Agenci, którzy korzystają z sieci." },
    trust: ["Open source", "Self-hosted", "Zero telemetrii"],
  },
  scenes: {
    label: "Noyau, scena po scenie", play: "Odtwórz", pause: "Pauza",
    caps: {
      merge: "Jeden ekran dla wszystkich.",
      away: "Pracują, gdy Cię nie ma.",
      quota: "Koniec limitu? Następne konto.",
      handoff: "Agenci przekazują sobie pracę.",
      phone: "Z Twojego telefonu.",
    },
    mergeLead: "Każdy agent, jego silnik, limit i to, na co czeka, w jednym miejscu. Odpowiadaj z biurka albo z telefonu.",
    states: { working: "Pracuje", waiting: "Czeka na Ciebie", done: "Gotowe" },
    chat: { ask: "Dodaj Apple Pay do płatności.", did: "Gotowe. 48 testów przechodzi.", ship: "Wdrażaj.", shipped: "Pull request otwarty, CI na zielono." },
    plan: ["Eksport faktur", "Napisanie testów", "Przegląd kodu", "Otwarcie pull requesta"],
    quota: { before: "14 testów przechodzi. Idę dalej.", note: "Limit konta Prywatne wyczerpany. Przejście na Zespół.", after: "Ten sam wątek, ta sama pamięć. Kontynuuję.", accounts: ["Prywatne", "Zespół"] },
    handoff: { ask: "Strona dokumentacji już działa. Sprawdzisz ją?", reply: "Oba przykłady działają." },
    phone: { ask: "Uruchomić test płatności?", allow: "Zezwól", deny: "Odrzuć", reply: "Już działa." },
  },
};
