// SPDX-License-Identifier: AGPL-3.0-only
// Polish copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Self-hosted · Za darmo", title: "Wszyscy Twoi agenci AI w jednym kokpicie.", accent: "jednym kokpicie", lead: "Claude Code, Codex, Gemini i 25+ silników pracuje ramię w ramię na Twojej maszynie. Śledź je, zatwierdzaj to, co ważne, i wdrażaj — przy biurku albo z telefonu." },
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
    section: { kicker: "Produkt", title: "Zobacz go w akcji.", accent: "Scena po scenie.", lead: "To prawdziwy interfejs, rysowany na żywo: Twoi agenci, ich postępy i decyzje, które czekają na Ciebie." },
    label: "Noyau, scena po scenie", play: "Odtwórz", pause: "Pauza",
    tabs: [["cockpit", "Kokpit"], ["models", "Dowolny silnik"], ["board", "Tablica z Git"], ["plans", "Plany na noc"], ["multi", "Multichat"], ["browser", "Przeglądarka misji"]],
    caps: {
      cockpit: ["Każdy agent, jeden kokpit.", "Wątek pośrodku, a jego plan i zmiany z boku."],
      models: ["Zmień silnik w trakcie wątku.", "Wybierz inny model lub silnik; wątek zachowuje pamięć."],
      board: ["Tablica śledzi kod.", "Gałąź, PR, CI i review drugiego modelu na każdej karcie."],
      plans: ["Opisz to wieczorem. Przeczytaj rano.", "Noyau dzieli zadanie na części i wykonuje je, gdy śpisz."],
      multi: ["Cztery panele, w dowolnym układzie.", "Wątki z różnych projektów, a obok nich moduł."],
      browser: ["Agent steruje prawdziwą przeglądarką.", "Oglądasz na żywo, przypinasz notatkę albo przejmujesz ster."],
    },
    you: "Ty", today: "Dziś", message: "Wiadomość", effort: "wysoki", agentsLabel: "Agenci",
    status: { working: "pracuje", waiting: "czeka na Ciebie", done: "gotowe" },
    agents: { checkout: "Płatność jednym dotykiem", e2e: "Testy end-to-end", a11y: "Dostępność", billing: "Rozliczenia Stripe", api: "Publiczne API v2", articles: "Artykuły na premierę" },
    cockpit: { ask: "Dodaj Apple Pay i Google Pay do płatności. Karty zostaw jako opcję zapasową.", reply: "Jeden PaymentSheet dla wszystkich trzech metod, natywny przycisk na każdej platformie. Piszę teraz testy.", done: "Gotowe i przetestowane na iPhonie i Pixelu, łącznie z trybem ciemnym.", overview: "Przegląd", history: "Historia", plan: "Plan", steps: ["Przeczytać ścieżkę płatności", "Dodać wspólny PaymentSheet", "Podłączyć Apple Pay i Google Pay", "Uruchomić testy end-to-end"], pending: "Czeka na Ciebie", question: "Czy późne anulowanie ma zwracać opłatę serwisową?", later: "Później", answer: "Odpowiedz", answered: "odpowiedziano", changes: "Zmiany" },
    models: { progress: "Plany roczne gotowe. Proporcjonalne korekty: 14 z 22 przypadków pokrytych.", switchHint: "Ten sam wątek, ta sama pamięć: kolejny silnik zaczyna tam, gdzie skończył poprzedni.", more: "Więcej opcji", switched: "Teraz na Codex", kept: "Pamięć i kontekst przeniesione", resume: "Wracam od przypadku 15: zwroty po zmianie planu, potem faktury.", memory: "Przeniesione", notes: ["Plan i otwarte pytania", "Pliki zmienione na tej gałęzi", "Wnioski i konwencje projektu"], hint: "Każdy silnik czyta ten sam wątek i tę samą pamięć projektu." },
    board: { board: "Tablica", list: "Lista", missions: "Misje", dev: "Programista", plain: "Prostymi słowami", cols: ["Do zrobienia", "W toku", "Do review", "Gotowe"], tags: ["a11y", "treści"], cards: ["Apple Pay i Google Pay", "Test czytnika ekranu", "Szkic artykułu", "Paginacja API v2", "Plany roczne", "Faktury PDF"], reviewing: "W review", approved: "Zatwierdzone", checking: "W sprawdzaniu", ok: "Wygląda dobrze", merged: "zmergowane", shipped: "Wdrożone", plainWorking: "Zmiany w toku", plainReady: "Zmiany gotowe · testy zaliczone" },
    plans: { overnight: "Na noc", all: "Wszystkie plany", title: "Publiczne API v2 od A do Z", running: "W toku", window: "23:00 → 07:00", autonomous: "Działa bez pytania", engines: "Claude i Codex", parts: ["Paginacja kursorem", "Nagłówki rate limit", "Dokumentacja OpenAPI", "Przykłady SDK", "Wpis w changelogu"], status: { done: "Gotowe", run: "W toku", review: "W review", todo: "Czeka" }, pace: "Dzisiejsze okno nocne", paceNote: "3 z 5 części gotowe", morning: "Twoje poranne podsumowanie jest gotowe", morningNote: "4 części gotowe, 1 do review" },
    multi: { layout: "Układ", addModule: "Moduł", module: "Tablica", cardA: "Dokumentacja OpenAPI", cardB: "Rate limity", cells: [["Dopasuj przycisk płatności do trybu ciemnego", "Natywne przyciski działają teraz zgodnie z motywem systemu na obu platformach."], ["Napisz szkic maila o zwrocie", "Szkic gotowy, z kwotą proporcjonalną i datą kolejnego rozliczenia."], ["Zrób wpis na bloga z informacji o wydaniu", ""]] },
    browser: { live: "Na żywo", drives: "Steruje agent", you: "Sterujesz Ty", mission: "Misja", goal: "Sprawdź stronę premiery na telefonie i napraw to, co się psuje.", steps: ["Otwarto stronę premiery w 390 px", "Kliknięto „Wypróbuj za darmo”", "Przycisk jest poniżej zgięcia", "Przenoszę go nad tabelę cen"], note: "Zostaw przycisk zielony", takeOver: "Przejmij" },
    phone: { notif: "czeka na Twoje OK: git merge", now: "teraz", ask: "Zmerguj płatność jednym dotykiem, gdy review przejdzie.", review: "Review na Codex przeszło. Zapytam przed mergem.", permission: "uprawnienie", request: "Agent prosi o uruchomienie:", allow: "Zezwól", deny: "Odmów", allowed: "zezwolono", merged: "Zmergowano jako" },
  },
};
