// SPDX-License-Identifier: AGPL-3.0-only
// German copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "Der selbst gehostete Workspace für deine KI-Agenten.", accent: "selbst gehostete Workspace", lead: "Claude Code, Codex und 25+ Engines, auf deinem Rechner." },
    demo: "Demo testen",
    platforms: { web: "Web-App fürs Handy" },
    points: { engines: "Deine Abos, jede Engine.", review: "Ein zweites Modell prüft die Arbeit.", browser: "Agenten, die das Web nutzen." },
    trust: ["Open Source", "Selbst gehostet", "Keine Telemetrie"],
  },
  scenes: {
    label: "Noyau, Szene für Szene", play: "Abspielen", pause: "Pause",
    caps: {
      merge: "Ein Bildschirm für alle.",
      away: "Sie arbeiten weiter, wenn du weg bist.",
      quota: "Kontingent leer? Nächstes Konto.",
      handoff: "Agenten übergeben sich die Arbeit.",
      phone: "Von deinem Handy aus.",
    },
    mergeLead: "Jeder Agent, seine Engine, sein Kontingent und worauf er wartet, an einem Ort. Antworte vom Schreibtisch oder vom Handy.",
    states: { working: "Arbeitet", waiting: "Wartet auf dich", done: "Fertig" },
    chat: { ask: "Füge Apple Pay zum Checkout hinzu.", did: "Fertig. 48 Tests bestehen.", ship: "Raus damit.", shipped: "Pull Request offen, CI grün." },
    plan: ["Rechnungen exportieren", "Tests schreiben", "Code prüfen", "Pull Request öffnen"],
    quota: { before: "14 Tests bestehen. Weiter geht's.", note: "Kontingent von Privat ist leer. Wechsel zu Team.", after: "Gleicher Thread, gleiches Gedächtnis. Ich mache weiter.", accounts: ["Privat", "Team"] },
    handoff: { ask: "Die Doku-Seite ist live. Testest du sie?", reply: "Beide Beispiele funktionieren." },
    phone: { ask: "Zahlungstest starten?", allow: "Erlauben", deny: "Ablehnen", reply: "Läuft." },
  },
};
