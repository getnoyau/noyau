// SPDX-License-Identifier: AGPL-3.0-only
// Polish copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "Wtyczki",
    title: "Wtyczki · Noyau",
    description: "Rozszerzaj Noyau podpisanymi wtyczkami społeczności: katalog weryfikowany Ed25519, przypięte commity Git, jawne uprawnienia i otwarte SDK TypeScript/JS.",
    eyebrow: "Ekosystem wtyczek",
    h1: "Rozszerzaj Noyau podpisanymi wtyczkami społeczności.",
    lead: "Dodawaj własne panele, zakładki projektów, narzędzia agentów, hooki workflow i integracje zewnętrzne — weryfikowane podpisami Ed25519 i jawnymi uprawnieniami, zanim cokolwiek się zainstaluje.",
    ctaPrimary: "Zbuduj wtyczkę",
    ctaSecondary: "Przeglądaj rejestr na GitHubie",
    trustTitle: "Projektowane z myślą o bezpieczeństwie",
    trust: [
      ["Indeks podpisany Ed25519", "Noyau weryfikuje index.json.sig wbudowanym kluczem publicznym, zanim zaproponuje jakąkolwiek wtyczkę."],
      ["Przypięte, niezmienne commity", "Każda wersja wskazuje na 40-znakowy hash commita — nigdy na ruchomą gałąź."],
      ["Jawne uprawnienia", "Notatki, pliki, hosty sieciowe i narzędzia są deklarowane w noyau-plugin.json i pokazywane przed instalacją."],
      ["Tylko kod źródłowy, łatwy do audytu", "Żadnych nieprzejrzystych binarek ani zminifikowanych blobów: każdy plik to czytelny kod sprawdzany w CI."],
    ],
    catalogTitle: "Co mogą dodać wtyczki",
    catalogLead: "Instaluj z Administracja › Wtyczki › Instaluj › Katalog Noyau albo bezpośrednio z dowolnego repozytorium Git.",
    buildTitle: "Opublikuj wtyczkę w 3 krokach",
    buildLead: "Zacznij od oficjalnego przykładu, zwaliduj lokalnie i otwórz pull request do podpisanego katalogu.",
    steps: [
      [
        "Szkielet i walidacja",
        "Zacznij od examples/plugins/hello, zadeklaruj uprawnienia w noyau-plugin.json i uruchom npx noyau-plugin validate.",
      ],
      ["Testuj na żywo w Noyau", "Zainstaluj swoje repozytorium Git bezpośrednio w Administracja › Wtyczki › Instaluj › Git, żeby przetestować je na własnej maszynie."],
      [
        "Publikacja w podpisanym katalogu",
        "Otwórz PR w getnoyau/noyau-plugins z przypiętym 40-znakowym hashem commita. CI automatycznie weryfikuje i podpisuje indeks.",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "Kontakt · Noyau",
    description: "Skontaktuj się z zespołem Noyau w sprawie licencji Enterprise, wdrożenia OIDC SSO, umów wsparcia, opcji white-label lub listy oczekujących Noyau Connect.",
    eyebrow: "Kontakt",
    h1: "Porozmawiaj z zespołem Noyau.",
    lead: "Licencja Enterprise, wdrożenia zespołowe z OIDC SSO i sandboksem, wsparcie z SLA lub lista oczekujących Noyau Connect — odpowiadamy bezpośrednio.",
    whyTitle: "Dlaczego zespoły wybierają Noyau Enterprise",
    why: [
      ["Standardowe OIDC SSO i passkeye", "Od razu podłączysz Authentik, Keycloak, Okta, Microsoft Entra ID lub Google Workspace."],
      ["Sandbox Linux bwrap i log audytu", "Izoluj agentów każdego członka na własnych serwerach Linux, z niezmiennym logiem audytu administracji."],
      [
        "Zero vendor lock-in, zero dopłat za stanowisko",
        "Self-hosted na Twojej infrastrukturze, z Twoimi modelami Claude, Codex, Gemini lub lokalnymi z Ollama.",
      ],
      ["Licencja komercyjna i wsparcie z SLA", "Znieś sieciowe obowiązki AGPL, dodaj własny branding i korzystaj z bezpośredniego wsparcia inżynierów."],
    ],
    form: {
      topic: "Temat",
      topics: [
        ["enterprise", "Enterprise (licencja, SSO, wsparcie, white-label)"],
        ["waitlist", "Lista oczekujących Noyau Connect"],
        ["support", "Pytanie techniczne / wdrożenie"],
        ["other", "Inna sprawa"],
      ],
      name: "Imię i nazwisko",
      email: "Służbowy e-mail",
      company: "Firma / organizacja",
      teamSize: "Wielkość zespołu",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "Jak możemy pomóc?",
      placeholder: "Opowiedz o swoim zespole, dostawcy tożsamości (Okta, Entra, Keycloak…) lub celach wdrożenia.",
      submit: "Wyślij wiadomość",
      sending: "Wysyłanie…",
      success: "Wiadomość dotarła. Wkrótce odpowiemy na Twój e-mail.",
    },
  },
};
