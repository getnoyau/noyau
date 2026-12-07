// SPDX-License-Identifier: AGPL-3.0-only
// Polish SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "Porównania",
  navUsecases: "Zastosowania",
  sourcesTitle: "Zweryfikowane źródła (listopad 2026)",
  faqTitle: "Najczęściej zadawane pytania",
  homeCitable: "Noyau to darmowe, open source (AGPL-3.0) centrum dowodzenia agentami AI do kodowania, które hostujesz samodzielnie. Uruchamia Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi i agentów ACP w tmux na twojej maszynie, daje każdemu agentowi jedną trwałą pamięć, która podąża za nim między silnikami, i pozwala śledzić oraz kierować każdym agentem z komputera lub telefonu.",
  compareHub: {
    title: "Noyau vs Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code i Cursor Cloud Agents",
    description: "Rzetelne, sprawdzone porównania Noyau z Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code i Cursor Cloud Agents: architektura, CLI agentów, pamięć między silnikami, wieloużytkownikowe SSO OIDC, sandboxing i licencje.",
    eyebrow: "Porównania",
    h1: "Jak Noyau wypada na tle alternatyw.",
    lead: "Różne narzędzia self-hosted rozwiązują różne problemy. Poniżej znajdziesz weryfikowalne porównania oparte na publicznej dokumentacji każdego projektu według stanu na listopad 2026.",
    citable: "Wybierz Open WebUI lub LibreChat, jeśli chcesz webowego czatu z API lub Ollamą. Wybierz T3 Code lub Paseo, jeśli chcesz aplikacji skupionej na kodowaniu, albo Timon, jeśli chcesz stanowiska pracy z agentami dla jednego programisty. Wybierz Noyau, jeśli chcesz trwałych agentów w tmux, którzy rozmawiają ze sobą, wykonują zaplanowane misje i zachowują jedną pamięć między silnikami, sandboxa Linux dla każdego członka zespołu i wspólnej przestrzeni roboczej na własnym serwerze (notatki, zadania Kanban, współdzielone pliki, bramka /v1).",
    cardsTitle: "Szczegółowe porównania",
    cards: [
      {
        key: "open-webui",
        title: "Noyau vs Open WebUI",
        summary: "Kokpit dla CLI agentów kontra dojrzała platforma czatu z modelami self-hosted z Open Terminal.",
      },
      {
        key: "t3-code",
        title: "Noyau vs T3 Code",
        summary: "Serwer wieloużytkownikowy z pamięcią między silnikami i sandboxem bwrap kontra skupiona na kodowaniu aplikacja na licencji MIT.",
      },
      {
        key: "timon",
        title: "Noyau vs Timon",
        summary: "Darmowa praca wieloużytkownikowa, SSO i sandbox dla każdego członka kontra dopracowane stanowisko dla jednego użytkownika z planem Pro dla zespołów.",
      },
      {
        key: "librechat",
        title: "Noyau vs LibreChat",
        summary: "Orkiestracja terminalowych agentów do kodowania w tmux kontra interfejs czatu z wieloma dostawcami, zbudowany wokół API.",
      },
      {
        key: "paseo",
        title: "Noyau vs Paseo",
        summary: "Sandbox wieloużytkownikowy i pamięć między silnikami kontra szyfrowany relay i rejestr pluginów.",
      },
      {
        key: "orca",
        title: "Noyau vs Orca",
        summary: "Spokojna przestrzeń robocza z pamięcią między silnikami i serwerem wieloużytkownikowym kontra gęste IDE oparte na worktree.",
      },
      {
        key: "claude-code",
        title: "Noyau vs sam Claude Code",
        summary: "Wielosilnikowa przestrzeń robocza na własnym serwerze kontra Claude Code z Remote Control i aplikacją Claude od Anthropic.",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau vs Cursor Cloud Agents",
        summary: "Agenci na twojej własnej maszynie z twoimi subskrypcjami kontra chmurowe maszyny wirtualne dostawcy rozliczane za użycie (obecnie Grok Build).",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "Co każde CLI agenta do kodowania dostaje w Noyau: konta, limity na żywo, przełączanie po wyczerpaniu limitu, przekazanie pamięci, wznawianie.",
      },
    ],
    faq: [
      [
        "Czy istnieje open source'owa alternatywa dla Open WebUI dla CLI agentów do kodowania?",
        "Noyau to open source'owe centrum dowodzenia na licencji AGPL-3.0, zbudowane specjalnie dla CLI agentów do kodowania (Claude Code, Codex, Gemini CLI, OpenCode), a nie dla API czatu z modelami. Open WebUI pozostaje mocniejsze w ogólnym czacie z modelami i RAG, natomiast Noyau skupia się na sesjach agentów w tmux, współdzielonej pamięci, git worktree i sterowaniu z telefonu.",
      ],
      [
        "Czy Noyau zastępuje Claude Code, Codex lub Gemini CLI?",
        "Nie. Noyau uruchamia i nadzoruje oficjalne CLI zainstalowane już na twojej maszynie, korzystając z twoich obecnych subskrypcji lub kluczy API, i zamienia każdą sesję tmux w czytelny wątek z dostępem do terminala na żywo.",
      ],
      [
        "Po co Noyau bramka modeli, skoro uruchamia CLI agentów?",
        "Bramka /v1 w Noyau pozwala innym lokalnym narzędziom (OpenCode, Continue, Cline, Aider lub skryptom) współdzielić twoje modele z Ollama, vLLM, LiteLLM lub LM Studio za pomocą osobistych kluczy ny_ z limitami zapytań i tokenów.",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau vs Open WebUI · Rzetelne porównanie",
      description: "Porównaj Noyau i Open WebUI na podstawie weryfikowalnych faktów: CLI agentów kontra czat z modelami, Open Terminal, sandboxing wieloużytkownikowy, łączenie kont z limitami, bramka modeli i licencje.",
      eyebrow: "Noyau vs Open WebUI",
      h1: "Noyau vs Open WebUI",
      lead: "Open WebUI to standardowy webowy czat self-hosted dla Ollamy i modeli zgodnych z OpenAI. Noyau to self-hosted centrum dowodzenia zbudowane specjalnie dla terminalowych CLI agentów do kodowania.",
      citable: "W skrócie: Open WebUI świetnie sprawdza się w czacie z lokalnymi i chmurowymi API modeli, w RAG oraz w społecznościowych Tools/Functions; Noyau świetnie sprawdza się w uruchamianiu terminalowych agentów do kodowania (Claude Code, Codex, Gemini CLI, OpenCode) w tmux, z automatycznym przełączaniem kont po wyczerpaniu limitu, współdzieloną pamięcią między silnikami, git worktree i darmowym sandboxingiem Linux bwrap dla każdego członka.",
      head: ["Funkcja", "Noyau", "Open WebUI"],
      rows: [
        ["Główny cel", "Centrum dowodzenia CLI agentów AI do kodowania w tmux", "Self-hosted platforma czatu AI z RAG, Tools i Open Terminal"],
        [
          "Obsługiwane CLI do kodowania",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, ACP, własne polecenia",
          "Codex, Claude Code, Pi i agenci ACP przez Open Terminal",
        ],
        ["Łączenie kont z limitami", "Automatyczne przełączenie na inne konto lub silnik po wyczerpaniu limitu", "Nieudokumentowane"],
        ["Pamięć między silnikami", "Trwała pamięć każdego agenta przechowywana w Noyau i odczytywana po przełączeniu", "Zmiana modelu w obrębie wątku czatu"],
        [
          "Wielu użytkowników i sandbox",
          "Role, dziennik audytu i sandbox Linux bwrap dla każdego członka w zestawie (AGPL-3.0)",
          "Role RBAC; wieloużytkownikowy Open Terminal w jednym kontenerze (za darmo), osobne kontenery dla każdego użytkownika (Terminals) wymagają licencji Enterprise",
        ],
        [
          "Git i przestrzeń robocza",
          "Git worktree dla każdego agenta, diffy, szkice PR, notatki, zadania, mapa usług na żywo",
          "Nacisk na czat, bazy wiedzy, prompty przestrzeni roboczej i Tools",
        ],
        [
          "Bramka modeli (/v1)",
          "Tak (formaty OpenAI i Anthropic, osobiste klucze ny_ i limity)",
          "Tak (proxy/pipelines dla Ollamy i API zgodnych z OpenAI)",
        ],
        ["Licencja", "AGPL-3.0 (opcjonalna licencja komercyjna)", "Open WebUI License (BSD-3 z klauzulą dotyczącą brandingu)"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Płacisz już za subskrypcje Claude Code, Codex lub Gemini CLI i chcesz sterować nimi z komputera lub telefonu.",
        "Chcesz, żeby agenci pracowali dalej, gdy jedno konto wyczerpie 5-godzinne lub 7-dniowe okno limitu.",
        "Potrzebujesz odizolowanych sandboxów Linux bwrap dla każdego członka zespołu bez licencji Enterprise.",
      ],
      otherWinsTitle: "Kiedy Open WebUI jest lepsze",
      otherWins: [
        "Chcesz przede wszystkim rozbudowanego interfejsu w stylu ChatGPT nad Ollamą lub modelami z API, z RAG na dokumentach i generowaniem obrazów.",
        "Chcesz dużego, dojrzałego ekosystemu społecznościowych Tools, Functions i Pipelines.",
        "Wolisz liberalną licencję w stylu BSD-3 (z zastrzeżeniem klauzuli o brandingu) niż AGPL-3.0.",
      ],
      faq: [
        [
          "Czy Noyau może zastąpić Open WebUI dla lokalnych modeli Ollama?",
          "Tak w przypadku agentów do kodowania i lokalnych klientów API, dzięki bramce /v1 w Noyau i OpenCode, choć Open WebUI oferuje bogatszy interfejs ogólnego czatu, RAG i biblioteki promptów do codziennych rozmów z modelami.",
        ],
        [
          "Jak Open Terminal w Open WebUI wypada na tle Noyau?",
          "Open Terminal dodaje CLI agentów wewnątrz Open WebUI (przestrzenie robocze w jednym kontenerze za darmo, osobne kontenery dla każdego użytkownika przez Terminals w ramach licencji Enterprise). Noyau traktuje CLI agentów jako swój podstawowy element: trwałość dzięki tmux, ustrukturyzowane karty rozmowy, przełączanie między wieloma kontami i silnikami, współdzielona pamięć między silnikami oraz sandboxing bwrap na licencji AGPL-3.0.",
        ],
      ],
      sources: [
        ["Open WebUI GitHub", "https://github.com/open-webui/open-webui"],
        ["Open WebUI License", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals Multi-User", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["Dlaczego Noyau", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau vs T3 Code · Rzetelne porównanie",
      description: "Porównaj Noyau i T3 Code: MIT kontra AGPL-3.0, przekazywanie między silnikami z pamięcią, sandboxing bwrap dla wielu użytkowników, notatki/zadania i aplikacje mobilne.",
      eyebrow: "Noyau vs T3 Code",
      h1: "Noyau vs T3 Code",
      lead: "Zarówno Noyau, jak i T3 Code łączą agentów AI do kodowania w jednej przestrzeni roboczej. T3 Code stawia na szybkie, uproszczone kodowanie. Noyau rozszerza przestrzeń agentów o trwałą pamięć, wiedzę o projekcie, monitoring infrastruktury i administrację wieloma użytkownikami. Wybierz narzędzie, które pasuje do twojego sposobu pracy.",
      citable: "W skrócie: T3 Code (MIT) to szybka, uproszczona aplikacja do kodowania z Git worktree, diffami, delegowaniem między silnikami i zdalnym dostępem T3 Connect. Noyau (AGPL-3.0) to self-hosted przestrzeń robocza agentów, która dodaje trwałych agentów w tmux, zaplanowane misje, komunikację między agentami, pamięć współdzieloną między silnikami, sandboxing Linux dla wielu użytkowników, notatki i zadania oraz bramkę modeli /v1.",
      head: ["Funkcja", "Noyau", "T3 Code"],
      rows: [
        [
          "Architektura",
          "Serwer self-hosted (trwałe sesje tmux, systemd lub Docker) z aplikacją webową/PWA i aplikacją desktopową Electron; aplikacje na iPhone'a i Androida czekają na zatwierdzenie w sklepach",
          "Aplikacja desktopowa (macOS, Windows, Linux), aplikacja webowa i opublikowane aplikacje iOS/Android dla lokalnego lub zdalnego serwera",
        ],
        [
          "CLI agentów",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, agenci ACP, własne polecenia",
          "Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, dowolny agent ACP",
        ],
        [
          "Orkiestracja agentów",
          "Plany z pracą nocną dopasowaną do limitów, zaplanowane misje i cron, komunikacja między agentami, przegląd przez drugi model, tablice postępów",
          "Wątki kodowania z delegowaniem między silnikami; zaplanowane zadania; workflow w Labs (wznawianie po restarcie, harmonogramy, webhooki, zatwierdzenia)",
        ],
        [
          "Przekazanie między silnikami i pamięć",
          "Trwała pamięć każdego agenta w Noyau, odczytywana po zmianie silnika",
          "Przenośne przekazanie historii z budżetem między dostawcami",
        ],
        [
          "Kilka kont na silnik",
          "Kilka kont na silnik, limity na żywo, automatyczne przełączenie po wyczerpaniu limitu",
          "Konto służbowe i prywatne; celowo bez automatycznego przełączania",
        ],
        [
          "Wbudowana przeglądarka",
          "Przeglądarka dla każdej misji, którą możesz przejąć, opatrzyć adnotacjami i nagrać",
          "Przeglądarka podglądu obok wątku, z adnotacjami i nagraniami",
        ],
        [
          "Wielu użytkowników i sandbox",
          "Konta wieloużytkownikowe, role, passkeys, dziennik audytu; na Linuksie sandbox bwrap + Landlock",
          "Zarządzana polityka dla każdej maszyny i linki dla gości",
        ],
        [
          "Przestrzeń robocza i operacje",
          "Notatki (import z Obsidian/Notion), zadania Kanban, współdzielone pliki, mapa maszyn i usług na żywo",
          "Skupienie na sesjach kodowania, Git worktree i diffach",
        ],
        ["Sterowanie AI i głosem", "Pasek poleceń AI Ctrl+K i dyktowanie głosowe", "Wprowadzanie głosowe"],
        [
          "Bramka modeli i modele lokalne",
          "Bramka /v1 OpenAI i Anthropic z osobistymi kluczami ny_ i dziennymi limitami; Ollama i modele lokalne",
          "Brak modeli lokalnych; dostęp MCP dla zewnętrznych agentów",
        ],
        ["Dane o użyciu", "Brak telemetrii", "Podstawowe zdarzenia użycia domyślnie włączone, wyłączane przez DO_NOT_TRACK=1"],
        ["Licencja", "AGPL-3.0 (opcjonalna licencja komercyjna)", "MIT"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Chcesz agentów, którzy działają nieprzerwanie na twojej maszynie, współpracują, wykonują zaplanowane misje i zachowują pamięć przy zmianie silnika.",
        "Chcesz jednej self-hosted przestrzeni roboczej dla zespołu: sandboxy Linux, dziennik audytu, notatki, zadania Kanban, współdzielone pliki i bramka /v1.",
        "Chcesz sterować agentami z komputera lub telefonu, z jedną pamięcią współdzieloną między silnikami.",
        "Używasz już T3 Code lub Timon: Noyau importuje twoją konfigurację (zobacz przewodnik importu).",
      ],
      otherWinsTitle: "Kiedy T3 Code jest lepszy",
      otherWins: [
        "Wolisz liberalną licencję MIT i interfejs poświęcony wyłącznie kodowaniu.",
        "Chcesz zdalnego dostępu T3 Connect (za darmo do 3 hostów) z gotowymi do instalacji binarkami desktopowymi i opublikowanymi aplikacjami iOS/Android w sklepach.",
        "Chcesz szybkiego, uproszczonego kodowania bez dodatkowych modułów przestrzeni roboczej.",
      ],
      faq: [
        [
          "Jak Noyau zarządza wieloma kontami i silnikami?",
          "Możesz podłączyć kilka kont dla każdego silnika (np. Claude lub Codex) i w każdym profilu zdecydować, czy agent przełącza się na kolejne konto, czy przechodzi na inny silnik, odczytując przy tym swoją współdzieloną pamięć.",
        ],
        [
          "Czy Noyau obsługuje git worktree i delegowanie między agentami jak T3 Code?",
          "Tak. Każdy agent w Noyau może pracować w odizolowanym git worktree na własnej gałęzi, a agenci mogą wysyłać sobie wiadomości, forkować się i delegować sobie zadania.",
        ],
        [
          "Czy mogę przejść z T3 Code na Noyau?",
          "Tak. Noyau importuje konfigurację T3 Code lub Timon; przewodnik importu wymienia, co zostaje przeniesione.",
        ],
      ],
      sources: [
        ["T3 Code GitHub", "https://github.com/pingdotgg/t3code"],
        ["T3 Code FAQ", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["Dokumentacja dostawcy Claude w T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["Zdalny dostęp w T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["Dane o użyciu produktu w T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["Zaimportuj konfigurację Timon lub T3 Code", "/docs/import-timon-t3-code/"],
        ["Dlaczego Noyau", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau vs Timon · Rzetelne porównanie",
      description: "Porównaj Noyau i Timon na podstawie weryfikowalnych faktów: dwa stanowiska pracy z agentami na licencji AGPL-3.0, darmowa praca wieloużytkownikowa z SSO i sandboxem dla każdego członka kontra plan Pro, pipeline'y przeglądu, praca nocna i dostęp z telefonu.",
      eyebrow: "Noyau vs Timon",
      h1: "Noyau vs Timon",
      lead: "Timon i Noyau są sobie bliskie: oba są na licencji AGPL-3.0, oba uruchamiają na twojej maszynie CLI agentów, za które już płacisz, z tablicą Kanban, git worktree dla każdego zadania, drugim modelem do przeglądu, pracą nocną i przełączeniem, gdy wyczerpie się limit. Różnią się tym, dla kogo jest darmowa wersja, i tym, jak daleko każde z nich wychodzi poza pojedynczego programistę.",
      citable: "W skrócie: Timon (AGPL-3.0 z wyjątkiem dla pluginów, CLA, zastrzeżone znaki towarowe) to dopracowane stanowisko pracy z agentami dla Windows, macOS i Linuksa, z orkiestratorem, pipeline'em kod-przegląd-scalenie, wizualnymi workflow, rozszerzeniem Chrome i podpisanymi pluginami; jego darmowy plan to jeden użytkownik na jednej maszynie, a praca wieloużytkownikowa z rolami należy do planu Pro, którego cena nie została jeszcze opublikowana. Noyau (AGPL-3.0, opcjonalna licencja komercyjna) daje za darmo pracę wieloużytkownikową z rolami, OIDC SSO, passkeys i sandbox Linux dla każdego członka, zachowuje jedną pamięć każdego agenta między silnikami, a od wersji v0.306.0 ma też Plany z pracą nocną, przegląd przez drugi model, przeglądarkę dla każdej misji i Multichat.",
      head: ["Funkcja", "Noyau", "Timon"],
      rows: [
        [
          "Architektura",
          "Serwer self-hosted (trwałe sesje tmux, systemd lub Docker), aplikacja webowa do zainstalowania na telefonie, aplikacja desktopowa",
          "Demon w tle (systemd, launchd lub zaplanowane zadanie Windows) z aplikacją desktopową i interfejsem webowym",
        ],
        [
          "CLI agentów",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, agenci ACP, własne polecenia",
          "Claude Code, Codex, GitHub Copilot, Grok, opencode, Pi, Kimi, Ollama Cloud, Hermes, dowolny agent ACP, pluginy dostawców",
        ],
        [
          "Planowanie i praca nocna",
          "Plany dzielą pracę na uporządkowane części, każda z własnym silnikiem; uruchomienie od razu lub w nocy w tempie twoich limitów, z podsumowaniem rano; zaplanowane misje i cron",
          "Orkiestrator dzieli pracę na zadania Kanban z modelem dla każdej roli; rutyny, cron, webhooki GitHub/GitLab, wizualne workflow, nocne serie w tempie limitów",
        ],
        [
          "Przegląd przed scaleniem",
          "Tablica pokazuje gałąź, pull request i testy każdego zadania; opcjonalny przegląd przez drugi model",
          "Pipeline kod, przegląd i scalenie: jeden worktree na zadanie, recenzent na innym modelu, scalający, który uruchamia testy",
        ],
        [
          "Pamięć i limity",
          "Jedna trwała pamięć każdego agenta, odczytywana po zmianie konta lub silnika; kilka kont na silnik z limitami na żywo",
          "Pamięć agenta i lokalny skarbiec notatek wstrzykiwane do kolejnych misji; po wyczerpaniu limitu rozmowa przechodzi do następnego backendu",
        ],
        [
          "Wielu użytkowników",
          "Za darmo: konta, role, OIDC SSO, passkeys, dziennik audytu",
          "Darmowy plan: jeden użytkownik na jednej maszynie; wielu użytkowników z rolami i grupami w planach Pro i Cloud (cena nieopublikowana)",
        ],
        [
          "Izolacja między osobami",
          "Na Linuksie agenci i terminale każdego członka działają we własnym sandboxie bwrap + Landlock",
          "Każda misja działa na koncie systemowym Timon; ograniczona przez Landlock na Linuksie i przez sandbox macOS, bez ograniczeń na Windows",
        ],
        [
          "Przeglądarka i Multichat",
          "Przeglądarka dla każdej misji, którą możesz przejąć, opatrzyć adnotacjami i nagrać; Multichat z notatkami, zadaniami, plikami i terminalami obok agentów",
          "Wbudowana przeglądarka odizolowana dla każdej misji, z adnotacjami i nagraniami; siatka Multichat do dziewięciu agentów; rozszerzenie Chrome",
        ],
        [
          "Telefon",
          "Aplikacja webowa do zainstalowania z odpowiedziami z powiadomień, APK na Androida; aplikacje na iPhone'a i Androida czekają na zatwierdzenie w sklepach",
          "Interfejs webowy na telefonie z powiadomieniami push; Telegram",
        ],
        [
          "Przestrzeń robocza",
          "Notatki, zadania Kanban, współdzielone pliki, kalendarz, mapa maszyn i usług na żywo, bramka /v1 OpenAI/Anthropic",
          "Skarbiec notatek, konektory Gmail/Calendar/Drive, widżety, strony i motywy z podpisanych pluginów",
        ],
        ["Dane o użyciu", "Brak telemetrii", "Anonimowe statystyki użycia, domyślnie włączone, można je wyłączyć"],
        ["Licencja", "AGPL-3.0 (opcjonalna licencja komercyjna)", "AGPL-3.0-only z wyjątkiem dla pluginów; SDK i szablony na MIT; CLA"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Twój zespół potrzebuje już dziś wielu użytkowników, ról, OIDC SSO i passkeys, bez czekania na cenę płatnego planu.",
        "Agenci każdego członka muszą zostać we własnym sandboxie Linux, z dala od plików i kluczy pozostałych osób.",
        "Chcesz, żeby pamięć agenta podążała za nim przy zmianie silnika, i bramki /v1 dla twoich innych narzędzi.",
        "Używasz już Timon lub T3 Code: Noyau importuje twoją konfigurację (zobacz przewodnik importu).",
      ],
      otherWinsTitle: "Kiedy Timon jest lepszy",
      otherWins: [
        "Pracujesz sam na Windows lub macOS i chcesz natywnej usługi w tle oraz instalatora sprawdzanego względem podpisanej listy wydań.",
        "Chcesz orkiestratora z nazwanymi rolami (programista, recenzent, scalający) i wizualnego płótna workflow z przebiegami, które można odtworzyć.",
        "Chcesz rozszerzenia Chrome, dostępu przez Telegram, konektorów Gmail/Calendar/Drive i SDK pluginów opublikowanego na MIT w npm.",
      ],
      faq: [
        [
          "Czy Timon jest darmowy dla zespołu?",
          "Darmowy plan Timon jest dla jednego użytkownika na jednej maszynie. Konta wieloużytkownikowe z rolami należą do planów Pro i Cloud, których ceny nie były opublikowane w grudniu 2026. W Noyau wielu użytkowników z rolami, OIDC SSO, passkeys i sandbox dla każdego członka są za darmo.",
        ],
        [
          "Czy Noyau jest forkiem Timon?",
          "Nie. To niezależne projekty, które oba korzystają z AGPL-3.0 i oba sterują CLI agentów, do których już się logujesz; podejmują różne decyzje w kwestii zespołów, izolacji i pamięci.",
        ],
        [
          "Czy mogę przejść z Timon na Noyau?",
          "Tak. Noyau importuje konfigurację Timon lub T3 Code; przewodnik importu wymienia, co zostaje przeniesione.",
        ],
      ],
      sources: [
        ["Timon GitHub (README)", "https://github.com/ai-timon/timon"],
        ["Timon LICENSING.md", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["Timon TRADEMARKS.md", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Cennik Timon", "https://timon-ai.com/pricing"],
        ["Timon: kilka kont", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon: izolacja misji", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon: prywatność", "https://docs.timon-ai.com/usage/privacy"],
        ["Timon CHANGELOG", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["Zaimportuj konfigurację Timon lub T3 Code", "/docs/import-timon-t3-code/"],
        ["Dziennik zmian Noyau", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau vs LibreChat · Rzetelne porównanie",
      description: "Porównaj Noyau i LibreChat: orkiestracja lokalnych CLI agentów do kodowania w tmux kontra self-hosted czat z API wielu dostawców, MCP, sandboxing i koszty.",
      eyebrow: "Noyau vs LibreChat",
      h1: "Noyau vs LibreChat",
      lead: "LibreChat to wszechstronny webowy czat dla API modeli AI na licencji MIT. Noyau to centrum dowodzenia terminalowymi agentami do kodowania działającymi na twojej maszynie.",
      citable: "W skrócie: LibreChat łączy się z API modeli LLM (OpenAI, Anthropic, Google, AWS Bedrock, Ollama), oferując rozbudowany webowy czat, Artifacts i Code Interpreter; Noyau uruchamia lokalne CLI agentów do kodowania (Claude Code, Codex, Gemini CLI, OpenCode) w tmux z wykorzystaniem twoich obecnych subskrypcji, z dostępem do terminala na żywo, git worktree, zarządzaniem wieloma kontami i pamięcią między silnikami.",
      head: ["Funkcja", "Noyau", "LibreChat"],
      rows: [
        [
          "Jak działa AI",
          "Uruchamia lokalne CLI agentów w tmux (subskrypcje lub klucze API)",
          "Wywołuje bezpośrednio API modeli LLM (klucze API, Bedrock, Azure, Ollama); eksperymentalne BYOM w v0.8.9",
        ],
        [
          "Terminal i workflow Git",
          "Terminal xterm na żywo o jedno kliknięcie, git worktree, diffy i PR tura po turze",
          "Webowy interfejs czatu z Code Interpreter i Artifacts React/HTML",
        ],
        [
          "Współpraca agentów",
          "Szyna wiadomości między agentami, mapa wymian na żywo, współdzielone pliki i zadania projektu",
          "Kreator agentów z narzędziami MCP i wyszukiwaniem w plikach",
        ],
        [
          "Ciągłość przy limitach i zmianie silnika",
          "Automatyczne przełączanie połączonych kont po wyczerpaniu limitu; przenoszenie wątku między CLI z pamięcią",
          "Ręczna zmiana modelu/presetu w czacie",
        ],
        [
          "Wielu użytkowników i uwierzytelnianie",
          "Konta lokalne, passkeys (Face ID/Touch ID), role, sandbox Linux bwrap",
          "Dojrzałe uwierzytelnianie wielu użytkowników, OAuth2/OIDC/LDAP, presety",
        ],
        [
          "Bramka modeli (/v1)",
          "Wbudowana bramka OpenAI i Anthropic dla zewnętrznych narzędzi",
          "Korzysta z endpointów; nie jest zbudowany jako kokpit dla CLI",
        ],
        ["Licencja", "AGPL-3.0 (opcjonalna licencja komercyjna)", "MIT"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Chcesz korzystać z subskrypcji Claude Pro/Max lub ChatGPT/Codex CLI zamiast płacić stawki API za tokeny za agentów do kodowania.",
        "Potrzebujesz agentów edytujących prawdziwe lokalne repozytoria w git worktree, z bezpośrednim podglądem terminala.",
        "Chcesz monitorować agentów do kodowania i odpowiadać im z telefonu, z powiadomieniami push.",
      ],
      otherWinsTitle: "Kiedy LibreChat jest lepszy",
      otherWins: [
        "Chcesz gotowej na potrzeby firm aplikacji webowej w stylu ChatGPT z SSO OIDC/SAML/LDAP i licencją MIT.",
        "Twój zespół głównie czatuje z wieloma chmurowymi API, tworzy Artifacts lub korzysta z Code Interpreter w przeglądarce.",
        "Nie uruchamiasz lokalnych agentów CLI do kodowania w tmux.",
      ],
      faq: [
        [
          "Czy mogę używać Noyau razem z LibreChat?",
          "Tak. Możesz skierować LibreChat na bramkę modeli /v1 w Noyau, żeby współdzielić lokalne modele z Ollama lub vLLM z osobistymi kluczami i limitami zapytań, a jednocześnie nadzorować terminalowych agentów do kodowania w Noyau.",
        ],
        [
          "Które narzędzie jest stworzone do zdalnego sterowania Claude Code?",
          "LibreChat jest stworzony do czatu z API modeli. Noyau powstało specjalnie dla sesji Claude Code, Codex i Gemini CLI działających w tmux, z ustrukturyzowanymi kartami narzędzi, prośbami o zatwierdzenie i powiadomieniami na telefon.",
        ],
      ],
      sources: [
        ["LibreChat GitHub", "https://github.com/danny-avila/LibreChat"],
        ["LibreChat Docs", "https://www.librechat.ai/docs"],
        ["Funkcje Noyau", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau vs Paseo · Rzetelne porównanie",
      description: "Porównaj Noyau i Paseo: self-hosted orkiestracja agentów AI do kodowania, sandboxing bwrap dla wielu użytkowników, zarządzanie wieloma kontami, pamięć między silnikami oraz Apache-2.0 kontra AGPL-3.0.",
      eyebrow: "Noyau vs Paseo",
      h1: "Noyau vs Paseo",
      lead: "Zarówno Noyau, jak i Paseo uruchamiają CLI agentów do kodowania na twojej własnej maszynie i pozwalają sterować nimi z komputera, przeglądarki i telefonu.",
      citable: "W skrócie: Paseo (Apache-2.0) oferuje równoległe git worktree, orkiestrację agentów, publiczny rejestr pluginów (paseo.sh/plugins) i wbudowany relay szyfrowany end-to-end; Noyau (AGPL-3.0) dodaje serwer wieloużytkownikowy z rolami, dziennikiem audytu i sandboxingiem Linux bwrap, konfigurowalne przełączanie między wieloma kontami i silnikami, trwałą pamięć między silnikami, wbudowane notatki/zadania/pliki oraz zgodną z OpenAI bramkę modeli /v1.",
      head: ["Funkcja", "Noyau", "Paseo"],
      rows: [
        [
          "CLI agentów na twojej maszynie",
          "Tak (Claude Code, Codex, Gemini CLI, OpenCode, ACP, własne)",
          "Tak (Claude Code, Codex, Copilot, OpenCode, Pi, Antigravity, Muse Code)",
        ],
        [
          "Komputer, przeglądarka i telefon",
          "Web/PWA i Electron desktop już dziś; aplikacje iOS i Android w sklepach już wkrótce",
          "Tak (desktop, web, natywne iOS i Android, CLI)",
        ],
        ["Git worktree i komunikacja agent–agent", "Tak", "Tak"],
        ["Serwer wieloużytkownikowy i sandbox", "Tak: role, dziennik audytu, sandbox Linux bwrap", "Nieudokumentowane"],
        ["Przełączanie kont i silników", "Tak: konfigurowalne przełączanie między kontami i silnikami + okna 5h/7d", "Nieudokumentowane"],
        ["Pamięć współdzielona między silnikami", "Tak: trwała pamięć każdego agenta między CLI", "Nieudokumentowane"],
        [
          "Dostęp zdalny",
          "WireGuard, Tailscale, Cloudflare Tunnel, reverse proxy (Noyau Connect już wkrótce)",
          "Wbudowany relay szyfrowany end-to-end (getpaseo/paseo-relay) lub połączenie bezpośrednie/Tailscale",
        ],
        ["Pluginy i bramka modeli", "Wczesne izolowane pluginy + bramka /v1 OpenAI/Anthropic", "Publiczny rejestr pluginów (paseo.sh/plugins)"],
        ["Licencja", "AGPL-3.0 (opcjonalna licencja komercyjna)", "Apache-2.0"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Dzielisz jeden serwer z zespołem lub domownikami i potrzebujesz uprawnień dla każdego użytkownika, dziennika audytu i sandboxów Linux bwrap.",
        "Chcesz zarządzać wieloma kontami i mieć jedną trwałą pamięć współdzieloną przez Claude Code, Codex i Gemini.",
        "Chcesz mieć notatki projektu, zadania Kanban, współdzielone pliki i zgodną z OpenAI bramkę /v1 na tym samym serwerze self-hosted.",
      ],
      otherWinsTitle: "Kiedy Paseo jest lepsze",
      otherWins: [
        "Wolisz licencję Apache-2.0 z aktywną społecznością na Discordzie/Reddicie i publicznym rejestrem pluginów (`paseo plugin add`).",
        "Chcesz wbudowanego relayu szyfrowanego end-to-end, dostępnego od razu, bez konfigurowania WireGuard czy Tailscale.",
      ],
      faq: [
        [
          "Czy Noyau wymaga chmurowego relayu do zdalnego dostępu z telefonu?",
          "Nie. Już dziś możesz bez żadnych kosztów połączyć się z telefonu ze swoim Noyau przez WireGuard, Tailscale, Cloudflare Tunnel lub własne reverse proxy HTTPS. Wkrótce pojawi się też opcjonalne Noyau Connect.",
        ],
        [
          "Czym różnią się Noyau i Paseo pod względem izolacji użytkowników i pluginów?",
          "Noyau skupia się na serwerach wieloużytkownikowych z sandboxami Linux bwrap, dziennikami audytu i ciągłością pracy przy wielu kontach i silnikach (z wczesnymi izolowanymi pluginami), a Paseo na orkiestracji w jednym demonie na licencji Apache-2.0 z publicznym rejestrem pluginów i szyfrowanym relayem.",
        ],
      ],
      sources: [
        ["Paseo GitHub", "https://github.com/getpaseo/paseo"],
        ["Licencja Paseo (Apache-2.0)", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Paseo Plugins", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau vs Orca · Rzetelne porównanie",
      description: "Porównaj Noyau i Orca (stablyai/orca): spokojna wieloużytkownikowa przestrzeń agentów z pamięcią między silnikami, notatkami i sandboxem kontra gęste IDE oparte na worktree z Linear/Slack.",
      eyebrow: "Noyau vs Orca",
      h1: "Noyau vs Orca",
      lead: "Zarówno Noyau, jak i Orca uruchamiają twoje własne CLI agentów do kodowania w równoległych Git worktree i pozwalają śledzić je z komputera i telefonu.",
      citable: "W skrócie: Orca (stablyai/orca) to gęste IDE oparte na worktree dla zaawansowanych użytkowników, z adnotacjami w diffach, inspekcją przeglądarki w Design Mode oraz integracjami ze Slackiem i Linear; Noyau (AGPL-3.0) oferuje spokojniejsze, nieprzeładowane centrum dowodzenia z trwałą pamięcią między silnikami, wbudowanymi notatkami Obsidian, zadaniami Kanban i współdzielonymi plikami, monitoringiem maszyn i usług na żywo, sandboxingiem Linux bwrap dla wielu użytkowników oraz zgodną z OpenAI bramką /v1.",
      head: ["Funkcja", "Noyau", "Orca"],
      rows: [
        [
          "Interfejs i ergonomia",
          "Przejrzysty interfejs oparty na wątkach (komputer i telefon), stopniowo odsłaniana złożoność",
          "Gęste, wielopanelowe IDE oparte na worktree, stworzone dla bardzo zaawansowanych użytkowników",
        ],
        [
          "CLI agentów na twojej maszynie",
          "Tak (Claude Code, Codex, Gemini CLI, OpenCode, Pi, Oh My Pi, ACP)",
          "Tak (Claude Code, Codex, OpenCode, Pi, Grok)",
        ],
        ["Ten sam wątek w różnych silnikach", "Tak: trwała pamięć agenta podąża za nim między CLI", "Nie (osobne sesje agentów dla każdego worktree)"],
        [
          "Przestrzeń robocza (notatki, zadania, pliki)",
          "Wbudowane notatki Obsidian, Kanban oparty na dowodach wykonania i współdzielone pliki",
          "Tylko kod i diffy (zewnętrzne tablice Linear/GitHub)",
        ],
        ["Serwer wieloużytkownikowy i sandbox", "Tak: role, passkeys/Face ID, dziennik audytu, sandbox Linux bwrap", "Nastawienie na jednego użytkownika (desktop/SSH)"],
        ["Mapa maszyn i usług", "Mapa systemd/Docker na żywo, logi, naprawa i tryb uśpienia eco", "Nie"],
        [
          "Przegląd diffów i podgląd w przeglądarce",
          "Wbudowany diff, Git, cofanie i podgląd przeglądarki w wielu rozdzielczościach",
          "Przegląd diffów z adnotacjami i Chromium Design Mode",
        ],
        ["Integracje", "GitHub PR, MCP, bramka /v1 OpenAI/Anthropic", "GitHub, Linear, Slack companion, orca-mcp"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Chcesz przejrzystego, spokojnego interfejsu, z którego wygodnie korzystasz także na telefonie, bez przeładowanego wielopanelowego IDE.",
        "Chcesz jednej pamięci agenta, która przenosi wątek z Claude Code do Codex, plus przełączania kont po wyczerpaniu limitu.",
        "Chcesz mieć notatki, zadania Kanban, współdzielone pliki, monitoring maszyn na żywo i wieloużytkownikowy serwer z sandboxem w jednym narzędziu self-hosted.",
      ],
      otherWinsTitle: "Kiedy Orca jest lepsza",
      otherWins: [
        "Uwielbiasz gęsty, wielopanelowy kokpit w stylu IDE z rozsyłaniem promptów do wielu worktree i rozbudowanymi workflow w Linear/Slacku.",
        "Mocno polegasz na pakietach adnotacji do diffów linia po linii i inspekcji elementów w Chromium Design Mode.",
      ],
      faq: [
        [
          "Czym różnią się Noyau i Orca w codziennym użyciu?",
          "Orca mieści worktree, diffy, inspekcję przeglądarki i Linear/Slack w gęstym IDE na komputer. Noyau utrzymuje spokojny i czytelny interfejs zarówno na komputerze, jak i na telefonie, dodając współdzieloną pamięć między silnikami, notatki/Kanban/pliki, monitoring maszyn i sandboxing Linux dla wielu użytkowników.",
        ],
        [
          "Czy Noyau też potrafi izolować agentów w Git worktree?",
          "Tak. Noyau obsługuje osobne gałęzie Git i worktree dla każdego agenta, diffy na żywo i cofanie, a do tego sandboxing wieloużytkownikowy na Linuksie.",
        ],
      ],
      sources: [
        ["Orca GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau vs sam Claude Code (Remote Control) · Rzetelne porównanie",
      description: "Czy potrzebujesz Noyau, jeśli już używasz Claude Code? Porównaj Claude Code z Remote Control i aplikacją Claude z Noyau: silniki, pamięć między silnikami, droga danych, konta i zespoły.",
      eyebrow: "Noyau vs sam Claude Code",
      h1: "Noyau vs sam Claude Code",
      lead: "Noyau nie zastępuje Claude Code: uruchamia go. Prawdziwe pytanie brzmi, czy wystarczy ci Claude Code z Remote Control od Anthropic, czy chcesz wokół niego przestrzeni roboczej na własnym serwerze.",
      citable: "W skrócie: Remote Control w Claude Code łączy sesję Claude Code działającą na twojej maszynie z claude.ai/code i aplikacją Claude na iOS/Android przez API Anthropic (plany Pro, Max, Ultra, Team lub Enterprise; nie działa z kluczami API). Noyau to darmowa, open source (AGPL-3.0) przestrzeń robocza, którą hostujesz samodzielnie: uruchamia Claude Code obok Codex, Gemini CLI, OpenCode i innych CLI w tmux, zachowuje jedną pamięć każdego agenta między silnikami, potrafi przełączać konta po wyczerpaniu limitu i serwuje swój interfejs z twojej własnej maszyny.",
      head: ["Funkcja", "Noyau", "Sam Claude Code"],
      rows: [
        [
          "Czym jest",
          "Self-hosted przestrzeń robocza, która uruchamia i nadzoruje CLI agentów, w tym Claude Code",
          "Oficjalny agent do kodowania od Anthropic (terminal, IDE, aplikacja desktopowa, web)",
        ],
        [
          "Dostęp z telefonu i przeglądarki",
          "Aplikacja webowa/PWA serwowana przez twoją maszynę przez LAN, Tailscale, WireGuard lub twoje reverse proxy; aplikacje iOS i Android w sklepach już wkrótce",
          "Remote Control z claude.ai/code i aplikacji Claude na iOS/Android",
        ],
        [
          "Którędy biegnie rozmowa",
          "Między twoimi urządzeniami a twoją maszyną; prompty trafiają tylko do dostawcy AI, z którego korzystasz",
          "Przez API Anthropic; zapis rozmowy jest przechowywany na serwerach Anthropic, dopóki Remote Control jest połączone",
        ],
        [
          "Silniki",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Grok Build, Copilot, Kiro, Pi, agenci ACP, własne polecenia",
          "Modele Claude",
        ],
        [
          "Pamięć między silnikami",
          "Jedna trwała pamięć każdego agenta, odczytywana przy zmianie silnika",
          "CLAUDE.md i auto memory, w obrębie Claude Code",
        ],
        [
          "Kilka kont",
          "Kilka kont Claude w jednym profilu; opcjonalne przełączenie na inne konto lub silnik po wyczerpaniu limitu 5-godzinnego lub 7-dniowego",
          "Jedno logowanie naraz, zmieniane przez /login",
        ],
        [
          "Zespół",
          "Serwer wieloużytkownikowy: role, passkeys, SSO OIDC, dziennik audytu, sandbox Linux bwrap dla każdego członka",
          "Plany Team i Enterprise zarządzane w ustawieniach administracyjnych Anthropic",
        ],
        [
          "Obsługiwane metody logowania",
          "Wszystko, czego używa Claude Code: subskrypcja claude.ai, klucz API, Bedrock, bramka",
          "Remote Control wymaga planu claude.ai; niedostępne z kluczami API, Bedrock, własnym ANTHROPIC_BASE_URL ani przy Zero Data Retention",
        ],
        ["Licencja", "AGPL-3.0, za darmo (opcjonalna licencja komercyjna)", "Własnościowa, w ramach planów Claude"],
      ],
      noyauWinsTitle: "Kiedy dodać Noyau",
      noyauWins: [
        "Używasz więcej niż jednego silnika (Claude Code plus Codex, Gemini CLI lub OpenCode) i chcesz mieć je w jednym miejscu ze wspólną pamięcią.",
        "Chcesz zdalnego dostępu niezależnego od relayu dostawcy, także z kluczami API, Bedrock lub bramką, gdzie Remote Control jest niedostępne.",
        "Dzielisz maszynę z zespołem lub rodziną i potrzebujesz osobnych kont, SSO, dziennika audytu i sandboxów.",
      ],
      otherWinsTitle: "Kiedy sam Claude Code wystarczy",
      otherWins: [
        "Używasz tylko Claude Code i chcesz oficjalnej drogi przez aplikację Claude na telefonie, bez utrzymywania serwera.",
        "Chcesz zintegrowanych funkcji Anthropic od początku do końca: sesji w chmurze, Claude Desktop, subagentów i workflow synchronizowanych między urządzeniami.",
        "Masz plan Claude i nie potrzebujesz innych silników, współdzielonej pamięci ani administracji zespołem.",
      ],
      faq: [
        [
          "Czy po instalacji Noyau nadal potrzebuję Claude Code?",
          "Tak. Noyau uruchamia oficjalne CLI Claude Code zainstalowane na twojej maszynie, z twoim własnym logowaniem, i pokazuje każdą sesję jako czytelny wątek, z prawdziwym terminalem o jedno kliknięcie.",
        ],
        [
          "Czy mogę dalej używać Remote Control w Claude Code razem z Noyau?",
          "Tak. Remote Control to funkcja Claude Code i Noyau jej nie wyłącza. Wiele osób używa Noyau do nadzorowania wszystkich swoich agentów, silników i kont z jednego interfejsu self-hosted, a aplikacji Claude do sesji, które uruchamiają samodzielnie.",
        ],
      ],
      sources: [
        ["Claude Code Remote Control", "https://code.claude.com/docs/en/remote-control"],
        ["Przegląd Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Claude Code w przeglądarce", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["Dlaczego Noyau", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau vs Cursor Cloud Agents (Grok Build, dawniej Background Agents) · Rzetelne porównanie",
      description: "Porównaj Noyau z Cursor Cloud Agents, obecnie Grok Build Cloud Agents, a wcześniej Background Agents: twoja własna maszyna kontra chmurowe VM dostawcy, silniki, subskrypcje, dostęp dla zespołu i koszty.",
      eyebrow: "Noyau vs Cursor Cloud Agents",
      h1: "Noyau vs Cursor Cloud Agents",
      lead: "Background Agents w Cursorze stały się Cloud Agents, a obecnie są opisane w dokumentacji pod nazwą Grok Build. Działają w chmurowych maszynach wirtualnych zarządzanych przez dostawcę. Noyau uruchamia twoich agentów na maszynie, która należy do ciebie.",
      citable: "W skrócie: Cursor Cloud Agents (obecnie Grok Build Cloud Agents, dawniej Background Agents) klonują twoje repozytorium do odizolowanych chmurowych maszyn wirtualnych, mogą uruchamiać wielu agentów równolegle, gdy twój komputer jest wyłączony, można je startować z aplikacji desktopowej, cursor.com/agents, iOS, Slacka, GitHuba, Linear lub przez API, a zużywają limit płatnego planu. Noyau uruchamia Claude Code, Codex, Gemini CLI, Cursor CLI i innych agentów na twoim własnym komputerze lub serwerze, z subskrypcjami, które już masz, jedną pamięcią każdego agenta między silnikami i interfejsem self-hosted na komputer i telefon.",
      head: ["Funkcja", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "Gdzie działają agenci",
          "Na twoim własnym komputerze lub serwerze, w trwałych sesjach tmux",
          "W odizolowanych chmurowych VM zarządzanych przez dostawcę (maszyny self-hosted dostępne do wykonywania narzędzi)",
        ],
        [
          "Dostęp do kodu",
          "Twoja lokalna kopia robocza i git worktree; nic nie trzeba wysyłać",
          "Repozytorium klonowane z GitHub, GitLab, Azure DevOps lub Bitbucket; zmiany wypychane na gałąź",
        ],
        [
          "Silniki i modele",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor CLI, Grok Build, Copilot, Kiro, Pi, agenci ACP",
          "Wyselekcjonowany zestaw modeli w agencie dostawcy",
        ],
        [
          "Koszt",
          "Darmowe i open source; korzysta z subskrypcji lub kluczy API, które już masz",
          "Zużycie planu według stawki modelu; wymaga planu Premium, Teams, Enterprise lub starszego planu płatnego",
        ],
        [
          "Skąd uruchamiasz agentów i nimi sterujesz",
          "Aplikacja webowa/PWA i aplikacja desktopowa; telefon przez LAN, VPN lub tunel",
          "Aplikacja desktopowa, cursor.com/agents, aplikacja iOS, PWA na Androida, Slack, Teams, GitHub, Linear, Jira, API",
        ],
        ["Działa przy wyłączonym komputerze", "Tylko jeśli Noyau działa na stale włączonej maszynie (serwer domowy, VPS)", "Tak"],
        ["Pamięć między silnikami", "Jedna trwała pamięć każdego agenta, odczytywana po zmianie silnika", "W obrębie agenta dostawcy"],
        [
          "Zespół",
          "Konta self-hosted, role, SSO OIDC, dziennik audytu, sandbox Linux bwrap dla każdego członka",
          "Zespół u dostawcy ze współdzielonymi agentami, kontem serwisowym zespołu i kontrolą dostępu do repozytoriów",
        ],
        ["Licencja", "AGPL-3.0 (opcjonalna licencja komercyjna)", "Własnościowa usługa hostowana"],
      ],
      noyauWinsTitle: "Kiedy wybrać Noyau",
      noyauWins: [
        "Chcesz, żeby twój kod, sekrety i agenci zostali na twojej własnej maszynie lub serwerze, a nie w VM dostawcy.",
        "Płacisz już za Claude Code, Codex lub Gemini CLI i nie chcesz drugiego rachunku za użycie przy każdym uruchomieniu agenta.",
        "Łączysz różne silniki i chcesz jednej pamięci każdego agenta, przełączania między kontami i self-hosted przestrzeni roboczej dla zespołu.",
      ],
      otherWinsTitle: "Kiedy Cursor Cloud Agents są lepsze",
      otherWins: [
        "Chcesz wielu agentów równolegle bez utrzymywania włączonej maszyny, z zarządzanymi środowiskami w chmurze, snapshotami i zdalnym sterowaniem pulpitem.",
        "Twój zespół pracuje w Slacku, Linear, Jira lub komentarzach na GitHubie i chce uruchamiać agentów właśnie tam.",
        "Chcesz od razu dostawać zrzuty ekranu, nagrania wideo i logi dołączone do pull requestów gotowych do scalenia.",
      ],
      faq: [
        [
          "Czy Cursor Background Agents i Cloud Agents to to samo?",
          "Tak. Background Agents zmieniły nazwę na Cloud Agents, a dokumentacja przedstawia je teraz pod nazwą Grok Build. Działają w odizolowanych chmurowych VM, a nie na twoim laptopie.",
        ],
        [
          "Czy istnieje self-hosted alternatywa dla background agents w Cursorze?",
          "Noyau jest jedną z nich: utrzymuje agentów działających w tmux na twoim własnym komputerze lub serwerze, pozwala uruchamiać i śledzić ich z komputera lub telefonu i działa z Claude Code, Codex, Gemini CLI, OpenCode i Cursor CLI. Kompromis polega na tym, że maszyna z Noyau musi pozostać włączona.",
        ],
      ],
      sources: [
        ["Dokumentacja Cloud Agents", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["Dlaczego Noyau", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI (2026) · Noyau",
      description: "Porównaj pięć CLI agentów do kodowania obok siebie: Claude Code, Codex, OpenCode, GitHub Copilot CLI i Kiro CLI. Licencja, modele, kilka kont, limity na żywo, przełączanie po wyczerpaniu limitu i przekazanie pamięci w Noyau.",
      eyebrow: "Porównanie CLI agentów do kodowania",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "Nie musisz wybierać tylko jednego. Noyau uruchamia wszystkie pięć na twojej własnej maszynie, każdy w osobnej sesji tmux, ale nie każdy jest zintegrowany równie głęboko. Oto, co dostaje każdy z nich.",
      citable: "W skrócie: Noyau uruchamia Claude Code, Codex, OpenCode, GitHub Copilot CLI, Kiro CLI i około dwudziestu innych CLI agentów w tmux na twojej własnej maszynie. Claude Code i Codex mają najgłębszą integrację: kilka kont, 5-godzinne i tygodniowe limity na żywo, automatyczne przełączenie na inne konto po wyczerpaniu limitu i przekazanie historii, gdy agent przechodzi na inny silnik. OpenCode, Copilot CLI i Kiro CLI działają z wyborem modelu i wznawianiem ostatniej sesji w folderze; Noyau pokazuje dla nich plakietkę planu, ale nie odczytuje ich limitów.",
      head: ["W Noyau", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["Twórca i licencja", "Anthropic, własnościowa", "OpenAI, Apache-2.0", "Open source, MIT", "GitHub, własnościowa", "AWS, własnościowa"],
        [
          "Jak Noyau go uruchamia",
          "Wbudowana integracja",
          "Wbudowana integracja",
          "CLI z rejestru w tmux",
          "CLI z rejestru w tmux",
          "CLI z rejestru w tmux",
        ],
        ["Instalacja z przeglądarki", "Jedno kliknięcie (admin)", "Jedno kliknięcie (admin)", "Tak (npm)", "Tak (npm)", "Tak (skrypt instalacyjny; ręcznie na Windowsie)"],
        ["Wybór modelu", "Tak, odczytywany z zainstalowanego CLI", "Tak, z pamięci podręcznej modeli CLI", "Tak", "Tak, stała lista", "Tak"],
        ["Wznawianie", "Ten sam wątek", "Ten sam wątek", "Ostatnia sesja w folderze", "Ostatnia sesja w folderze", "Ostatnia sesja w folderze"],
        ["Kilka kont w profilu", "Tak, plus routery API", "Tak", "Tak", "Jedno logowanie", "Jedno logowanie"],
        ["Limity na żywo", "Okna 5-godzinne i 7-dniowe", "Okna limitów zapytań", "Tylko plakietka planu", "Tylko plakietka planu", "Tylko plakietka planu"],
        [
          "Przełączanie po wyczerpaniu limitu",
          "Na inne konto Claude albo na Codex lub Antigravity (opcjonalnie)",
          "Na inne konto Codex albo na Claude lub Antigravity (opcjonalnie)",
          "Nie",
          "Nie",
          "Nie",
        ],
        ["Przekazanie historii innemu silnikowi", "Tak", "Tak", "Nie", "Nie", "Nie"],
      ],
      noyauWinsTitle: "Wybierz Claude Code lub Codex, gdy",
      noyauWins: [
        "Uruchamiasz długie zadania i chcesz, żeby Noyau kontynuowało je na innym koncie lub silniku, gdy skończy się limit 5-godzinny lub tygodniowy.",
        "Chcesz przenosić agenta między silnikami tak, żeby nowy silnik odczytał jego historię.",
        "Chcesz widzieć limity wszystkich kont na jednym ekranie.",
      ],
      otherWinsTitle: "Wybierz OpenCode, Copilot CLI lub Kiro CLI, gdy",
      otherWins: [
        "Chcesz open source'owego agenta z dowolnie wybranym dostawcą modeli (OpenCode).",
        "Twój zespół już płaci za GitHub Copilot albo korzysta z AWS i Kiro.",
        "Potrzebujesz tylko agenta w trwałej sesji dostępnej z telefonu, ze wznawianiem i wyborem modelu.",
      ],
      faq: [
        [
          "Czy mogę jednocześnie uruchomić Claude Code, Codex i OpenCode w Noyau?",
          "Tak. Każdy agent to osobna sesja tmux na twojej maszynie, więc możesz uruchomić kilka silników obok siebie w tym samym projekcie, a jeśli chcesz, każdy we własnym Git worktree.",
        ],
        [
          "A co z innymi agentami lub agentami ACP?",
          "Noyau ma na liście także Gemini CLI, Antigravity, Cursor CLI, Grok Build, Pi, Amp, Goose, Aider, Qwen Code i inne, a do tego ogólny wpis dla dowolnego agenta Agent Client Protocol (ACP): wpisujesz jego polecenie, a Noyau pokazuje go jako wątek.",
        ],
      ],
      sources: [
        ["Przegląd Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["Dokumentacja OpenCode", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "Zastosowania · Noyau",
    description: "Prawdziwe scenariusze z Noyau: steruj Claude Code i Codex z telefonu, przenoś agenta między silnikami razem z jego pamięcią i postaw serwer dla zespołu z sandboxem.",
    eyebrow: "Zastosowania",
    h1: "Co ludzie budują i uruchamiają z Noyau.",
    lead: "Praktyczne konfiguracje: od programistów pracujących w drodze po małe zespoły dzielące jedną maszynę z Linuksem.",
    citable: "Noyau obsługuje typowe scenariusze: sterowanie Claude Code, Codex i Gemini CLI z telefonu; przenoszenie długiego zadania programistycznego między silnikami z jedną współdzieloną pamięcią; hostowanie wieloużytkownikowej przestrzeni roboczej AI do kodowania z sandboxingiem Linux bwrap i bramką modeli /v1; dostęp do agentów przez Tailscale bez otwartych portów; kontynuowanie pracy agenta po wyczerpaniu limitu 5-godzinnego lub tygodniowego; oraz logowanie zespołu przez SSO OpenID Connect (Authentik, Keycloak, Entra ID). Poradniki odpowiadają też na codzienne potrzeby: powiadomienie, gdy Claude Code lub Codex skończy pracę, uruchamianie kilku agentów równolegle w jednym repozytorium, utrzymanie ich działania po zamknięciu terminala lub SSH, przegląd zmian wprowadzonych przez agenta, planowanie pracy agenta, przekazanie mu klucza API bez wklejania go do czatu, udostępnienie lokalnych modeli Ollama zespołowi przez API zgodne z OpenAI oraz korzystanie z subskrypcji Claude lub ChatGPT w interfejsie webowym.",
    cards: [
      {
        key: "phone",
        title: "Steruj Claude Code i Codex z telefonu",
        summary: "Sparuj telefon kodem QR, odblokuj Face ID lub odciskiem palca, odpowiadaj na prośby o zatwierdzenie i odbieraj powiadomienia push, gdziekolwiek jesteś.",
      },
      {
        key: "quota",
        title: "Pamięć podąża za agentem między silnikami",
        summary: "Przenieś zadanie między Claude Code, Codex lub Antigravity, a kolejny silnik odczyta pamięć agenta.",
      },
      {
        key: "team",
        title: "Postaw dla zespołu serwer agentów AI z sandboxem",
        summary: "Jeden serwer Linux z odizolowanymi sandboxami bwrap dla członków, dziennikami audytu, współdzielonymi plikami projektu i bramką /v1 dla Ollamy.",
      },
      {
        key: "tailscale",
        title: "Claude Code na telefonie przez Tailscale",
        summary: "Bez otwartych portów, z prawdziwym certyfikatem HTTPS i kodem QR, który od razu wskazuje twój adres .ts.net.",
      },
      {
        key: "sso",
        title: "Logowanie zespołu przez Authentik lub Keycloak",
        summary: "SSO OpenID Connect z PKCE, kontrolowanym tworzeniem kont i uprawnieniami dla każdego członka.",
      },
      {
        key: "limits",
        title: "Nie przerywaj pracy agenta po wyczerpaniu limitu 5-godzinnego lub tygodniowego",
        summary: "Noyau przenosi agenta na inne z twoich kont albo, jeśli na to pozwolisz, na inny silnik i wznawia zadanie.",
      },
      {
        key: "notify",
        title: "Dostawaj powiadomienie, gdy agent skończy lub cię potrzebuje",
        summary: "Push na telefon lub komputer, gdy agent kończy pracę, zadaje pytanie lub czeka na zatwierdzenie, i cisza, dopóki działają jego zadania w tle.",
      },
      {
        key: "parallel",
        title: "Uruchom kilku agentów do kodowania równolegle w jednym repozytorium",
        summary: "Osobny git worktree i gałąź dla każdego agenta, wszystkie wątki obok siebie i diff każdej tury.",
      },
      {
        key: "persistent",
        title: "Claude Code działa dalej po zamknięciu terminala",
        summary: "Każdy agent żyje we własnej sesji tmux: zamknięcie karty, aplikacji czy SSH go nie zatrzymuje.",
      },
      {
        key: "review",
        title: "Sprawdź zmiany agenta AI, zanim trafią do main",
        summary: "Diff dla każdej tury, niezatwierdzonych zmian lub całej gałęzi, wywołania narzędzi z kodami wyjścia, a potem przygotowany commit i pull request.",
      },
      {
        key: "schedule",
        title: "Zaplanuj samodzielną pracę agenta AI do kodowania",
        summary: "Cykliczne prompty, wyzwalacze webhook i misje wykonywane w cyklach, z trybami zatwierdzania i powiadomieniami.",
      },
      {
        key: "secrets",
        title: "Przekaż agentowi klucz API bez wklejania go do czatu",
        summary: "Klucz trafia do prywatnego pliku 0600 na twojej maszynie; agent dostaje tylko ścieżkę do niego.",
      },
      {
        key: "gateway",
        title: "Udostępnij zespołowi lokalne modele przez jedno API",
        summary: "Jeden zgodny z OpenAI endpoint /v1 przed Ollamą lub vLLM, z osobnym kluczem, modelami i limitami dla każdej osoby.",
      },
      {
        key: "subscription",
        title: "Korzystaj z planu Claude lub ChatGPT w interfejsie webowym",
        summary: "Claude Code i Codex zalogowane twoim planem, w interfejsie webowym, desktopowym i na telefonie, z limitami na żywo.",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Jak dostać powiadomienie, gdy Claude Code lub Codex skończy pracę lub czeka na zatwierdzenie · Noyau",
      description: "Dostawaj powiadomienie push na telefon lub komputer, gdy Claude Code, Codex lub Gemini CLI kończy pracę, czeka na odpowiedź lub prosi o zatwierdzenie, bez pilnowania terminala.",
      eyebrow: "Poradnik · Powiadomienia",
      h1: "Dostawaj powiadomienie, gdy agent skończy lub cię potrzebuje.",
      lead: "Przestań zaglądać do terminala co kilka minut: niech agent sam da ci znać, gdy skończy, utknie na pytaniu lub będzie czekał na zatwierdzenie.",
      citable: "Aby dostać powiadomienie, gdy Claude Code, Codex lub Gemini CLI skończy pracę lub potrzebuje zatwierdzenia, uruchom agenta w Noyau (darmowym, open source, self-hosted). Noyau odczytuje hooki i ekran każdego agenta i wysyła powiadomienie push na telefon, do aplikacji desktopowej lub przeglądarki, gdy agent czeka na odpowiedź, prosi o zatwierdzenie, kończy swoją turę albo gdy odnawia się limit. Milczy, dopóki polecenia w tle lub subagenci wciąż działają, a ty wybierasz, które alerty chcesz dostawać dla każdego silnika.",
      stepsTitle: "Konfiguracja w trzech krokach",
      steps: [
        [
          "Uruchom agentów w Noyau",
          "Jedno polecenie instaluje Noyau jako usługę w tle; uruchamiasz z niego Claude Code, Codex lub Gemini CLI, każdego w osobnej sesji tmux na twojej maszynie.",
        ],
        [
          "Włącz powiadomienia",
          "Zezwól na powiadomienia w aplikacji webowej, w aplikacji desktopowej (macOS, Windows, Linux) lub na telefonie po sparowaniu go przez `noyau qr`.",
        ],
        [
          "Odpowiadaj z powiadomienia",
          "Stuknij je, żeby otworzyć wątek agenta: odpowiedz na pytanie, zatwierdź lub odrzuć akcję albo przeczytaj końcową odpowiedź.",
        ],
      ],
      faq: [
        [
          "Skąd mam wiedzieć, że Claude Code skończył, bez pilnowania terminala?",
          "Uruchom go w Noyau. Hooki Claude Code zgłaszają koniec każdej tury i każdą prośbę o zatwierdzenie; Noyau konfiguruje je za ciebie i zamienia w powiadomienia push na wszystkich sparowanych urządzeniach, z linkiem do wątku.",
        ],
        [
          "Czy przy długich zadaniach w tle będę dostawać powiadomienie co kilka minut?",
          "Nie. Noyau czeka około 20 sekund po zakończeniu tury i milczy, dopóki polecenia w tle lub subagenci wciąż działają, więc długie zadanie kończy się jednym alertem „gotowe”.",
        ],
      ],
      links: [
        ["feature-phone", "Aplikacja na telefon"],
        ["mobile", "Aplikacja mobilna i PWA"],
        ["download", "Zainstaluj Noyau"],
      ],
    },
    parallel: {
      title: "Jak uruchomić kilku agentów Claude Code lub Codex równolegle w jednym repozytorium · Noyau",
      description: "Uruchom kilku agentów AI do kodowania naraz w tym samym projekcie, tak by nie nadpisywali sobie zmian: osobny git worktree i gałąź dla każdego agenta, diffy dla każdej tury i agenci, którzy się koordynują.",
      eyebrow: "Poradnik · Agenci równolegli",
      h1: "Uruchom kilku agentów do kodowania równolegle w jednym repozytorium.",
      lead: "Dwóch agentów edytujących tę samą kopię roboczą nadpisuje sobie nawzajem pliki. Daj każdemu własny worktree i gałąź, a wszystkich śledź z jednego ekranu.",
      citable: "Aby uruchomić kilku agentów Claude Code, Codex lub Gemini CLI równolegle w jednym repozytorium bez konfliktów, uruchom ich w Noyau z włączoną opcją „Każdy nowy agent pracuje we własnym git worktree”: każdy agent pracuje wtedy na dedykowanej gałęzi w osobnym folderze, a Noyau pokazuje wszystkie wątki obok siebie, diff każdej tury i to, którzy agenci wciąż pracują. Każdą gałąź scalasz, gdy jest gotowa, a zespół agentów może podzielić się jedną misją i wysyłać sobie wiadomości.",
      stepsTitle: "Jak to zrobić",
      steps: [
        [
          "Włącz worktree dla projektu",
          "W ustawieniach projektu włącz opcję „Każdy nowy agent pracuje we własnym git worktree” (albo ustaw ją w pliku noyau.json projektu).",
        ],
        [
          "Uruchom jednego agenta na zadanie",
          "Każdy agent dostaje własną gałąź i folder; dla każdego wybierz Claude Code, Codex, Gemini CLI lub inny silnik.",
        ],
        [
          "Przejrzyj i scal każdą gałąź",
          "Panel Git pokazuje diff każdego agenta dla tury lub całej gałęzi i przygotowuje commit, push i pull request.",
        ],
      ],
      faq: [
        [
          "Czy dwóch agentów AI do kodowania może jednocześnie pracować w tym samym repozytorium git?",
          "Tak, jeśli każdy pracuje we własnym git worktree. Noyau tworzy go dla każdego agenta na dedykowanej gałęzi, więc ich zmiany pozostają rozdzielone, dopóki ich nie scalisz.",
        ],
        [
          "Czy agenci mogą się koordynować zamiast pracować na ślepo?",
          "Tak. „Uruchom zespół” startuje kilku agentów z jedną misją: dzielą się pracą i wysyłają sobie wiadomości, a każdy ma własny wątek, który możesz śledzić.",
        ],
      ],
      links: [
        ["feature-agents", "Agenci i Git"],
        ["feature-collaboration", "Zespoły agentów"],
        ["doc-noyau-json", "Worktree w noyau.json"],
      ],
    },
    persistent: {
      title: "Jak utrzymać Claude Code w działaniu po zamknięciu terminala lub SSH · Noyau",
      description: "Claude Code, Codex i Gemini CLI działają dalej, gdy zamykasz terminal lub kartę przeglądarki albo gdy zrywa się połączenie SSH: trwałe sesje tmux, które otwierasz ponownie z dowolnego urządzenia.",
      eyebrow: "Poradnik · Trwali agenci",
      h1: "Claude Code działa dalej po zamknięciu terminala.",
      lead: "Zamknięty terminal, zamknięta karta czy zerwane połączenie SSH nie powinny przerywać dwugodzinnego zadania.",
      citable: "Aby Claude Code, Codex lub Gemini CLI działały dalej po zamknięciu terminala lub utracie połączenia SSH, uruchamiaj je przez Noyau: każdy agent żyje we własnej sesji tmux zarządzanej przez usługę w tle, więc pracuje dalej, gdy zamkniesz kartę, aplikację lub połączenie, i przetrwa restarty oraz aktualizacje Noyau. Ten sam wątek otworzysz później z przeglądarki, aplikacji desktopowej lub telefonu. Jeśli praca ma trwać całą noc, zainstaluj Noyau na maszynie, która pozostaje włączona, np. na komputerze stacjonarnym, serwerze domowym lub VPS.",
      stepsTitle: "Jak to działa",
      steps: [
        [
          "Zainstaluj Noyau na maszynie, która wykonuje pracę",
          "Działa jako usługa w tle (systemd na Linuksie, LaunchAgent na macOS, WSL2 na Windowsie) i startuje razem z maszyną.",
        ],
        ["Uruchom agenta z Noyau", "Każdy agent działa we własnej sesji tmux; zamknięcie przeglądarki lub aplikacji desktopowej go nie zatrzymuje."],
        ["Wracaj z dowolnego miejsca", "Otwórz wątek z innego komputera lub telefonu; wiadomości wysłane w trakcie pracy agenta czekają na swoją kolej."],
      ],
      faq: [
        [
          "Dlaczego Claude Code się zatrzymuje, gdy rozłącza się moja sesja SSH?",
          "Bo działa jako proces potomny tej powłoki. tmux lub screen utrzymują go przy życiu, ale musisz ręcznie podłączać się z powrotem do surowego terminala. Noyau uruchamia każdego agenta w tmux za ciebie i pokazuje go jako czytelny wątek na dowolnym urządzeniu.",
        ],
        [
          "Czy agent działa dalej, gdy Noyau się restartuje lub aktualizuje?",
          "Tak. Sesje agentów żyją w tmux, poza procesem serwera Noyau, a Noyau ponownie się z nimi łączy po restarcie lub aktualizacji.",
        ],
      ],
      links: [
        ["feature-collaboration", "Agenci w tle"],
        ["doc-remote-access", "Dostęp zdalny"],
        ["download", "Zainstaluj Noyau"],
      ],
    },
    review: {
      title: "Jak przejrzeć zmiany agenta AI do kodowania przed scaleniem · Noyau",
      description: "Zobacz dokładnie, co zmienił Claude Code lub Codex: diff dla każdej tury, niezatwierdzonych zmian lub całej gałęzi, wywołania narzędzi z kodami wyjścia oraz przygotowany commit i pull request do sprawdzenia.",
      eyebrow: "Poradnik · Code review",
      h1: "Sprawdź zmiany agenta AI, zanim trafią do main.",
      lead: "Agent potrafi w jednej turze zmienić dziesiątki plików. Czytaj jego zmiany tura po turze, na jego własnej gałęzi, zanim cokolwiek zostanie scalone.",
      citable: "Aby przejrzeć zmiany wprowadzone przez agenta AI do kodowania, takiego jak Claude Code czy Codex, uruchom go w Noyau: każdy wątek ma panel Git, który pokazuje diff każdej tury, niezatwierdzone zmiany i całą gałąź, a także przygotowuje do sprawdzenia wiadomość commita, push i pull request. Wywołania narzędzi pojawiają się jako karty z kodem wyjścia i wynikiem. Przy osobnym git worktree dla każdego agenta jego praca zostaje na jego własnej gałęzi, dopóki jej nie scalisz.",
      stepsTitle: "Przegląd w trzech krokach",
      steps: [
        ["Niech agent pracuje na własnej gałęzi", "Włącz w projekcie osobny worktree dla każdego agenta, żeby jego zmiany zostały na dedykowanej gałęzi."],
        ["Czytaj diff tura po turze", "Otwórz panel Git, żeby zobaczyć, co zmieniła każda tura, niezatwierdzoną pracę lub całą gałąź względem bazowej."],
        ["Commit, push i pull request", "Noyau przygotowuje wiadomość commita i pull request; ty je edytujesz i zatwierdzasz."],
      ],
      faq: [
        [
          "Jak zobaczyć, które pliki zmienił Claude Code?",
          "W Noyau wywołania narzędzi z każdej tury są pogrupowane w karty, a panel Git wyświetla zmienione pliki z diffem dla danej tury, niezatwierdzonej pracy lub całej gałęzi.",
        ],
        [
          "Czy mogę cofnąć turę, która mi się nie podoba?",
          "Edytuj wiadomość, która ją rozpoczęła, a agent zacznie rozmowę od nowa tuż przed nią. Zmiany w plikach nie są cofane automatycznie: odrzuć je w Git, co jest proste, gdy agent pracuje na własnej gałęzi.",
        ],
      ],
      links: [
        ["feature-agents", "Agenci i Git"],
        ["doc-using", "Korzystanie z Noyau"],
        ["download", "Zainstaluj Noyau"],
      ],
    },
    schedule: {
      title: "Jak zaplanować uruchamianie agenta AI do kodowania co noc · Noyau",
      description: "Uruchamiaj Claude Code, Codex lub innego agenta do kodowania według harmonogramu lub z webhooka albo daj mu misję realizowaną w cyklach, z trybami zatwierdzania i powiadomieniami.",
      eyebrow: "Poradnik · Automatyzacje",
      h1: "Zaplanuj samodzielną pracę agenta AI do kodowania.",
      lead: "Nocne aktualizacje zależności, cotygodniowy audyt, poprawka po każdym nieudanym buildzie: niech agent wykona je w wątku, który przeczytasz następnego ranka.",
      citable: "Aby uruchamiać Claude Code, Codex lub innego agenta do kodowania według harmonogramu, użyj automatyzacji Noyau: zaplanuj cykliczny prompt dla agenta, wyzwalaj prompt z webhooka albo daj agentowi misję, którą realizuje w cyklach aż do skutku. Tryby zatwierdzania określają, co może robić bez pytania, a ty dostajesz powiadomienie, gdy cię potrzebuje lub skończy. Agenci działają na twojej własnej maszynie, więc musi być ona wtedy włączona.",
      stepsTitle: "Jak to skonfigurować",
      steps: [
        ["Wybierz projekt i silnik", "Zdecyduj, gdzie agent pracuje i czy uruchamia go Claude Code, Codex czy inny silnik."],
        [
          "Zaplanuj prompt lub ustaw misję",
          "Utwórz cykliczny prompt (co noc, w każdy poniedziałek…), wyzwalacz webhook albo misję z celem, który agent realizuje w cyklach.",
        ],
        [
          "Określ, co może robić sam",
          "Wybierz jeden z czterech trybów zatwierdzania; o wszystko spoza niego agent zapyta, a ty odpowiesz z powiadomienia.",
        ],
      ],
      faq: [
        [
          "Czy Claude Code może działać według harmonogramu cron?",
          "Claude Code nie ma własnego harmonogramu. Zadanie cron uruchamiające `claude -p` działa, ale zostawia po sobie tylko logi. Noyau planuje prompt w prawdziwym wątku agenta, który możesz przeczytać i kontynuować, z zatwierdzeniami i powiadomieniami.",
        ],
        [
          "Czy mój komputer musi być włączony?",
          "Tak. Agenci działają na twojej maszynie, więc planuj ich na takiej, która jest wtedy włączona, np. na komputerze stacjonarnym, serwerze domowym lub VPS.",
        ],
      ],
      links: [
        ["feature-agents", "Misje i automatyzacje"],
        ["feature-phone", "Powiadomienia"],
        ["doc-api", "Webhooki i API"],
      ],
    },
    secrets: {
      title: "Jak przekazać agentowi AI klucz API bez wklejania go do czatu · Noyau",
      description: "Gdy Claude Code lub Codex prosi o klucz API lub token, zapisz go w prywatnym pliku na swojej maszynie zamiast w rozmowie, żeby nie trafił do historii czatu.",
      eyebrow: "Poradnik · Sekrety",
      h1: "Przekaż agentowi klucz API bez wklejania go do czatu.",
      lead: "Klucz wklejony do promptu zostaje w historii rozmowy, w plikach z zapisem sesji, a czasem nawet w commitach.",
      citable: "Gdy agent do kodowania działający w Noyau prosi o klucz API lub token, Noyau pokazuje kartę „Prośba o sekret” zamiast pozwalać ci wkleić go do rozmowy. Wartość jest zapisywana w prywatnym pliku na twojej maszynie, który może odczytać tylko twój użytkownik (uprawnienia 0600), a agent dostaje wyłącznie ścieżkę do pliku z poleceniem, by nigdy jej nie wyświetlać, więc klucz nie trafia do historii czatu. Stare pliki z kluczami są usuwane po 24 godzinach, a odrzucona prośba pozostaje odrzucona.",
      stepsTitle: "Co się dzieje",
      steps: [
        ["Agent prosi o klucz", "Noyau rozpoznaje prośbę w odpowiedzi agenta i pokazuje kartę z przyciskami „Zapisz bezpiecznie” i „Odmów”."],
        ["Wpisujesz klucz w karcie", "Trafia on prosto do prywatnego pliku 0600 na serwerze, nigdy do pola wiadomości ani do wątku."],
        ["Agent odczytuje go z pliku", "Dostaje ścieżkę do pliku i używa klucza w swoich poleceniach, nie wypisując go."],
      ],
      faq: [
        [
          "Czy wklejanie klucza API do Claude Code lub Codex jest bezpieczne?",
          "Działa, ale klucz zostaje wtedy w historii rozmowy i w plikach z zapisem sesji. Karta sekretu w Noyau trzyma go w prywatnym pliku i przekazuje agentowi tylko ścieżkę.",
        ],
        [
          "Co, jeśli nie chcę podawać klucza?",
          "Kliknij Odmów: karta znika i już nie wraca, nawet po przełączeniu na widok terminala lub przeładowaniu strony.",
        ],
      ],
      links: [
        ["feature-security", "Bezpieczeństwo"],
        ["feature-agents", "Agenci"],
        ["download", "Zainstaluj Noyau"],
      ],
    },
    gateway: {
      title: "Jak udostępnić zespołowi lokalne modele Ollama przez API zgodne z OpenAI · Noyau",
      description: "Daj współpracownikom i narzędziom dostęp do swoich modeli z Ollama, vLLM, LiteLLM lub LM Studio przez jeden zgodny z OpenAI endpoint /v1, z osobistym kluczem, regułami modeli i limitami dla każdej osoby.",
      eyebrow: "Poradnik · Bramka modeli",
      h1: "Udostępnij zespołowi lokalne modele przez jedno API.",
      lead: "Otwarcie portu Ollamy na sieć daje wszystkim dostęp do wszystkiego, bez kluczy i bez limitów.",
      citable: "Aby współpracownicy i narzędzia mogli korzystać z twoich modeli z Ollama, vLLM, LiteLLM lub LM Studio bez ich bezpośredniego wystawiania, postaw przed nimi bramkę modeli Noyau: udostępnia ona endpointy `/v1` zgodne z OpenAI i `/v1/messages` Anthropic, daje każdej osobie własny klucz `ny_` i stosuje reguły modeli dla ról oraz limity zapytań i tokenów. Narzędzia takie jak OpenCode, Continue, Cline, Aider czy twoje własne skrypty korzystają wtedy z adresu Noyau z tym kluczem.",
      stepsTitle: "Jak to skonfigurować",
      steps: [
        [
          "Podłącz swoje serwery modeli",
          "W Administracji użyj Ollamy zarządzanej przez Noyau albo dodaj istniejący endpoint vLLM, LiteLLM lub LM Studio.",
        ],
        ["Utwórz klucz dla każdej osoby lub narzędzia", "Każdy klucz `ny_` należy do członka, z modelami, których może używać, oraz jego limitami zapytań i tokenów."],
        [
          "Skieruj narzędzia na Noyau",
          "Jako bazowy URL OpenAI podaj adres Noyau z dopiskiem `/v1` (lub `/v1/messages` dla klientów Anthropic) razem z kluczem `ny_`.",
        ],
      ],
      faq: [
        [
          "Jak dać zespołowi dostęp do Ollamy bez otwierania portu 11434?",
          "Zostaw Ollamę na localhost i pozwól odpowiadać bramce Noyau: członkowie uwierzytelniają się osobistymi kluczami `ny_` przez HTTPS, a ty w każdej chwili możesz unieważnić klucz lub ograniczyć jego modele.",
        ],
        [
          "Które narzędzia mogą korzystać z bramki Noyau?",
          "Wszystko, co przyjmuje bazowy URL zgodny z OpenAI i klucz API, np. OpenCode, Continue, Cline, Aider lub oficjalne SDK OpenAI, a także klienci Anthropic Messages na `/v1/messages`.",
        ],
      ],
      links: [
        ["feature-gateway", "Bramka modeli"],
        ["doc-gateway", "Dokumentacja bramki"],
        ["usecase-team", "Serwer dla zespołu"],
      ],
    },
    subscription: {
      title: "Jak korzystać z planu Claude Pro/Max lub ChatGPT w interfejsie webowym · Noyau",
      description: "Korzystaj z subskrypcji Claude lub ChatGPT, za którą już płacisz, przez Claude Code i Codex, z interfejsu webowego, desktopowego lub na telefonie, zamiast z kluczy API rozliczanych za tokeny.",
      eyebrow: "Poradnik · Subskrypcje",
      h1: "Korzystaj z planu Claude lub ChatGPT w interfejsie webowym.",
      lead: "Większość self-hosted interfejsów webowych AI wymaga kluczy API rozliczanych za tokeny. Plany do kodowania działają przez oficjalne narzędzia wiersza poleceń.",
      citable: "Plany Claude Pro i Max działają w Claude Code, a plany ChatGPT w Codex, przez oficjalne logowanie każdego dostawcy, a nie klucz API. Noyau uruchamia te oficjalne CLI na twojej maszynie i daje im interfejs webowy, desktopowy i na telefon, więc dalej korzystasz z planu, za który już płacisz, ze śledzeniem limitów 5-godzinnych i tygodniowych na żywo oraz z kilkoma kontami na silnik, jeśli je masz. Sprawdź warunki swojego dostawcy dla twojego planu.",
      stepsTitle: "Jak to skonfigurować",
      steps: [
        ["Zainstaluj Noyau", "Jedno polecenie na Linuksie, macOS lub Windowsie (WSL2); Noyau może za ciebie zainstalować Claude Code, Codex i inne silniki."],
        [
          "Zaloguj się swoim planem",
          "Otwórz z Noyau oficjalne logowanie silnika (konto Claude dla Claude Code, konto ChatGPT dla Codex); klucz API nie jest potrzebny.",
        ],
        ["Pracuj z dowolnego ekranu", "Uruchamiaj agentów z przeglądarki, aplikacji desktopowej lub telefonu; Noyau pokazuje pozostały limit każdego konta."],
      ],
      faq: [
        [
          "Czy mogę używać subskrypcji Claude Max w interfejsie webowym zamiast płacić za kredyty API?",
          "Interfejsy czatu, takie jak Open WebUI czy LibreChat, wywołują API modeli, które są rozliczane za tokeny. Noyau steruje oficjalnym CLI Claude Code zalogowanym twoim planem Claude i pokazuje je w interfejsie webowym; zapytania nadal przechodzą przez sam Claude Code.",
        ],
        [
          "Czy Noyau widzi lub przechowuje moje dane logowania?",
          "Każdy silnik loguje się przez swój oficjalny proces i trzyma dane uwierzytelniające na twojej maszynie. Noyau działa na tej samej maszynie, bez konta w chmurze i bez telemetrii.",
        ],
      ],
      links: [
        ["feature-accounts", "Konta i limity"],
        ["usecase-limits", "Praca mimo limitu"],
        ["download", "Zainstaluj Noyau"],
      ],
    },
    phone: {
      title: "Steruj Claude Code, Codex i Gemini CLI z telefonu · Noyau",
      description: "Jak monitorować, zatwierdzać i kierować pracą Claude Code, Codex i Gemini CLI z iPhone'a lub Androida dzięki Noyau, parowaniu kodem QR, passkeys oraz WireGuard lub Tailscale.",
      eyebrow: "Zastosowanie · Sterowanie z telefonu",
      h1: "Steruj Claude Code i Codex z telefonu.",
      lead: "Agenci działają w tmux na twojej stacji roboczej lub serwerze domowym, a ty odpowiadasz im z dowolnego miejsca, bez męczenia się z SSH na klawiaturze telefonu.",
      citable: "Aby sterować Claude Code, Codex lub Gemini CLI z telefonu, zainstaluj Noyau na swojej maszynie z Linuksem, macOS lub Windowsem (WSL2), zeskanuj kod QR wyświetlany przez `noyau qr`, dodaj aplikację webową do ekranu głównego (albo użyj nadchodzących aplikacji iOS/Android) i łącz się zdalnie przez WireGuard, Tailscale lub Cloudflare Tunnel.",
      stepsTitle: "Jak to działa w trzech krokach",
      steps: [
        [
          "Uruchom Noyau na swojej maszynie",
          "Jedno polecenie instaluje Noyau jako usługę w tle i uruchamia CLI twoich agentów w trwałych sesjach tmux.",
        ],
        [
          "Sparuj telefon kodem QR",
          "Uruchom `noyau qr`, otwórz link w Safari lub Chrome, dodaj go do ekranu głównego i odblokowuj przez Face ID lub odcisk palca dzięki passkeys.",
        ],
        [
          "Zatwierdzaj, odpowiadaj i przełączaj w drodze",
          "Dostawaj powiadomienia push, gdy agent potrzebuje odpowiedzi lub wyczerpie limit, odpowiadaj na karty zatwierdzeń jednym stuknięciem i przeglądaj diffy git z dowolnego miejsca.",
        ],
      ],
      faq: [
        [
          "Jaki interfejs pozwala sterować Claude Code i Codex z telefonu?",
          "Noyau oferuje aplikację webową (PWA) projektowaną z myślą o telefonie, którą możesz zainstalować już dziś i która łączy się bezpośrednio z twoją własną maszyną; aplikacje iOS i Android w sklepach pojawią się wkrótce. W przeciwieństwie do surowych terminali SSH Noyau formatuje wywołania narzędzi, diffy git i karty zatwierdzeń na jedno stuknięcie pod ekrany dotykowe.",
        ],
        [
          "Czy muszę otwierać porty na domowym routerze?",
          "Nie. Poradnik konfiguracji Noyau obsługuje WireGuard, Tailscale i Cloudflare Tunnels, więc możesz bezpiecznie łączyć się z agentami bez otwierania publicznych portów.",
        ],
      ],
      links: [
        ["mobile", "Poradnik: aplikacja mobilna i PWA"],
        ["download", "Zainstaluj Noyau"],
        ["doc-remote-access", "Dokumentacja dostępu zdalnego"],
      ],
    },
    quota: {
      title: "Pamięć, która podąża za agentem między silnikami AI do kodowania · Noyau",
      description: "Przenoś agenta między Claude Code, Codex i Antigravity bez tłumaczenia wszystkiego od nowa: jego pamięć jest przechowywana w Noyau i odczytywana przez kolejny silnik.",
      eyebrow: "Zastosowanie · Współdzielona pamięć",
      h1: "Pamięć podąża za agentem między silnikami.",
      lead: "Zmień silnik w połowie zadania, nie tracąc podjętych decyzji, ograniczeń i kolejnych kroków.",
      citable: "Każdy agent w Noyau ma jedną trwałą pamięć w Noyau, poza jakimkolwiek pojedynczym CLI: decyzje, ograniczenia, bieżący stan i kolejne kroki. Gdy agent przechodzi między Claude Code, Codex i Antigravity, kolejny silnik najpierw odczytuje tę pamięć, a dopiero potem kontynuuje — podczas gdy ponad 25 innych silników CLI działa obok siebie w tej samej przestrzeni roboczej.",
      stepsTitle: "Jak działa współdzielona pamięć",
      steps: [
        [
          "Jedna pamięć na agenta",
          "Każdy agent zapisuje trwałe notatki (decyzje, ograniczenia, bieżący stan, kolejne kroki) w Noyau, poza Gitem, z historią.",
        ],
        ["Zmień silnik z menu agenta", "Wybierz inny silnik dla tej samej tożsamości agenta; wątek pokazuje zmianę."],
        [
          "Kolejny silnik odczytuje pamięć",
          "Codex, Claude Code lub Antigravity najpierw odczytuje współdzieloną pamięć, więc podejmuje pracę tam, gdzie skończył poprzedni silnik.",
        ],
      ],
      faq: [
        [
          "Jak zachować kontekst, gdy przenoszę agenta z Claude Code do Codex?",
          "W Noyau trwała pamięć agenta i wątek rozmowy są przechowywane w Noyau, a nie w procesie pojedynczego CLI. Gdy zmieniasz silnik, Noyau każe nowemu najpierw odczytać tę pamięć, a dopiero potem kontynuować.",
        ],
        [
          "Czy Noyau może też korzystać z kilku kont tego samego silnika?",
          "Tak, opcjonalnie. Możesz podłączyć kilka kont dla każdego silnika i w każdym profilu zdecydować, czy agent przechodzi na inne konto po wyczerpaniu limitu; najpierw sprawdź warunki swojego dostawcy.",
        ],
      ],
      links: [
        ["feature-accounts", "Funkcja współdzielonej pamięci"],
        ["doc-agent-memory", "Dokumentacja pamięci agentów"],
        ["doc-agent-identities", "Dokumentacja tożsamości agentów"],
      ],
    },
    team: {
      title: "Self-hosted serwer agentów AI do kodowania dla zespołów z sandboxem Linux · Noyau",
      description: "Uruchom jeden serwer Noyau na własnej infrastrukturze dla zespołu lub domowników: uprawnienia dla każdego członka, sandboxy Linux bwrap, dziennik audytu, współdzielone notatki/zadania i bramka /v1 dla Ollamy.",
      eyebrow: "Zastosowanie · Zespół self-hosted",
      h1: "Jeden self-hosted serwer agentów dla całego zespołu.",
      lead: "Dzielcie moc obliczeniową, lokalne modele, briefy projektów i rezultaty na jednej maszynie z Linuksem, a dane logowania i przestrzenie robocze każdego członka pozostają odizolowane.",
      citable: "Noyau zamienia serwer Linux w wieloużytkownikową przestrzeń roboczą AI do kodowania, w której każdy członek ma własne logowanie, szczegółowe uprawnienia i agentów w sandboxie bwrap, odizolowanych od kluczy SSH hosta i innych projektów, a wszystko to wspiera niezmienny dziennik audytu i zgodna z OpenAI bramka modeli /v1.",
      stepsTitle: "Co zespół dostaje na jednym serwerze",
      steps: [
        [
          "Sandboxing Linux bwrap dla każdego członka",
          "Agenci i terminale członków działają bez uprawnień roota wewnątrz bubblewrap (bwrap) i widzą tylko własny katalog roboczy i folder domowy.",
        ],
        [
          "Szczegółowe uprawnienia i dziennik audytu",
          "Nowi członkowie zaczynają bez żadnych wrażliwych uprawnień; administratorzy przyznają indywidualnie prawa do agentów, terminala, pełnego dostępu lub komunikacji między agentami i przeglądają każdą akcję na koncie w dzienniku audytu.",
        ],
        [
          "Współdzielona bramka modeli /v1",
          "Udostępniaj Ollamę, vLLM, LiteLLM lub LM Studio za /v1/chat/completions i /v1/messages z osobistymi kluczami ny_, listami dozwolonych modeli i dziennymi limitami tokenów.",
        ],
      ],
      faq: [
        [
          "Jak Noyau izoluje agentów członków zespołu na współdzielonym serwerze Linux?",
          "Na Linuksie z przestrzeniami nazw użytkowników (user namespaces) Noyau uruchamia agentów i terminale członków wewnątrz bubblewrap (bwrap) z ich własnym odizolowanym katalogiem domowym i folderem roboczym, co blokuje dostęp do kluczy SSH hosta, danych serwera Noyau i niepowiązanych projektów.",
        ],
        [
          "Czy zewnętrzne narzędzia, takie jak Continue, Cline czy Aider, mogą korzystać z bramki modeli Noyau?",
          "Tak. Noyau udostępnia endpointy /v1 zgodne z OpenAI oraz /v1/messages Anthropic z osobistymi kluczami ny_ i regułami limitów zapytań i tokenów.",
        ],
      ],
      links: [
        ["feature-team", "Funkcja zespołu i sandboxa"],
        ["feature-gateway", "Bramka modeli i API"],
        ["doc-securite-multi-utilisateurs", "Dokumentacja bezpieczeństwa wielu użytkowników"],
      ],
    },
    tailscale: {
      title: "Claude Code na iPhonie lub Androidzie przez Tailscale · Noyau",
      description: "Krok po kroku: połącz się z Claude Code, Codex i innymi agentami z telefonu przez Tailscale, bez otwartych portów i z prawdziwym certyfikatem HTTPS, dzięki Noyau.",
      eyebrow: "Poradnik · Tailscale",
      h1: "Claude Code na telefonie przez Tailscale.",
      lead: "Agenci zostają na twoim komputerze, a ty łączysz się z nimi z dowolnego miejsca przez swój tailnet, bez otwierania portu na routerze.",
      citable: "Aby korzystać z Claude Code na iPhonie lub Androidzie przez Tailscale: zainstaluj Noyau na maszynie, na której działa Claude Code, uruchom `sudo tailscale up`, włącz certyfikaty HTTPS w konsoli Tailscale, uruchom `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`, a następnie zeskanuj `noyau qr` telefonem zalogowanym do tego samego tailnetu. Noyau wykrywa adres https://<machine>.<tailnet>.ts.net i umieszcza go w kodzie QR.",
      stepsTitle: "Konfiguracja w trzech krokach",
      steps: [
        [
          "Zainstaluj Noyau i Tailscale na maszynie",
          "Zainstaluj Noyau jednym poleceniem, potem Tailscale, i uruchom `sudo tailscale up`. Zainstaluj aplikację Tailscale na telefonie i zaloguj się do tego samego tailnetu.",
        ],
        [
          "Serwuj Noyau z prawdziwym certyfikatem",
          "W konsoli Tailscale włącz DNS > HTTPS Certificates, a potem uruchom `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`. Tailscale przekazuje ruch przez TLS do Noyau, więc bezpieczne ciasteczka i WebSockety działają dalej.",
        ],
        [
          "Sparuj telefon przez `noyau qr`",
          "Uruchom `noyau qr` i zeskanuj kod: wskazuje on twój adres .ts.net. Dodaj aplikację webową do ekranu głównego i odblokowuj ją przez Face ID lub odcisk palca.",
        ],
      ],
      faq: [
        [
          "Czy muszę otworzyć port na routerze, żeby korzystać z Tailscale?",
          "Nie. Tailscale łączy twoje urządzenia bez przekierowania portów, a Noyau jest dostępne tylko dla urządzeń w twoim tailnecie.",
        ],
        [
          "Czy mogę używać Tailscale bez `tailscale serve`?",
          "Tak. Otwórz https://100.x.y.z:4243 (adres maszyny w tailnecie) i raz zaakceptuj lokalny certyfikat Noyau albo zainstaluj /noyau-ca.cer na telefonie. `tailscale serve` jedynie oszczędza ci tego kroku dzięki prawdziwemu certyfikatowi.",
        ],
      ],
      links: [
        ["doc-remote-access", "Dokumentacja dostępu zdalnego"],
        ["mobile", "Aplikacja mobilna i PWA"],
        ["usecase-phone", "Sterowanie agentami z telefonu"],
      ],
    },
    sso: {
      title: "Jednokrotne logowanie do serwera agentów AI przez Authentik lub Keycloak (OIDC) · Noyau",
      description: "Pozwól zespołowi logować się do Noyau na własnym serwerze przez Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID lub dowolnego dostawcę OpenID Connect, z PKCE i kontrolowanym tworzeniem kont.",
      eyebrow: "Poradnik · SSO OIDC",
      h1: "Logowanie zespołu przez Authentik, Keycloak lub dowolnego dostawcę OIDC.",
      lead: "Twój zespół loguje się do serwera agentów przez dostawcę tożsamości, którego już używasz, a ty decydujesz, kto dostaje konto.",
      citable: "Noyau obsługuje standardowe jednokrotne logowanie OpenID Connect 1.0 (Authorization Code z PKCE S256, tokeny weryfikowane kluczami JWKS dostawcy). Administrator wpisuje w Administracji Issuer URL, client ID i opcjonalny client secret, rejestruje u dostawcy https://<your-noyau>/api/auth/oidc/callback i wybiera, jak traktować nowych użytkowników: tylko istniejące konta, konta oczekujące na zatwierdzenie przez administratora lub aktywni członkowie z bezpiecznymi ustawieniami domyślnymi, opcjonalnie z ograniczeniem do domen e-mail.",
      stepsTitle: "Konfiguracja w trzech krokach",
      steps: [
        [
          "Utwórz klienta u swojego dostawcy tożsamości",
          "W Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID lub GitLab utwórz klienta OpenID Connect z adresem przekierowania https://<your-noyau>/api/auth/oidc/callback.",
        ],
        [
          "Skonfiguruj SSO w Administracji Noyau",
          "Wpisz Issuer URL, client ID i client secret (opcjonalny dla publicznego klienta PKCE), kliknij Test discovery, żeby wczytać klucze podpisu, a następnie włącz SSO: na ekranie logowania pojawi się przycisk „Kontynuuj przez …”.",
        ],
        [
          "Zdecyduj, kto dostaje konto",
          "Dopasowuj tylko istniejące konta po adresie e-mail, twórz konta oczekujące na zatwierdzenie przez administratora albo twórz aktywnych członków z bezpiecznymi ustawieniami domyślnymi, opcjonalnie ograniczając je do swoich domen e-mail. Członkowie zachowują uprawnienia Noyau dla każdego członka, dziennik audytu i sandbox Linux.",
        ],
      ],
      faq: [
        [
          "Którzy dostawcy tożsamości działają z SSO w Noyau?",
          "Każdy dostawca OpenID Connect 1.0, który publikuje dokument discovery, np. Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID lub GitLab.",
        ],
        [
          "Czy SSO od razu daje nowym użytkownikom dostęp do agentów?",
          "Nie. Domyślnie zalogować się mogą tylko istniejące konta. Konta utworzone przez SSO startują z bezpiecznymi ustawieniami domyślnymi, a administratorzy przyznają prawa do agentów, terminala lub pełnego dostępu pojedynczo.",
        ],
      ],
      links: [
        ["feature-team", "Funkcja zespołu i sandboxa"],
        ["doc-securite-multi-utilisateurs", "Dokumentacja bezpieczeństwa wielu użytkowników"],
        ["usecase-team", "Self-hosted serwer dla zespołu"],
      ],
    },
    limits: {
      title: "Claude Code i Codex działają dalej po wyczerpaniu limitu 5-godzinnego lub tygodniowego · Noyau",
      description: "Gdy Claude Code lub Codex wyczerpie 5-godzinny lub tygodniowy limit użycia, Noyau może przenieść agenta na inne z twoich kont albo na inny silnik i wznowić przerwane zadanie. Jak to działa i jak to skonfigurować.",
      eyebrow: "Poradnik · Limity użycia",
      h1: "Agent pracuje dalej, gdy trafi na limit użycia.",
      lead: "Długie zadanie nie powinno stanąć o 3 w nocy, bo skończyło się 5-godzinne okno. Noyau pilnuje limitów i przekazuje agenta kontu lub silnikowi, który ma jeszcze zapas.",
      citable: "Noyau odczytuje 5-godzinne i 7-dniowe limity każdego konta Claude oraz limity zapytań każdego konta Codex. Gdy limit bezczynnego agenta spadnie do zera albo CLI wyświetli ekran limitu, Noyau uruchamia ten sam wątek ponownie na innym z twoich kont, które ma świeży, dodatni limit, a następnie wysyła agentowi wiadomość, by wznowił przerwane zadanie. Nigdy nie przełącza w trakcie aktywnej tury i nigdy nie wybiera konta o nieznanym limicie. Opcjonalny tryb przełącza też na inny silnik (Claude Code, Codex lub Antigravity) z przekazaniem historii.",
      stepsTitle: "Konfiguracja w trzech krokach",
      steps: [
        [
          "Dodaj swoje konta",
          "W Ustawienia > Konta i silniki dodaj konto Claude lub Codex: Noyau otwiera oficjalne logowanie (`claude auth login` lub `codex login --device-auth`) i pokazuje ci link oraz kod. Nigdy nie wpisujesz hasła w Noyau.",
        ],
        [
          "Wybierz, co ma się stać po wyczerpaniu limitu",
          "Wybierz Wyłączone, Inne konto (domyślnie) lub Inne konto albo silnik. Przełączenie na inny silnik czeka 3 minuty od osiągnięcia limitu i działa tylko wtedy, gdy żadne konto tego samego silnika nie jest gotowe.",
        ],
        [
          "Niech działa",
          "Gdy agent trafi na limit, w wątku pojawia się znacznik, dostajesz powiadomienie, a agent wznawia pracę na nowym koncie. Możesz też wyłączyć przełączanie dla pojedynczego agenta Claude.",
        ],
      ],
      faq: [
        [
          "Czy Noyau przełącza konto, zanim limit zostanie osiągnięty?",
          "Nie. Przełącza, gdy limit spadnie do zera lub CLI pokaże ekran limitu, nigdy w środku tury i nigdy, gdy oczekuje pytanie, subagent lub przekazanie.",
        ],
        [
          "Czy Anthropic lub OpenAI pozwalają na przełączanie między kilkoma kontami?",
          "Sprawdź warunki swojego dostawcy dla twojego planu. Noyau pokazuje to ostrzeżenie, gdy włączasz przełączanie. Przejście na inny silnik korzysta z innej posiadanej przez ciebie subskrypcji, a przełączanie możesz też całkowicie wyłączyć.",
        ],
      ],
      links: [
        ["feature-accounts", "Funkcja kont i pamięci"],
        ["usecase-quota", "Pamięć podąża za agentem między silnikami"],
        ["compare-coding-agents", "Porównanie CLI agentów do kodowania"],
      ],
    },
  },
};
