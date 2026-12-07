// SPDX-License-Identifier: AGPL-3.0-only
// German copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open Source · Selbst gehostet · Kostenlos", title: "Alle KI-Agenten aus einem Cockpit steuern.", accent: "einem Cockpit", lead: "Claude Code, Codex, Gemini und über 25 weitere Engines arbeiten Seite an Seite auf deinem eigenen Rechner. Verfolge sie, gib frei, was zählt, und liefere aus, vom Schreibtisch oder vom Handy." },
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
    section: { kicker: "Das Produkt", title: "So arbeitet es.", accent: "Szene für Szene.", lead: "Das ist die echte Oberfläche, live gezeichnet: deine Agenten, ihr Fortschritt und die Entscheidungen, die auf dich warten." },
    label: "Noyau, Szene für Szene", play: "Abspielen", pause: "Pause",
    tabs: [["cockpit", "Cockpit"], ["models", "Jede Engine"], ["board", "Board mit Git"], ["plans", "Pläne über Nacht"], ["multi", "Multichat"], ["browser", "Missionsbrowser"]],
    caps: {
      cockpit: ["Alle Agenten, ein Cockpit.", "Der Thread in der Mitte, Plan und Änderungen daneben."],
      models: ["Engine mitten im Thread wechseln.", "Wähl ein anderes Modell oder eine andere Engine; der Thread behält sein Gedächtnis."],
      board: ["Das Board folgt dem Code.", "Branch, PR, CI und Review durch ein zweites Modell auf jeder Karte."],
      plans: ["Heute Abend beschreiben. Morgen lesen.", "Noyau teilt die Aufgabe in Teile und arbeitet sie ab, während du schläfst."],
      multi: ["Vier Bereiche, frei kombiniert.", "Threads aus verschiedenen Projekten und ein Modul daneben."],
      browser: ["Der Agent steuert einen echten Browser.", "Du siehst live zu, heftest eine Notiz an oder übernimmst das Steuer."],
    },
    you: "du", today: "Heute", message: "Nachricht", effort: "hoch", agentsLabel: "Agenten",
    status: { working: "arbeitet", waiting: "wartet auf dich", done: "erledigt" },
    agents: { checkout: "Checkout mit einem Tipp", e2e: "End-to-End-Tests", a11y: "Barrierefreiheit", billing: "Stripe-Abrechnung", api: "Öffentliche API v2", articles: "Launch-Artikel" },
    cockpit: { ask: "Apple Pay und Google Pay in den Checkout einbauen. Karten bleiben als Rückfalloption.", reply: "Ein PaymentSheet für alle drei Methoden, mit nativem Button je Plattform. Ich schreibe jetzt die Tests.", done: "Fertig und auf iPhone und Pixel getestet, Dark Mode inklusive.", overview: "Übersicht", history: "Verlauf", plan: "Plan", steps: ["Checkout-Ablauf lesen", "Gemeinsames PaymentSheet anlegen", "Apple Pay und Google Pay anbinden", "End-to-End-Tests ausführen"], pending: "Wartet auf dich", question: "Sollen späte Stornierungen die Servicegebühr erstatten?", later: "Später", answer: "Antworten", answered: "beantwortet", changes: "Änderungen" },
    models: { progress: "Jahresabos sind drin. Anteilige Gutschriften: 14 von 22 Fällen abgedeckt.", switchHint: "Gleicher Thread, gleiches Gedächtnis: Die nächste Engine macht dort weiter, wo die letzte aufgehört hat.", more: "Weitere Optionen", switched: "Jetzt auf Codex", kept: "Gedächtnis und Kontext übernommen", resume: "Weiter bei Fall 15: Erstattungen nach einem Tarifwechsel, danach die Rechnungen.", memory: "Übernommen", notes: ["Plan und offene Fragen", "Geänderte Dateien in diesem Branch", "Lektionen und Konventionen des Projekts"], hint: "Jede Engine liest denselben Thread und dasselbe Projektgedächtnis." },
    board: { board: "Board", list: "Liste", missions: "Missionen", dev: "Entwickler", plain: "Einfache Worte", cols: ["Offen", "In Arbeit", "Zu prüfen", "Erledigt"], tags: ["a11y", "Inhalt"], cards: ["Apple Pay und Google Pay", "Screenreader-Check", "Entwurf Launch-Artikel", "API v2 paginieren", "Jahresabos", "PDF-Rechnungen"], reviewing: "Im Review", approved: "Freigegeben", checking: "Wird geprüft", ok: "Sieht gut aus", merged: "gemergt", shipped: "Ausgeliefert", plainWorking: "Änderungen in Arbeit", plainReady: "Änderungen bereit · Prüfungen bestanden" },
    plans: { overnight: "Über Nacht", all: "Alle Pläne", title: "Öffentliche API v2, komplett", running: "Läuft", window: "23:00 → 07:00", autonomous: "Läuft ohne Rückfragen", engines: "Claude und Codex", parts: ["Cursor-Paginierung", "Rate-Limit-Header", "OpenAPI-Referenz", "SDK-Beispiele", "Changelog-Eintrag"], status: { done: "Erledigt", run: "In Arbeit", review: "In Prüfung", todo: "Wartet" }, pace: "Zeitfenster heute Nacht", paceNote: "3 von 5 Teilen erledigt", morning: "Deine Morgenzusammenfassung ist bereit", morningNote: "4 Teile erledigt, 1 zu prüfen" },
    multi: { layout: "Anordnung", addModule: "Modul", module: "Board", cardA: "OpenAPI-Referenz", cardB: "Rate Limits", cells: [["Bezahlbutton an den Dark Mode anpassen", "Native Buttons folgen jetzt auf beiden Plattformen dem Systemdesign."], ["Erstattungs-E-Mail entwerfen", "Entwurf fertig, mit anteiligem Betrag und nächstem Abrechnungsdatum."], ["Release Notes zu einem Beitrag machen", ""]] },
    browser: { live: "Live", drives: "Der Agent steuert", you: "Du steuerst", mission: "Mission", goal: "Launch-Seite auf dem Handy prüfen und reparieren, was nicht funktioniert.", steps: ["Launch-Seite mit 390 px geöffnet", "Auf „Kostenlos testen“ geklickt", "Button unterhalb des sichtbaren Bereichs", "Verschiebe ihn über die Preistabelle"], note: "Button grün lassen", takeOver: "Übernehmen" },
    phone: { notif: "braucht dein OK: git merge", now: "jetzt", ask: "Checkout mit einem Tipp mergen, sobald das Review durch ist.", review: "Das Review auf Codex ist bestanden. Ich frage vor dem Mergen.", permission: "Berechtigung", request: "Der Agent möchte ausführen:", allow: "Erlauben", deny: "Ablehnen", allowed: "erlaubt", merged: "Gemergt als" },
  },
};
