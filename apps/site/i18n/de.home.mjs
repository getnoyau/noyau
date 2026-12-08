// SPDX-License-Identifier: AGPL-3.0-only
// German copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open Source · Selbst gehostet · Mehrbenutzer", title: "Der selbst gehostete Workspace für deine KI-Agenten.", accent: "selbst gehostete Workspace", lead: "Steuere Claude Code, Codex und 25+ KI-Engines auf deiner Maschine — allein oder im Team, vom Desktop bis zum Handy." },
    jobs: {
      kicker: "Für echte Arbeit gebaut", title: "Vom ersten Prompt", accent: "bis zum gemergten Branch.",
      lead: "Entwickler sehen Branches, Pull Requests und CI. Alle anderen sehen denselben Fortschritt in einfachen Worten: Das entscheidet das Profil, das du bei der Einrichtung wählst.",
      items: {
        board: ["Board", "Jede Karte kennt ihren Branch.", "Branch, Pull Request, CI und Review erscheinen auf der Karte, während der Agent arbeitet, und die Karte wandert von selbst weiter."],
        plans: ["Pläne", "Abends übergeben.", "Beschreib die Aufgabe, prüf die Teile, und Noyau arbeitet sie im Zeitfenster ab, das du festlegst."],
        review: ["Review", "Ein zweites Modell prüft die Arbeit.", "Eine andere Engine prüft jede Änderung, bevor sie bei Ihnen ankommt, und sortiert die Korrekturen nach Schweregrad."],
        browser: ["Missionsbrowser", "Agenten, die das Web nutzen.", "Der Agent steuert einen echten Browser, während du zusiehst. Heft eine Notiz an die Seite oder übernimm mit einem Klick."],
        multichat: ["Multichat", "Vier Threads, ein Bildschirm.", "Verfolge Agenten aus mehreren Projekten nebeneinander, mit Notizen, dem Board oder deinem Kalender im Nachbarbereich."],
        team: ["Team", "Ein Server für das ganze Team.", "Konten, SSO und Sandboxes auf deiner eigenen Hardware. Jeder bekommt seine Agenten, die Schlüssel behältst du."],
      },
    },
    trust: {
      kicker: "Bleibt bei dir", title: "Nichts auf Vertrauen.", accent: "Prüf es selbst.",
      items: [
        ["Selbst gehostet", "Noyau läuft auf deinem Rechner oder deinem Server. Dein Code, deine Prompts und dein Gedächtnis laufen nie über unsere Server."],
        ["Open Source", "AGPL-3.0. Lies jede Zeile, forke es oder prüf es vor der Installation."],
        ["Signiert", "Signierte und notarisierte Desktop-Apps, signierte Release-Tags und ein Installer, der alles Unsignierte ablehnt."],
        ["Kostenlos", "Jede Funktion ist auf deiner eigenen Hardware kostenlos. Noyau Connect, Fernzugriff ohne VPN, ist die einzige kostenpflichtige Option."],
      ],
    },
    compareCta: "Zum vollständigen Vergleich",
  },
  scenes: {
    section: { kicker: "Das Produkt", title: "So arbeitet es.", accent: "Szene für Szene." },
    label: "Noyau, Szene für Szene", play: "Abspielen", pause: "Pause",
    tabs: [["cockpit", "Agenten"], ["models", "Jede Engine"], ["board", "Board mit Git"], ["plans", "Pläne über Nacht"], ["multi", "Multichat"], ["browser", "Missionsbrowser"]],
    caps: {
      models: ["Engine mitten im Thread wechseln.", "Wähl ein anderes Modell oder eine andere Engine; der Thread behält sein Gedächtnis."],
      board: ["Das Board folgt dem Code.", "Branch, PR, CI und Review durch ein zweites Modell auf jeder Karte."],
      plans: ["Heute Abend beschreiben. Morgen lesen.", "Noyau teilt die Aufgabe in Teile und arbeitet sie ab, während du schläfst."],
      multi: ["Vier Bereiche, frei kombiniert.", "Threads aus verschiedenen Projekten und ein Modul daneben."],
      browser: ["Der Agent steuert einen echten Browser.", "Du siehst live zu, heftest eine Notiz an oder übernimmst das Steuer."],
    },
  },
};
