// SPDX-License-Identifier: AGPL-3.0-only
// German copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "Der selbst gehostete Workspace für deine KI-Agenten.", accent: "selbst gehostete Workspace", lead: "Claude Code, Codex und 25+ Engines, auf deinem Rechner." },
    demo: "Demo testen",
    platforms: { web: "Web-App fürs Handy" },
    points: { engines: "Deine Abos, jede Engine.", review: "Ein zweites Modell prüft die Arbeit.", browser: "Agenten, die das Web nutzen." },
    trust: ["Open Source", "Selbst gehostet", "Keine Telemetrie"],
    now: {
      computer: {
        title: "Deine Agenten nutzen deinen Rechner, wie du es tun würdest.",
        points: ["Jede App, jede Systemeinstellung.", "Beaufsichtigt: Du gibst einen Plan frei. Oder autonom.", "Maus berührt, und der Bildschirm gehört wieder dir.", "Captchas und Anmeldungen kommen zu dir, auch aufs Handy."],
        note: "Standardmäßig aus. Linux und macOS; noch nicht mit der üblichen Windows-Installation.",
        cta: "Computersteuerung",
      },
      voice: { title: "Sprich mit Noyau.", text: "Seiten öffnen, aus deinen Daten antworten und für den Rest einen Agenten anbieten." },
      playbooks: { title: "Arbeit, die sich selbst prüft.", text: "Playbooks prüfen jeden Schritt und machen nach einem Absturz weiter. Missionen bleiben nie hängen." },
      plugins: { title: "Plugins, wie Social.", text: "Konten, Veröffentlichungskalender, Audit und Trends, in einem Plugin." },
      soon: "Video demnächst",
    },
  },
  scenes: {
    label: "Noyau, Szene für Szene", play: "Abspielen", pause: "Pause", seek: "Position in der Szene", speed: "Doppelte Geschwindigkeit",
    tabs: { merge: "Ein Bildschirm", tasks: "Aufgaben", flows: "Workflows", away: "Über Nacht", quota: "Kontingente", handoff: "Übergaben", notes: "Notizen", plugins: "Plugins", team: "Team", phone: "Handy" },
    caps: {
      merge: "Ein Bildschirm für alle.",
      tasks: "Deine Tickets, erledigt von deinen Agenten.",
      flows: "Ziel setzen, die Schritte folgen.",
      away: "Sie arbeiten weiter, wenn du weg bist.",
      quota: "Kontingent leer? Nächstes Konto.",
      handoff: "Agenten übergeben sich die Arbeit.",
      notes: "Deine Obsidian-Notizen, in beide Richtungen.",
      plugins: "Nur das, was du brauchst.",
      team: "Das ganze Team, ein Noyau.",
      phone: "Von deinem Handy aus.",
    },
    says: {
      merge: ["Fünf offene Terminals.", "Noyau *vereint* sie.", "Alles auf *einem Bildschirm*."],
      tasks: ["Schreib die Aufgabe.", "Bring sie *ins Rollen*.", "Branch, PR und Tests *auf der Karte*.", "Ein zweites Modell *findet den Fehler*."],
      flows: ["Wähle *ein Ziel*.", "Wende es *auf dein Projekt* an.", "Schritt *für Schritt*.", "Du behältst *das letzte Wort*."],
      away: ["Beschreibe *die Arbeit*.", "Noyau *teilt sie auf*.", "Es geht *über Nacht* weiter.", "Am Morgen *der Bericht*."],
      quota: ["Kontingent *leer*?", "Noyau nimmt *das nächste Konto*.", "Das Gedächtnis *kommt mit*.", "Deine Kontingente, *live*."],
      handoff: ["Stell *ein Team* zusammen.", "Agenten *schreiben sich*.", "Du siehst *jede Nachricht*."],
      notes: ["Schreib in *Obsidian*.", "Die Notiz erscheint *in Noyau*.", "Verbinde *deinen Vault* einmal.", "Sync *in beide Richtungen*."],
      plugins: ["Brauchst du *mehr*?", "Füge *ein Plugin* hinzu.", "*Sofort* aktiv."],
      team: ["Jemand *meldet sich an*.", "Wähle *die Rechte*.", "Bestätige.", "Das ganze Team, *ein Noyau*."],
      phone: ["Ein Agent *braucht deine Antwort*.", "Ein Tippen *genügt*.", "Die Arbeit *geht weiter*.", "Dein Desktop *zieht mit*."],
    },
  },
};
