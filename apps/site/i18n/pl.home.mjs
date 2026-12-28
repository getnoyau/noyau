// SPDX-License-Identifier: AGPL-3.0-only
// Polish copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "Self-hosted przestrzeń robocza dla Twoich agentów AI.", accent: "Self-hosted przestrzeń robocza", lead: "Claude Code, Codex i 25+ silników, na Twojej maszynie." },
    demo: "Wypróbuj demo",
    platforms: { web: "Aplikacja webowa w telefonie" },
    points: { engines: "Twoje subskrypcje, dowolny silnik.", review: "Drugi model sprawdza pracę.", browser: "Agenci, którzy korzystają z sieci." },
    trust: ["Open source", "Self-hosted", "Zero telemetrii"],
    now: {
      computer: {
        title: "Twoi agenci używają Twojego komputera tak jak Ty.",
        points: [
          "Dowolna aplikacja, dowolne ustawienie systemu.",
          "Pod nadzorem: zatwierdzasz plan. Albo autonomicznie.",
          "Ruszasz myszą i ekran znów jest Twój.",
          "Captchy i logowania trafiają do Ciebie, nawet na telefon."
        ],
        note: "Domyślnie wyłączone. Linux i macOS; jeszcze nie przy standardowej instalacji na Windows.",
        cta: "Sterowanie komputerem"
      },
      voice: {
        title: "Porozmawiaj z Noyau.",
        text: "Otwiera strony, odpowiada na podstawie Twoich danych i proponuje agenta do reszty."
      },
      playbooks: {
        title: "Praca, która sama się sprawdza.",
        text: "Playbooki weryfikują każdy krok i wznawiają się po awarii. Misje nigdy nie utykają."
      },
      plugins: {
        title: "Wtyczki, jak Social.",
        text: "Konta, kalendarz publikacji, audyt i trendy, w jednej wtyczce."
      },
      soon: "Wideo wkrótce"
    },
  },
  scenes: {
    label: "Noyau, scena po scenie", play: "Odtwórz", pause: "Pauza", seek: "Pozycja w scenie", speed: "Podwójna prędkość",
    tabs: { merge: "Jeden ekran", tasks: "Zadania", flows: "Procesy", away: "W nocy", quota: "Limity", handoff: "Przekazywanie", notes: "Notatki", plugins: "Wtyczki", team: "Zespół", phone: "Telefon" },
    caps: {
      merge: "Jeden ekran dla wszystkich.",
      tasks: "Twoje zadania, wykonane przez agentów.",
      flows: "Wybierz cel, kroki pójdą dalej.",
      away: "Pracują, gdy Cię nie ma.",
      quota: "Koniec limitu? Następne konto.",
      handoff: "Agenci przekazują sobie pracę.",
      notes: "Notatki z Obsidian, w obie strony.",
      plugins: "Dodaj tylko to, czego trzeba.",
      team: "Cały zespół, jeden Noyau.",
      phone: "Z Twojego telefonu.",
    },
    says: {
      merge: ["Pięć otwartych terminali.", "Noyau *łączy* je.", "Wszystko na *jednym ekranie*."],
      tasks: ["Napisz zadanie.", "*Uruchom* je.", "Gałąź, PR i testy *na karcie*.", "Drugi model *widzi błąd*."],
      flows: ["Wybierz *cel*.", "Zastosuj go *w projekcie*.", "Kroki *idą po kolei*.", "Ostatnie słowo *należy do Ciebie*."],
      away: ["Opisz *pracę*.", "Noyau *ją dzieli*.", "Praca trwa *przez noc*.", "Rano *raport*."],
      quota: ["Limit *wyczerpany*?", "Noyau bierze *następne konto*.", "Pamięć *zostaje*.", "Twoje limity *na żywo*."],
      handoff: ["Zbuduj *zespół*.", "Agenci *piszą do siebie*.", "Widzisz *każdą wiadomość*."],
      notes: ["Pisz w *Obsidian*.", "Notatka trafia *do Noyau*.", "Połącz *sejf* raz.", "Synchronizacja *w obie strony*."],
      plugins: ["Trzeba *czegoś więcej*?", "Dodaj *wtyczkę*.", "Działa *od razu*."],
      team: ["Ktoś *się rejestruje*.", "Wybierz *uprawnienia*.", "Zatwierdź.", "Cały zespół, *jeden Noyau*."],
      phone: ["Agent *czeka na odpowiedź*.", "Wystarczy *jedno dotknięcie*.", "Praca *trwa dalej*.", "Komputer *nadąża*."],
    },
  },
};
