// SPDX-License-Identifier: AGPL-3.0-only
// Polish copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Self-hosted · Wielu użytkowników", title: "Self-hosted przestrzeń robocza dla Twoich agentów AI.", accent: "Self-hosted przestrzeń robocza", lead: "Uruchamiaj Claude Code, Codex i 25+ silników AI na swojej maszynie — solo lub w zespole, od komputera po telefon." },
    jobs: {
      kicker: "Stworzony do pracy", title: "Od pierwszego promptu", accent: "do zmergowanej gałęzi.",
      lead: "Programiści widzą gałęzie, pull requesty i CI. Reszta zespołu widzi te same postępy prostymi słowami: decyduje profil wybrany przy instalacji.",
      items: {
        board: ["Tablica", "Każda karta zna swoją gałąź.", "Gałąź, pull request, CI i review pojawiają się na karcie, gdy agent pracuje, a karta sama przesuwa się dalej."],
        plans: ["Plany", "Zostaw to na noc.", "Opisz zadanie, sprawdź części, a Noyau wykona je w wyznaczonym przez Ciebie oknie czasowym."],
        review: ["Review", "Drugi model sprawdza pracę.", "Inny silnik przegląda każdą zmianę, zanim do Ciebie trafi, i porządkuje poprawki według wagi."],
        browser: ["Przeglądarka misji", "Agenci, którzy korzystają z sieci.", "Agent steruje prawdziwą przeglądarką, a Ty patrzysz. Przypnij notatkę na stronie albo przejmij stery jednym kliknięciem."],
        multichat: ["Multichat", "Cztery wątki, jeden ekran.", "Śledź agentów z kilku projektów obok siebie, z notatkami, tablicą albo kalendarzem w panelu obok."],
        team: ["Zespół", "Jeden serwer dla całego zespołu.", "Konta, SSO i sandboksy na Twoim sprzęcie. Każdy ma swoich agentów; klucze zostają u Ciebie."],
      },
    },
    trust: {
      kicker: "Twoje na zawsze", title: "Nic na słowo honoru.", accent: "Sprawdź sam.",
      items: [
        ["Self-hosted", "Noyau działa na Twojej maszynie lub Twoim serwerze. Twój kod, prompty i pamięć nigdy nie przechodzą przez nasze."],
        ["Open source", "AGPL-3.0. Przeczytaj każdą linię, zrób fork albo audyt przed instalacją."],
        ["Podpisany", "Podpisane i notaryzowane aplikacje desktopowe, podpisane tagi wydań i instalator, który odrzuca wszystko bez podpisu."],
        ["Za darmo", "Każda funkcja jest darmowa na Twoim sprzęcie. Noyau Connect, zdalny dostęp bez VPN, to jedyna płatna opcja."],
      ],
    },
    compareCta: "Zobacz pełne porównanie",
  },
  scenes: {
    section: { kicker: "Produkt", title: "Zobacz go w akcji.", accent: "Scena po scenie." },
    label: "Noyau, scena po scenie", play: "Odtwórz", pause: "Pauza",
    tabs: [["cockpit", "Agenci"], ["models", "Dowolny silnik"], ["board", "Tablica z Git"], ["plans", "Plany na noc"], ["multi", "Multichat"], ["browser", "Przeglądarka misji"]],
    caps: {
      models: ["Zmień silnik w trakcie wątku.", "Wybierz inny model lub silnik; wątek zachowuje pamięć."],
      board: ["Tablica śledzi kod.", "Gałąź, PR, CI i review drugiego modelu na każdej karcie."],
      plans: ["Opisz to wieczorem. Przeczytaj rano.", "Noyau dzieli zadanie na części i wykonuje je, gdy śpisz."],
      multi: ["Cztery panele, w dowolnym układzie.", "Wątki z różnych projektów, a obok nich moduł."],
      browser: ["Agent steruje prawdziwą przeglądarką.", "Oglądasz na żywo, przypinasz notatkę albo przejmujesz ster."],
    },
  },
};
