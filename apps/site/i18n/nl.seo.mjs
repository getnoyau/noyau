// SPDX-License-Identifier: AGPL-3.0-only
// Dutch SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "Vergelijken",
  navUsecases: "Toepassingen",
  sourcesTitle: "Geverifieerde bronnen (november 2026)",
  faqTitle: "Veelgestelde vragen",
  homeCitable: "Noyau is een gratis, open-source (AGPL-3.0), zelf gehost commandocentrum voor AI-codeeragents. Het draait Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi en ACP-agents in tmux op je eigen machine, geeft elke agent één blijvend geheugen dat hem over engines heen volgt, en laat je elke agent volgen en bijsturen vanaf je desktop of telefoon.",
  compareHub: {
    title: "Noyau vs Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code en Cursor Cloud Agents",
    description: "Eerlijke, gecontroleerde vergelijkingen van Noyau met Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code en Cursor Cloud Agents: architectuur, agent-CLI's, geheugen over engines heen, multi-user OIDC-SSO, sandboxing en licenties.",
    eyebrow: "Vergelijkingen",
    h1: "Zo verhoudt Noyau zich tot de alternatieven.",
    lead: "Elke zelf gehoste tool lost een ander probleem op. Hieronder vind je controleerbare vergelijkingen op basis van de openbare documentatie van elk project, stand november 2026.",
    citable: "Kies Open WebUI of LibreChat voor webchat via API's of Ollama. Kies T3 Code of Paseo voor een gerichte codeer-app, of Timon voor een agentwerkplek voor één ontwikkelaar. Kies Noyau als je blijvende tmux-agents wilt die met elkaar praten, geplande missies uitvoeren en één geheugen over engines heen bewaren, een Linux-sandbox voor elk teamlid, en een gedeelde, zelf gehoste werkruimte (notities, Kanban-taken, gedeelde bestanden, /v1-gateway).",
    cardsTitle: "Uitgebreide vergelijkingen",
    cards: [
      {
        key: "open-webui",
        title: "Noyau vs Open WebUI",
        summary: "Cockpit voor agent-CLI's vs volwassen, zelf gehost chatplatform voor modellen met Open Terminal.",
      },
      {
        key: "t3-code",
        title: "Noyau vs T3 Code",
        summary: "Multi-user server met geheugen over engines heen en bwrap-sandbox vs gerichte codeer-app onder MIT-licentie.",
      },
      {
        key: "timon",
        title: "Noyau vs Timon",
        summary: "Gratis multi-user, SSO en een sandbox per lid vs een verzorgde werkplek voor één gebruiker, met een Pro-abonnement voor teams.",
      },
      {
        key: "librechat",
        title: "Noyau vs LibreChat",
        summary: "Orkestratie van terminal-codeeragents in tmux vs API-first chatinterface voor meerdere providers.",
      },
      {
        key: "paseo",
        title: "Noyau vs Paseo",
        summary: "Multi-user sandbox en geheugen over engines heen vs versleutelde relay en pluginregister.",
      },
      {
        key: "orca",
        title: "Noyau vs Orca",
        summary: "Rustige werkruimte met geheugen over engines heen en multi-user server vs compacte worktree-IDE.",
      },
      {
        key: "claude-code",
        title: "Noyau vs alleen Claude Code",
        summary: "Zelf gehoste multi-engine werkruimte vs Claude Code met Remote Control en de Claude-app van Anthropic.",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau vs Cursor Cloud Agents",
        summary: "Agents op je eigen machine met je eigen abonnementen vs cloud-VM's van de leverancier, betaald per gebruik (nu Grok Build).",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "Wat elke codeeragent-CLI in Noyau krijgt: accounts, live quota, wisselen bij limieten, overdracht van geheugen, hervatten.",
      },
    ],
    faq: [
      [
        "Is er een open-source alternatief voor Open WebUI voor codeeragent-CLI's?",
        "Noyau is een open-source commandocentrum onder AGPL-3.0, speciaal gebouwd voor codeeragent-CLI's (Claude Code, Codex, Gemini CLI, OpenCode) in plaats van chat-API's voor modellen. Open WebUI blijft sterker voor algemene modelchat en RAG, terwijl Noyau zich richt op tmux-agentsessies, gedeeld geheugen, git-worktrees en bijsturen vanaf je telefoon.",
      ],
      [
        "Vervangt Noyau Claude Code, Codex of Gemini CLI?",
        "Nee. Noyau start en bewaakt de officiële CLI's die al op je machine staan, met je bestaande abonnementen of API-sleutels, en maakt van elke tmux-sessie een leesbare thread met live toegang tot de terminal.",
      ],
      [
        "Waarom heeft Noyau een modelgateway als het agent-CLI's draait?",
        "Met de /v1-gateway van Noyau kunnen andere lokale tools (OpenCode, Continue, Cline, Aider of scripts) je Ollama-, vLLM-, LiteLLM- of LM Studio-modellen delen via ny_-sleutels per gebruiker, met limieten op aanvragen en tokens.",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau vs Open WebUI · Eerlijke vergelijking",
      description: "Vergelijk Noyau en Open WebUI op controleerbare feiten: agent-CLI's vs modelchat, Open Terminal, multi-user sandboxing, gebundelde quota, modelgateway en licenties.",
      eyebrow: "Noyau vs Open WebUI",
      h1: "Noyau vs Open WebUI",
      lead: "Open WebUI is de standaard zelf gehoste webchat voor Ollama en OpenAI-compatibele modellen. Noyau is een zelf gehost commandocentrum, speciaal gebouwd voor codeeragent-CLI's in de terminal.",
      citable: "Kort gezegd: Open WebUI blinkt uit in chatten met lokale en cloud-API's voor modellen, RAG en community-Tools/Functions; Noyau blinkt uit in het draaien van terminal-codeeragents (Claude Code, Codex, Gemini CLI, OpenCode) in tmux, met automatisch wisselen van account bij quotumlimieten, gedeeld geheugen over engines heen, git-worktrees en gratis Linux-bwrap-sandboxing per lid.",
      head: ["Functie", "Noyau", "Open WebUI"],
      rows: [
        ["Hoofdfocus", "Commandocentrum voor AI-codeeragent-CLI's in tmux", "Zelf gehost AI-chatplatform met RAG, Tools en Open Terminal"],
        [
          "Ondersteunde codeer-CLI's",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, ACP, eigen commando's",
          "Codex, Claude Code, Pi en ACP-agents via Open Terminal",
        ],
        ["Accounts bundelen voor quota", "Automatisch wisselen naar een ander account of andere engine bij de quotumlimiet", "Niet gedocumenteerd"],
        ["Geheugen over engines heen", "Blijvend geheugen per agent, opgeslagen in Noyau en teruggelezen na een wissel", "Van model wisselen binnen een chatthread"],
        [
          "Multi-user & sandbox",
          "Rollen, auditlog en Linux-bwrap-sandbox per lid inbegrepen (AGPL-3.0)",
          "RBAC-rollen; multi-user Open Terminal in één container (gratis), aparte containers per gebruiker (Terminals) vereisen een Enterprise-licentie",
        ],
        [
          "Git & werkruimte",
          "Git-worktrees per agent, diffs, opstellen van PR's, notities, taken, live servicekaart",
          "Focus op chat, kennisbanken, werkruimteprompts en Tools",
        ],
        [
          "Modelgateway (/v1)",
          "Ja (OpenAI- en Anthropic-formaat, ny_-sleutels en limieten per gebruiker)",
          "Ja (Ollama- en OpenAI-compatibele proxy/pipelines)",
        ],
        ["Licentie", "AGPL-3.0 (commerciële licentie optioneel)", "Open WebUI License (BSD-3 met brandingclausule)"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je betaalt al voor Claude Code-, Codex- of Gemini CLI-abonnementen en wilt ze aansturen vanaf je desktop of telefoon.",
        "Je wilt dat agents doorwerken wanneer één account zijn quotumvenster van 5 uur of 7 dagen bereikt.",
        "Je hebt geïsoleerde Linux-bwrap-sandboxes per teamlid nodig zonder Enterprise-licentie.",
      ],
      otherWinsTitle: "Wanneer Open WebUI voorloopt",
      otherWins: [
        "Je wilt vooral een rijke interface in ChatGPT-stijl bovenop Ollama of API-modellen, met RAG op documenten en beeldgeneratie.",
        "Je wilt een groot, volwassen ecosysteem van community-Tools, Functions en Pipelines.",
        "Je geeft de voorkeur aan een permissieve licentie in BSD-3-stijl (met de bijbehorende brandingclausule) boven AGPL-3.0.",
      ],
      faq: [
        [
          "Kan Noyau Open WebUI vervangen voor lokale Ollama-modellen?",
          "Ja, voor codeeragents en lokale API-gebruikers via de /v1-gateway van Noyau en OpenCode. Open WebUI biedt wel een rijkere interface voor algemeen chatten, RAG en een promptbibliotheek voor dagelijks gebruik van modellen.",
        ],
        [
          "Hoe verhoudt Open Terminal van Open WebUI zich tot Noyau?",
          "Open Terminal voegt agent-CLI's toe aan Open WebUI (werkruimtes in één container gratis, aparte containers per gebruiker via Terminals onder de Enterprise-licentie). Noyau maakt agent-CLI's tot zijn kern, met tmux-persistentie, gestructureerde gesprekskaarten, wisselen tussen accounts en engines, gedeeld geheugen over engines heen en bwrap-sandboxing onder AGPL-3.0.",
        ],
      ],
      sources: [
        ["Open WebUI GitHub", "https://github.com/open-webui/open-webui"],
        ["Open WebUI License", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals Multi-User", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["Waarom Noyau", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau vs T3 Code · Eerlijke vergelijking",
      description: "Vergelijk Noyau en T3 Code: MIT vs AGPL-3.0, overdracht tussen engines met gedeeld geheugen, multi-user bwrap-sandboxing, notities/taken en mobiele apps.",
      eyebrow: "Noyau vs T3 Code",
      h1: "Noyau vs T3 Code",
      lead: "Zowel Noyau als T3 Code brengen AI-codeeragents samen in één werkruimte. T3 Code richt zich op een snelle, gestroomlijnde codeerervaring. Noyau breidt de agentwerkruimte uit met blijvend geheugen, projectkennis, infrastructuurmonitoring en multi-user beheer. Kies de tool die past bij jouw manier van werken.",
      citable: "Kort gezegd: T3 Code (MIT) is een snelle, gestroomlijnde codeer-app met Git-worktrees, diffs, delegeren tussen engines en externe toegang via T3 Connect. Noyau (AGPL-3.0) is een zelf gehoste agentwerkruimte die daar blijvende tmux-agents, geplande missies, berichten tussen agents, geheugen dat over engines heen gedeeld wordt, multi-user Linux-sandboxing, notities en taken, en een /v1-modelgateway aan toevoegt.",
      head: ["Functie", "Noyau", "T3 Code"],
      rows: [
        [
          "Architectuur",
          "Zelf gehoste server (blijvende tmux-sessies, systemd of Docker) met een webapp/PWA en een Electron-desktopapp; iPhone- en Android-apps in de stores wachten op beoordeling",
          "Desktopapp (macOS, Windows, Linux), webapp en gepubliceerde iOS-/Android-apps voor een lokale of externe server",
        ],
        [
          "Agent-CLI's",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, ACP-agents, eigen commando's",
          "Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, elke ACP-agent",
        ],
        [
          "Orkestratie van agents",
          "Plannen met nachtelijke runs op het tempo van je quota, geplande missies en cron, berichten tussen agents, review door een tweede model, volgborden",
          "Codeerthreads met delegeren tussen engines; geplande taken; workflows in Labs (hervatten na herstart, planningen, webhooks, goedkeuringen)",
        ],
        [
          "Overdracht tussen engines & geheugen",
          "Blijvend geheugen per agent in Noyau, teruggelezen na een wissel van engine",
          "Overdraagbare, begrensde geschiedenis tussen providers",
        ],
        [
          "Meerdere accounts per engine",
          "Meerdere accounts per engine, live quota, automatisch wisselen bij de limiet",
          "Een werk- en een privéaccount; bewust geen automatische wissel",
        ],
        [
          "Ingebouwde browser",
          "Een browser per missie die je kunt overnemen, annoteren en opnemen",
          "Previewbrowser naast de thread, met annotaties en opnames",
        ],
        [
          "Multi-user & sandbox",
          "Multi-user accounts, rollen, passkeys, auditlog; op Linux een bwrap- + Landlock-sandbox",
          "Beheerd beleid per machine en gastlinks",
        ],
        [
          "Werkruimte & beheer",
          "Notities (import uit Obsidian/Notion), Kanban-taken, gedeelde bestanden, live kaart van machines en services",
          "Gericht op codeersessies, Git-worktrees en diffs",
        ],
        ["AI- & spraakbediening", "Ctrl+K AI-commandobalk en spraakdicteren", "Spraakinvoer"],
        [
          "Modelgateway & lokale modellen",
          "/v1-gateway voor OpenAI en Anthropic met ny_-sleutels en daglimieten per gebruiker; Ollama en lokale modellen",
          "Geen lokale modellen; MCP-toegang voor externe agents",
        ],
        ["Gebruiksgegevens", "Geen telemetrie", "Basale gebruiksgebeurtenissen standaard aan, uit te zetten met DO_NOT_TRACK=1"],
        ["Licentie", "AGPL-3.0 (commerciële licentie optioneel)", "MIT"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je wilt agents die op je machine blijven draaien, samenwerken, geplande missies uitvoeren en hun geheugen behouden als ze van engine wisselen.",
        "Je wilt één zelf gehoste werkruimte voor je team: Linux-sandboxes, auditlog, notities, Kanban-taken, gedeelde bestanden en een /v1-gateway.",
        "Je wilt je agents bijsturen vanaf desktop of telefoon, met één geheugen dat over engines heen gedeeld wordt.",
        "Je gebruikt al T3 Code of Timon: Noyau importeert je setup (zie de importhandleiding).",
      ],
      otherWinsTitle: "Wanneer T3 Code voorloopt",
      otherWins: [
        "Je geeft de voorkeur aan een permissieve MIT-licentie en een interface die helemaal op coderen is gericht.",
        "Je wilt externe toegang via T3 Connect (gratis tot 3 hosts) met kant-en-klare desktopbinaries en gepubliceerde iOS-/Android-apps in de stores.",
        "Je wilt een snelle, gestroomlijnde codeerervaring zonder extra werkruimtemodules.",
      ],
      faq: [
        [
          "Hoe gaat Noyau om met meerdere accounts en engines?",
          "Je kunt meerdere accounts per engine koppelen (zoals Claude of Codex) en per profiel kiezen of een agent overstapt naar het volgende account of naar een andere engine gaat en daarbij zijn gedeelde geheugen terugleest.",
        ],
        [
          "Ondersteunt Noyau git-worktrees en delegeren tussen agents, zoals T3 Code?",
          "Ja. Elke agent in Noyau kan in een geïsoleerde git-worktree op een eigen branch werken, en agents kunnen elkaar berichten sturen, forken en taken aan elkaar delegeren.",
        ],
        [
          "Kan ik overstappen van T3 Code naar Noyau?",
          "Ja. Noyau importeert een setup van T3 Code of Timon; de importhandleiding somt op wat er wordt overgezet.",
        ],
      ],
      sources: [
        ["T3 Code GitHub", "https://github.com/pingdotgg/t3code"],
        ["T3 Code FAQ", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["T3 Code Claude Provider Docs", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["T3 Code: externe toegang", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["T3 Code: productgebruiksgegevens", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["Je Timon- of T3 Code-setup importeren", "/docs/import-timon-t3-code/"],
        ["Waarom Noyau", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau vs Timon · Eerlijke vergelijking",
      description: "Vergelijk Noyau en Timon op controleerbare feiten: twee agentwerkplekken onder AGPL-3.0, gratis multi-user met SSO en een sandbox per lid vs een Pro-abonnement, reviewpipelines, nachtelijke runs en toegang via de telefoon.",
      eyebrow: "Noyau vs Timon",
      h1: "Noyau vs Timon",
      lead: "Timon en Noyau liggen dicht bij elkaar: beide zijn AGPL-3.0, beide draaien de agent-CLI's waar je al voor betaalt op je eigen machine, met een Kanban-bord, een git-worktree per taak, een tweede model voor review, nachtelijke runs en een uitwijkmogelijkheid als een quotum op is. Ze verschillen in voor wie de gratis versie bedoeld is en in hoe ver elk verder gaat dan één ontwikkelaar.",
      citable: "Kort gezegd: Timon (AGPL-3.0 met een plugin-uitzondering, CLA, voorbehouden handelsmerken) is een verzorgde agentwerkplek voor Windows, macOS en Linux, met een orchestrator, een pipeline voor code, review en merge, visuele workflows, een Chrome-extensie en ondertekende plugins; het gratis abonnement is één gebruiker op één machine, en multi-user met rollen hoort bij een Pro-abonnement waarvan de prijs nog niet gepubliceerd is. Noyau (AGPL-3.0, commerciële licentie optioneel) biedt gratis multi-user met rollen, OIDC-SSO, passkeys en een Linux-sandbox per lid, bewaart één geheugen per agent over engines heen en heeft sinds v0.306.0 ook Plannen met nachtelijke runs, review door een tweede model, een browser per missie en Multichat.",
      head: ["Functie", "Noyau", "Timon"],
      rows: [
        [
          "Architectuur",
          "Zelf gehoste server (blijvende tmux-sessies, systemd of Docker), webapp die je op de telefoon kunt installeren, desktopapp",
          "Achtergronddaemon (systemd, launchd of een geplande taak in Windows) met een desktopapp en een webinterface",
        ],
        [
          "Agent-CLI's",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, ACP-agents, eigen commando's",
          "Claude Code, Codex, GitHub Copilot, Grok, opencode, Pi, Kimi, Ollama Cloud, Hermes, elke ACP-agent, providerplugins",
        ],
        [
          "Planning & nachtelijke runs",
          "Plannen delen een klus op in geordende delen met elk een eigen engine; nu starten of 's nachts op het tempo van je quota, met een samenvatting in de ochtend; geplande missies en cron",
          "Orchestrator deelt een klus op in Kanban-taken met een model per rol; routines, cron, GitHub/GitLab-webhooks, visuele workflows, nachtelijke reeksen op het tempo van de quota",
        ],
        [
          "Review vóór de merge",
          "Het bord toont per taak de branch, de pull request en de checks; optionele review door een tweede model",
          "Pipeline voor code, review en merge: één worktree per taak, een reviewer op een ander model, een merger die de tests draait",
        ],
        [
          "Geheugen & quota",
          "Eén blijvend geheugen per agent, teruggelezen na een wissel van account of engine; meerdere accounts per engine met live quota",
          "Agentgeheugen en een lokale notitiekluis die in latere missies worden ingevoegd; het gesprek gaat bij een quotumlimiet door naar de volgende backend",
        ],
        [
          "Meerdere gebruikers",
          "Gratis: accounts, rollen, OIDC-SSO, passkeys, auditlog",
          "Gratis abonnement: één gebruiker op één machine; multi-user met rollen en groepen in Pro en Cloud (prijs niet gepubliceerd)",
        ],
        [
          "Isolatie tussen mensen",
          "Op Linux draaien de agents en terminals van elk lid in hun eigen bwrap- + Landlock-sandbox",
          "Elke missie draait onder het OS-account van Timon; afgeschermd door Landlock op Linux en door de macOS-sandbox, niet afgeschermd op Windows",
        ],
        [
          "Browser & Multichat",
          "Een browser per missie die je kunt overnemen, annoteren en opnemen; Multichat met notities, taken, bestanden en terminals naast de agents",
          "Ingebouwde browser, geïsoleerd per missie, met annotaties en opnames; Multichat-raster van maximaal negen agents; Chrome-extensie",
        ],
        [
          "Telefoon",
          "Installeerbare webapp met pushantwoorden, Android-APK; iPhone- en Android-apps in de stores wachten op beoordeling",
          "Webinterface op de telefoon met pushmeldingen; Telegram",
        ],
        [
          "Werkruimte",
          "Notities, Kanban-taken, gedeelde bestanden, agenda, live kaart van machines en services, /v1-gateway voor OpenAI/Anthropic",
          "Notitiekluis, Gmail/Calendar/Drive-connectors, widgets, pagina's en thema's uit ondertekende plugins",
        ],
        ["Gebruiksgegevens", "Geen telemetrie", "Anonieme gebruiksstatistieken, standaard aan, uit te zetten"],
        ["Licentie", "AGPL-3.0 (commerciële licentie optioneel)", "Alleen AGPL-3.0 met een plugin-uitzondering; SDK en templates onder MIT; CLA"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je team heeft vandaag meerdere gebruikers, rollen, OIDC-SSO en passkeys nodig, zonder te wachten op de prijs van een betaald abonnement.",
        "De agents van elk lid moeten in hun eigen Linux-sandbox blijven, weg van de bestanden en sleutels van de anderen.",
        "Je wilt dat het geheugen van een agent meegaat als die van engine wisselt, en een /v1-gateway voor je andere tools.",
        "Je gebruikt al Timon of T3 Code: Noyau importeert je setup (zie de importhandleiding).",
      ],
      otherWinsTitle: "Wanneer Timon voorloopt",
      otherWins: [
        "Je werkt alleen op Windows of macOS en wilt een native achtergronddienst en een installer die wordt gecontroleerd tegen een ondertekende lijst met releases.",
        "Je wilt een orchestrator met benoemde rollen (coder, reviewer, merger) en een visueel workflowcanvas met runs die je opnieuw kunt afspelen.",
        "Je wilt een Chrome-extensie, toegang via Telegram, Gmail/Calendar/Drive-connectors en een plugin-SDK die onder MIT op npm staat.",
      ],
      faq: [
        [
          "Is Timon gratis voor een team?",
          "Het gratis abonnement van Timon is voor één gebruiker op één machine. Multi-user accounts met rollen horen bij de Pro- en Cloud-abonnementen, waarvan de prijzen in december 2026 niet gepubliceerd waren. In Noyau zijn meerdere gebruikers met rollen, OIDC-SSO, passkeys en een sandbox per lid gratis.",
        ],
        [
          "Is Noyau een fork van Timon?",
          "Nee. Het zijn onafhankelijke projecten die allebei de AGPL-3.0 gebruiken en allebei de agent-CLI's aansturen waarbij je al bent ingelogd; ze maken andere keuzes rond teams, isolatie en geheugen.",
        ],
        [
          "Kan ik overstappen van Timon naar Noyau?",
          "Ja. Noyau importeert een setup van Timon of T3 Code; de importhandleiding somt op wat er wordt overgezet.",
        ],
      ],
      sources: [
        ["Timon GitHub (README)", "https://github.com/ai-timon/timon"],
        ["Timon LICENSING.md", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["Timon TRADEMARKS.md", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Timon-prijzen", "https://timon-ai.com/pricing"],
        ["Timon: meerdere accounts", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon: isolatie van missies", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon: privacy", "https://docs.timon-ai.com/usage/privacy"],
        ["Timon CHANGELOG", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["Je Timon- of T3 Code-setup importeren", "/docs/import-timon-t3-code/"],
        ["Noyau-changelog", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau vs LibreChat · Eerlijke vergelijking",
      description: "Vergelijk Noyau en LibreChat: lokale codeeragent-CLI's orkestreren in tmux vs zelf gehoste API-chat voor meerdere providers, MCP, sandboxing en kosten.",
      eyebrow: "Noyau vs LibreChat",
      h1: "Noyau vs LibreChat",
      lead: "LibreChat is een veelzijdige webchat onder MIT-licentie voor API's van AI-modellen. Noyau is een commandocentrum voor terminal-codeeragents die op je eigen machine draaien.",
      citable: "Kort gezegd: LibreChat maakt verbinding met LLM-API's (OpenAI, Anthropic, Google, AWS Bedrock, Ollama) voor rijke webchat, Artifacts en Code Interpreter; Noyau draait lokale codeeragent-CLI's (Claude Code, Codex, Gemini CLI, OpenCode) in tmux met je bestaande abonnementen, met live toegang tot de terminal, git-worktrees, beheer van meerdere accounts en geheugen over engines heen.",
      head: ["Functie", "Noyau", "LibreChat"],
      rows: [
        [
          "Hoe de AI draait",
          "Draait lokale agent-CLI's in tmux (abonnementen of API-sleutels)",
          "Roept LLM-API's rechtstreeks aan (API-sleutels, Bedrock, Azure, Ollama); experimentele BYOM in v0.8.9",
        ],
        [
          "Terminal- & Git-workflow",
          "Live xterm-terminal op één klik afstand, git-worktrees, diffs per beurt & PR's",
          "Webchatinterface met Code Interpreter & React/HTML-Artifacts",
        ],
        [
          "Samenwerking tussen agents",
          "Berichtenbus tussen agents, live kaart van uitwisselingen, gedeelde projectbestanden & taken",
          "Agent-builder met MCP-tools en zoeken in bestanden",
        ],
        [
          "Quota & continuïteit van engines",
          "Automatisch wisselen tussen gebundelde accounts bij het quotum; thread met geheugen verplaatsen naar een andere CLI",
          "Handmatig wisselen van model/preset in de chat",
        ],
        [
          "Multi-user & authenticatie",
          "Lokale accounts, passkeys (Face ID/Touch ID), rollen, Linux-bwrap-sandbox",
          "Volwassen multi-user authenticatie, OAuth2/OIDC/LDAP, presets",
        ],
        [
          "Modelgateway (/v1)",
          "Ingebouwde gateway voor OpenAI en Anthropic voor externe tools",
          "Gebruikt endpoints; niet gebouwd als cockpit voor downstream-CLI's",
        ],
        ["Licentie", "AGPL-3.0 (commerciële licentie optioneel)", "MIT"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je wilt je Claude Pro/Max- of ChatGPT/Codex CLI-abonnementen gebruiken in plaats van per token API-tarieven te betalen voor codeeragents.",
        "Je hebt agents nodig die echte lokale repositories bewerken in git-worktrees, met directe inspectie via de terminal.",
        "Je wilt codeeragents volgen en beantwoorden vanaf je telefoon, met pushmeldingen.",
      ],
      otherWinsTitle: "Wanneer LibreChat voorloopt",
      otherWins: [
        "Je wilt een enterprise-klare webapp in ChatGPT-stijl met OIDC/SAML/LDAP-SSO en een MIT-licentie.",
        "Je team chat vooral met meerdere cloud-API's, bouwt Artifacts of gebruikt Code Interpreter in de browser.",
        "Je draait geen lokale CLI-codeeragents in tmux.",
      ],
      faq: [
        [
          "Kan ik Noyau naast LibreChat gebruiken?",
          "Ja. Je kunt LibreChat naar de /v1-modelgateway van Noyau laten wijzen om lokale Ollama- of vLLM-modellen te delen met sleutels en limieten per gebruiker, terwijl je Noyau gebruikt om terminal-codeeragents te bewaken.",
        ],
        [
          "Welke van de twee is gebouwd om Claude Code op afstand te bedienen?",
          "LibreChat is gebouwd om te chatten met model-API's. Noyau is speciaal gemaakt voor Claude Code-, Codex- en Gemini CLI-sessies die in tmux draaien, met gestructureerde toolkaarten, goedkeuringsverzoeken en mobiele meldingen.",
        ],
      ],
      sources: [
        ["LibreChat GitHub", "https://github.com/danny-avila/LibreChat"],
        ["LibreChat-documentatie", "https://www.librechat.ai/docs"],
        ["Functies van Noyau", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau vs Paseo · Eerlijke vergelijking",
      description: "Vergelijk Noyau en Paseo: zelf gehoste orkestratie van AI-codeeragents, multi-user bwrap-sandboxing, beheer van meerdere accounts, geheugen over engines heen en Apache-2.0 vs AGPL-3.0.",
      eyebrow: "Noyau vs Paseo",
      h1: "Noyau vs Paseo",
      lead: "Zowel Noyau als Paseo draaien codeeragent-CLI's op je eigen machine en laten je ze aansturen vanaf desktop, web en mobiel.",
      citable: "Kort gezegd: Paseo (Apache-2.0) biedt parallelle git-worktrees, orkestratie van agents, een openbaar pluginregister (paseo.sh/plugins) en een ingebouwde end-to-end versleutelde relay; Noyau (AGPL-3.0) voegt een multi-user server toe met rollen, auditlog en Linux-bwrap-sandboxing, instelbaar wisselen tussen accounts en engines, blijvend geheugen over engines heen, ingebouwde notities/taken/bestanden en een OpenAI-compatibele /v1-modelgateway.",
      head: ["Functie", "Noyau", "Paseo"],
      rows: [
        [
          "Agent-CLI's op je machine",
          "Ja (Claude Code, Codex, Gemini CLI, OpenCode, ACP, eigen commando's)",
          "Ja (Claude Code, Codex, Copilot, OpenCode, Pi, Antigravity, Muse Code)",
        ],
        [
          "Desktop, web & mobiel",
          "Vandaag web/PWA en Electron-desktop; iOS- en Android-apps in de stores volgen binnenkort",
          "Ja (desktop, web, native iOS & Android, CLI)",
        ],
        ["Git-worktrees & agent-naar-agent", "Ja", "Ja"],
        ["Multi-user server & sandbox", "Ja: rollen, auditlog, Linux-bwrap-sandbox", "Niet gedocumenteerd"],
        ["Wisselen van account & engine", "Ja: instelbaar wisselen tussen accounts en engines + vensters van 5 uur/7 dagen", "Niet gedocumenteerd"],
        ["Gedeeld geheugen over engines heen", "Ja: blijvend geheugen per agent over CLI's heen", "Niet gedocumenteerd"],
        [
          "Externe toegang",
          "WireGuard, Tailscale, Cloudflare Tunnel, reverse proxy (Noyau Connect volgt binnenkort)",
          "Ingebouwde end-to-end versleutelde relay (getpaseo/paseo-relay) of direct/Tailscale",
        ],
        ["Plugins & modelgateway", "Vroege geïsoleerde plugins + /v1-gateway voor OpenAI/Anthropic", "Openbaar pluginregister (paseo.sh/plugins)"],
        ["Licentie", "AGPL-3.0 (commerciële licentie optioneel)", "Apache-2.0"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je deelt één server met een team of huishouden en hebt rechten per gebruiker, auditlogging en Linux-bwrap-sandboxes nodig.",
        "Je wilt beheer van meerdere accounts en één blijvend geheugen dat gedeeld wordt tussen Claude Code, Codex en Gemini.",
        "Je wilt projectnotities, Kanban-taken, gedeelde bestanden en een OpenAI-compatibele /v1-gateway op dezelfde zelf gehoste server.",
      ],
      otherWinsTitle: "Wanneer Paseo voorloopt",
      otherWins: [
        "Je geeft de voorkeur aan een Apache-2.0-licentie met een actieve Discord-/Reddit-community en een openbaar pluginregister (`paseo plugin add`).",
        "Je wilt een ingebouwde end-to-end versleutelde relay die meteen werkt, zonder WireGuard of Tailscale in te stellen.",
      ],
      faq: [
        [
          "Heeft Noyau een cloudrelay nodig voor toegang vanaf je telefoon?",
          "Nee. Vandaag bereik je je zelf gehoste Noyau gratis vanaf je telefoon via WireGuard, Tailscale, een Cloudflare Tunnel of je eigen HTTPS-reverse-proxy. Daarnaast komt er binnenkort een optionele Noyau Connect.",
        ],
        [
          "Waarin verschillen Noyau en Paseo op het gebied van multi-user isolatie en plugins?",
          "Noyau richt zich op multi-user servers met Linux-bwrap-sandboxes, auditlogs en continuïteit over meerdere accounts en engines (met vroege geïsoleerde plugins), terwijl Paseo zich richt op orkestratie met één daemon onder Apache-2.0, met een openbaar pluginregister en een versleutelde relay.",
        ],
      ],
      sources: [
        ["Paseo GitHub", "https://github.com/getpaseo/paseo"],
        ["Paseo-licentie (Apache-2.0)", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Paseo Plugins", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau vs Orca · Eerlijke vergelijking",
      description: "Vergelijk Noyau en Orca (stablyai/orca): rustige multi-user agentwerkruimte met geheugen over engines heen, notities en sandbox vs compacte worktree-IDE met Linear/Slack.",
      eyebrow: "Noyau vs Orca",
      h1: "Noyau vs Orca",
      lead: "Zowel Noyau als Orca draaien je eigen codeeragent-CLI's in parallelle Git-worktrees en laten je ze volgen vanaf desktop en mobiel.",
      citable: "Kort gezegd: Orca (stablyai/orca) is een compacte worktree-IDE voor power users, met inline annotaties bij diffs, browserinspectie in Design Mode en integraties met Slack en Linear; Noyau (AGPL-3.0) biedt een rustiger, opgeruimd commandocentrum met blijvend geheugen over engines heen, ingebouwde Obsidian-notities, Kanban-taken en gedeelde bestanden, live monitoring van machines en services, multi-user Linux-bwrap-sandboxing en een OpenAI-compatibele /v1-gateway.",
      head: ["Functie", "Noyau", "Orca"],
      rows: [
        [
          "Interface & ergonomie",
          "Opgeruimde, thread-gerichte interface (desktop & mobiel), complexiteit pas wanneer je die nodig hebt",
          "Compacte worktree-IDE met veel panelen, gebouwd voor zware power users",
        ],
        [
          "Agent-CLI's op je machine",
          "Ja (Claude Code, Codex, Gemini CLI, OpenCode, Pi, Oh My Pi, ACP)",
          "Ja (Claude Code, Codex, OpenCode, Pi, Grok)",
        ],
        ["Dezelfde thread over engines heen", "Ja: blijvend geheugen per agent volgt over CLI's heen", "Nee (aparte agentsessies per worktree)"],
        [
          "Werkruimte (notities, taken, bestanden)",
          "Ingebouwde Obsidian-notities, Kanban met bewijs & gedeelde bestanden",
          "Alleen code & diffs (externe Linear-/GitHub-borden)",
        ],
        ["Multi-user server & sandbox", "Ja: rollen, passkeys/Face ID, auditlog, Linux-bwrap-sandbox", "Gericht op één gebruiker via desktop/SSH"],
        ["Kaart van machines & services", "Live kaart van systemd/Docker, logs, herstel & eco-slaapstand", "Nee"],
        [
          "Diffreview & browservoorbeeld",
          "Ingebouwde diff, Git, terugspoelen & browservoorbeeld met meerdere viewports",
          "Diffreview met annotaties & Chromium Design Mode",
        ],
        ["Integraties", "GitHub-PR's, MCP, /v1-gateway voor OpenAI/Anthropic", "GitHub, Linear, Slack-companion, orca-mcp"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je wilt een opgeruimde, rustige interface die je ook prettig op je telefoon gebruikt, zonder overvolle IDE met veel panelen.",
        "Je wilt één agentgeheugen dat een thread volgt van Claude Code naar Codex, plus wisselen tussen accounts bij quotumlimieten.",
        "Je wilt notities, Kanban-taken, gedeelde bestanden, live monitoring van machines en een gesandboxte multi-user server in één zelf gehoste tool.",
      ],
      otherWinsTitle: "Wanneer Orca voorloopt",
      otherWins: [
        "Je houdt van een compacte cockpit in IDE-stijl met veel panelen, prompts die je over worktrees uitwaaiert en diepe Linear-/Slack-workflows.",
        "Je leunt sterk op bundels met regel-voor-regel annotaties bij diffs en op inspectie van elementen in Chromium Design Mode.",
      ],
      faq: [
        [
          "Waarin verschillen Noyau en Orca in dagelijks gebruik?",
          "Orca stopt worktrees, diffs, browserinspectie en Linear/Slack in een compacte desktop-IDE. Noyau houdt de interface rustig en leesbaar op zowel desktop als telefoon, en voegt gedeeld geheugen over engines heen, notities/Kanban/bestanden, monitoring van machines en multi-user Linux-sandboxing toe.",
        ],
        [
          "Kan Noyau agents ook isoleren in Git-worktrees?",
          "Ja. Noyau ondersteunt Git-branches en -worktrees per agent, live diffs en terugspoelen, naast multi-user sandboxing op Linux.",
        ],
      ],
      sources: [
        ["Orca GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau vs alleen Claude Code (Remote Control) · Eerlijke vergelijking",
      description: "Heb je Noyau nodig als je Claude Code al gebruikt? Vergelijk Claude Code met Remote Control en de Claude-app met Noyau: engines, geheugen over engines heen, dataroute, accounts en teams.",
      eyebrow: "Noyau vs alleen Claude Code",
      h1: "Noyau vs Claude Code op zichzelf",
      lead: "Noyau vervangt Claude Code niet: het draait het. De echte vraag is of Claude Code met de eigen Remote Control van Anthropic voor jou genoeg is, of dat je er een zelf gehoste werkruimte omheen wilt.",
      citable: "Kort gezegd: Remote Control van Claude Code verbindt een Claude Code-sessie die op je machine draait met claude.ai/code en de Claude-app voor iOS/Android, via de Anthropic API (Pro-, Max-, Ultra-, Team- of Enterprise-abonnementen; niet met API-sleutels). Noyau is een gratis, open-source (AGPL-3.0), zelf gehoste werkruimte die Claude Code naast Codex, Gemini CLI, OpenCode en andere CLI's in tmux draait, één geheugen per agent over engines heen bewaart, bij quotumlimieten van account kan wisselen en zijn interface vanaf je eigen machine serveert.",
      head: ["Functie", "Noyau", "Alleen Claude Code"],
      rows: [
        [
          "Wat het is",
          "Zelf gehoste werkruimte die agent-CLI's draait en bewaakt, Claude Code inbegrepen",
          "De officiële codeeragent van Anthropic (terminal, IDE, desktopapp, web)",
        ],
        [
          "Toegang via telefoon en browser",
          "Webapp/PWA geserveerd door je machine via LAN, Tailscale, WireGuard of je reverse proxy; iOS- en Android-apps in de stores volgen binnenkort",
          "Remote Control vanuit claude.ai/code en de Claude-app voor iOS/Android",
        ],
        [
          "Waar het gesprek langs gaat",
          "Tussen je apparaten en je machine; prompts gaan alleen naar de AI-provider die je gebruikt",
          "Via de Anthropic API; het transcript wordt op servers van Anthropic opgeslagen zolang Remote Control verbonden is",
        ],
        [
          "Engines",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Grok Build, Copilot, Kiro, Pi, ACP-agents, eigen commando's",
          "Claude-modellen",
        ],
        [
          "Geheugen over engines heen",
          "Eén blijvend geheugen per agent, teruggelezen wanneer de agent van engine wisselt",
          "CLAUDE.md en auto memory, binnen Claude Code",
        ],
        [
          "Meerdere accounts",
          "Meerdere Claude-accounts per profiel; optioneel wisselen naar een ander account of andere engine bij een limiet van 5 uur of 7 dagen",
          "Eén login tegelijk, te wijzigen met /login",
        ],
        [
          "Team",
          "Multi-user server: rollen, passkeys, OIDC-SSO, auditlog, Linux-bwrap-sandbox per lid",
          "Team- en Enterprise-abonnementen, beheerd in de beheerinstellingen van Anthropic",
        ],
        [
          "Welke logins werken",
          "Alles wat Claude Code gebruikt: claude.ai-abonnement, API-sleutel, Bedrock, gateway",
          "Remote Control vereist een claude.ai-abonnement; niet beschikbaar met API-sleutels, Bedrock, een eigen ANTHROPIC_BASE_URL of Zero Data Retention",
        ],
        ["Licentie", "AGPL-3.0, gratis (commerciële licentie optioneel)", "Propriëtair, inbegrepen in Claude-abonnementen"],
      ],
      noyauWinsTitle: "Wanneer voeg je Noyau toe",
      noyauWins: [
        "Je gebruikt meer dan één engine (Claude Code plus Codex, Gemini CLI of OpenCode) en wilt ze op één plek, met een gedeeld geheugen.",
        "Je wilt externe toegang die niet afhangt van een relay van een leverancier, ook met API-sleutels, Bedrock of een gateway waar Remote Control niet beschikbaar is.",
        "Je deelt de machine met een team of gezin en hebt aparte accounts, SSO, een auditlog en sandboxes nodig.",
      ],
      otherWinsTitle: "Wanneer alleen Claude Code genoeg is",
      otherWins: [
        "Je gebruikt alleen Claude Code en wilt de officiële route via de Claude-app op je telefoon, zonder zelf een server te draaien.",
        "Je wilt de geïntegreerde functies van Anthropic van begin tot eind: cloudsessies, Claude Desktop, subagents en workflows die tussen apparaten synchroniseren.",
        "Je hebt een Claude-abonnement en hebt geen andere engines, gedeeld geheugen of teambeheer nodig.",
      ],
      faq: [
        [
          "Heb ik Claude Code nog nodig als ik Noyau installeer?",
          "Ja. Noyau start de officiële Claude Code-CLI die op je machine staat, met je eigen login, en toont elke sessie als een leesbare thread met de echte terminal op één klik afstand.",
        ],
        [
          "Kan ik Remote Control van Claude Code blijven gebruiken met Noyau?",
          "Ja. Remote Control is een functie van Claude Code en Noyau zet die niet uit. Veel mensen gebruiken Noyau om al hun agents, engines en accounts vanuit één zelf gehoste interface te bewaken, en de Claude-app voor de sessies die ze zelf starten.",
        ],
      ],
      sources: [
        ["Claude Code Remote Control", "https://code.claude.com/docs/en/remote-control"],
        ["Overzicht van Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Claude Code op het web", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["Waarom Noyau", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau vs Cursor Cloud Agents (Grok Build, voorheen Background Agents) · Eerlijke vergelijking",
      description: "Vergelijk Noyau met Cursor Cloud Agents, nu Grok Build Cloud Agents en voorheen Background Agents: je eigen machine vs cloud-VM's van de leverancier, engines, abonnementen, teamtoegang en kosten.",
      eyebrow: "Noyau vs Cursor Cloud Agents",
      h1: "Noyau vs Cursor Cloud Agents",
      lead: "De Background Agents van Cursor werden Cloud Agents en staan nu gedocumenteerd onder de naam Grok Build. Ze draaien in cloud-VM's die de leverancier beheert. Noyau draait je agents op een machine die van jou is.",
      citable: "Kort gezegd: Cursor Cloud Agents (nu Grok Build Cloud Agents, voorheen Background Agents) klonen je repository naar geïsoleerde cloud-VM's, kunnen veel agents parallel draaien terwijl je computer uit staat, zijn te starten vanuit de desktopapp, cursor.com/agents, iOS, Slack, GitHub, Linear of een API, en verbruiken het tegoed van een betaald abonnement. Noyau draait Claude Code, Codex, Gemini CLI, de Cursor CLI en andere agents op je eigen computer of server met de abonnementen die je al hebt, één geheugen per agent over engines heen en een zelf gehoste interface voor desktop en telefoon.",
      head: ["Functie", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "Waar agents draaien",
          "Op je eigen computer of server, in blijvende tmux-sessies",
          "Geïsoleerde cloud-VM's beheerd door de leverancier (zelf gehoste machines beschikbaar voor het uitvoeren van tools)",
        ],
        [
          "Toegang tot code",
          "Je lokale werkkopie en git-worktrees; niets te uploaden",
          "Repository gekloond vanaf GitHub, GitLab, Azure DevOps of Bitbucket; wijzigingen gepusht naar een branch",
        ],
        [
          "Engines en modellen",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor CLI, Grok Build, Copilot, Kiro, Pi, ACP-agents",
          "Een samengestelde selectie modellen binnen de agent van de leverancier",
        ],
        [
          "Kosten",
          "Gratis en open source; gebruikt de abonnementen of API-sleutels die je al hebt",
          "Verbruik van je abonnement tegen het tarief van het model; vereist Premium, Teams, Enterprise of een ouder betaald abonnement",
        ],
        [
          "Waar je agents start en bijstuurt",
          "Webapp/PWA en desktopapp; telefoon via LAN, VPN of tunnel",
          "Desktopapp, cursor.com/agents, iOS-app, Android-PWA, Slack, Teams, GitHub, Linear, Jira, API",
        ],
        ["Draait terwijl je computer uit staat", "Alleen als Noyau op een machine draait die altijd aan staat (thuisserver, VPS)", "Ja"],
        ["Geheugen over engines heen", "Eén blijvend geheugen per agent, teruggelezen na een wissel van engine", "Binnen de agent van de leverancier"],
        [
          "Team",
          "Zelf gehoste accounts, rollen, OIDC-SSO, auditlog, Linux-bwrap-sandbox per lid",
          "Team bij de leverancier met gedeelde agents, een serviceaccount voor het team en controles op repositorytoegang",
        ],
        ["Licentie", "AGPL-3.0 (commerciële licentie optioneel)", "Propriëtaire gehoste dienst"],
      ],
      noyauWinsTitle: "Wanneer kies je Noyau",
      noyauWins: [
        "Je wilt dat je code, secrets en agents op je eigen machine of server blijven in plaats van in een VM van de leverancier.",
        "Je betaalt al voor Claude Code, Codex of Gemini CLI en wilt geen tweede verbruiksrekening voor elke agentrun.",
        "Je combineert engines en wilt één geheugen per agent, wisselen tussen accounts en een zelf gehoste teamwerkruimte.",
      ],
      otherWinsTitle: "Wanneer Cursor Cloud Agents voorlopen",
      otherWins: [
        "Je wilt veel agents parallel zonder een machine aan te laten staan, met beheerde cloudomgevingen, snapshots en bediening via een extern bureaublad.",
        "Je team werkt in Slack, Linear, Jira of GitHub-opmerkingen en wil agents direct daar starten.",
        "Je wilt standaard screenshots, video's en logs bij pull requests die klaar zijn om te mergen.",
      ],
      faq: [
        [
          "Zijn Cursor Background Agents en Cloud Agents hetzelfde?",
          "Ja. Background Agents zijn hernoemd naar Cloud Agents, en de documentatie presenteert ze nu onder de naam Grok Build. Ze draaien in geïsoleerde cloud-VM's in plaats van op je laptop.",
        ],
        [
          "Is er een zelf gehost alternatief voor de background agents van Cursor?",
          "Noyau is er een: het houdt agents draaiende in tmux op je eigen computer of server, laat je ze starten en volgen vanaf desktop of telefoon, en werkt met Claude Code, Codex, Gemini CLI, OpenCode en de Cursor CLI. De keerzijde is dat de machine waarop Noyau draait aan moet blijven.",
        ],
      ],
      sources: [
        ["Documentatie van Cloud Agents", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["Waarom Noyau", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI (2026) · Noyau",
      description: "Vergelijk vijf codeeragent-CLI's naast elkaar: Claude Code, Codex, OpenCode, GitHub Copilot CLI en Kiro CLI. Licentie, modellen, meerdere accounts, live quota, wisselen bij limieten en overdracht van geheugen in Noyau.",
      eyebrow: "Codeeragent-CLI's vergeleken",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "Je hoeft er niet één te kiezen. Noyau draait ze alle vijf op je eigen machine, elk in een eigen tmux-sessie, maar ze krijgen niet allemaal dezelfde diepte van integratie. Dit is wat elk ervan krijgt.",
      citable: "Kort gezegd: Noyau draait Claude Code, Codex, OpenCode, GitHub Copilot CLI, Kiro CLI en zo'n twintig andere agent-CLI's in tmux op je eigen machine. Claude Code en Codex krijgen de diepste integratie: meerdere accounts, live quota voor 5 uur en per week, automatisch wisselen naar een ander account bij de limiet, en overdracht van de geschiedenis wanneer de agent naar een andere engine gaat. OpenCode, Copilot CLI en Kiro CLI draaien met een modelkiezer en hervatten de laatste sessie in de map; Noyau toont voor hen een badge met het abonnement, maar leest hun quota niet uit.",
      head: ["In Noyau", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["Maker en licentie", "Anthropic, propriëtair", "OpenAI, Apache-2.0", "Open source, MIT", "GitHub, propriëtair", "AWS, propriëtair"],
        [
          "Hoe Noyau het draait",
          "Ingebouwde integratie",
          "Ingebouwde integratie",
          "CLI uit het register in tmux",
          "CLI uit het register in tmux",
          "CLI uit het register in tmux",
        ],
        ["Installeren vanuit de browser", "Eén klik (beheerder)", "Eén klik (beheerder)", "Ja (npm)", "Ja (npm)", "Ja (installatiescript; handmatig op Windows)"],
        ["Modelkiezer", "Ja, uitgelezen uit de geïnstalleerde CLI", "Ja, uit de modelcache van de CLI", "Ja", "Ja, vaste lijst", "Ja"],
        ["Hervatten", "Dezelfde thread", "Dezelfde thread", "Laatste sessie in de map", "Laatste sessie in de map", "Laatste sessie in de map"],
        ["Meerdere accounts per profiel", "Ja, plus API-routers", "Ja", "Ja", "Eén login", "Eén login"],
        ["Live quota", "Vensters van 5 uur en 7 dagen", "Vensters voor rate limits", "Alleen abonnementsbadge", "Alleen abonnementsbadge", "Alleen abonnementsbadge"],
        [
          "Wisselen bij de limiet",
          "Naar een ander Claude-account, of naar Codex of Antigravity (opt-in)",
          "Naar een ander Codex-account, of naar Claude of Antigravity (opt-in)",
          "Nee",
          "Nee",
          "Nee",
        ],
        ["Overdracht van geschiedenis naar een andere engine", "Ja", "Ja", "Nee", "Nee", "Nee"],
      ],
      noyauWinsTitle: "Kies Claude Code of Codex als",
      noyauWins: [
        "Je lange taken draait en wilt dat Noyau ze voortzet op een ander account of een andere engine wanneer een limiet van 5 uur of per week wordt bereikt.",
        "Je een agent tussen engines wilt verplaatsen en wilt dat de nieuwe engine zijn geschiedenis terugleest.",
        "Je de quota van al je accounts op één scherm wilt zien.",
      ],
      otherWinsTitle: "Kies OpenCode, Copilot CLI of Kiro CLI als",
      otherWins: [
        "Je een open-source agent wilt met een modelprovider naar keuze (OpenCode).",
        "Je team al betaalt voor GitHub Copilot of AWS en Kiro gebruikt.",
        "Je de agent alleen nodig hebt in een blijvende sessie die je vanaf je telefoon bereikt, met hervatten en een modelkiezer.",
      ],
      faq: [
        [
          "Kan ik Claude Code, Codex en OpenCode tegelijk draaien in Noyau?",
          "Ja. Elke agent is een eigen tmux-sessie op je machine, dus je kunt meerdere engines naast elkaar in hetzelfde project draaien, desgewenst elk in een eigen Git-worktree.",
        ],
        [
          "En andere agents, of ACP-agents?",
          "Noyau ondersteunt ook Gemini CLI, Antigravity, Cursor CLI, Grok Build, Pi, Amp, Goose, Aider, Qwen Code en meer, en heeft een algemene optie voor elke agent die het Agent Client Protocol (ACP) spreekt: je typt het commando en Noyau toont de agent als een thread.",
        ],
      ],
      sources: [
        ["Overzicht van Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["OpenCode-documentatie", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "Toepassingen · Noyau",
    description: "Echte workflows met Noyau: Claude Code en Codex bedienen vanaf je telefoon, een agent met zijn geheugen tussen engines verplaatsen en een gesandboxte teamserver hosten.",
    eyebrow: "Toepassingen",
    h1: "Wat mensen bouwen en draaien met Noyau.",
    lead: "Praktische opstellingen, van solo-ontwikkelaars onderweg tot kleine teams die één Linux-machine delen.",
    citable: "Noyau dekt veelvoorkomende opstellingen: Claude Code, Codex en Gemini CLI bijsturen vanaf je telefoon; een lange codeertaak tussen engines verplaatsen met één gedeeld geheugen; een multi-user AI-codeerwerkruimte hosten met Linux-bwrap-sandboxing en een /v1-modelgateway; agents bereiken via Tailscale zonder open poort; een agent laten doorwerken bij een limiet van 5 uur of per week; en inloggen voor teams via OpenID Connect-SSO (Authentik, Keycloak, Entra ID). De handleidingen beantwoorden ook alledaagse vragen: een melding krijgen wanneer Claude Code of Codex klaar is, meerdere agents parallel draaien in één repository, ze laten doordraaien nadat de terminal of SSH sluit, nakijken wat een agent heeft gewijzigd, een agent inplannen, een agent een API-sleutel geven zonder die in de chat te plakken, lokale Ollama-modellen met een team delen via een OpenAI-compatibele API, en een Claude- of ChatGPT-abonnement gebruiken in een webinterface.",
    cards: [
      {
        key: "phone",
        title: "Claude Code & Codex bedienen vanaf je telefoon",
        summary: "Koppel via een QR-code, ontgrendel met Face ID of vingerafdruk, beantwoord goedkeuringsverzoeken en ontvang overal pushmeldingen.",
      },
      {
        key: "quota",
        title: "Het geheugen volgt de agent over engines heen",
        summary: "Verplaats een taak tussen Claude Code, Codex of Antigravity en de volgende engine leest het geheugen terug.",
      },
      {
        key: "team",
        title: "Host een gesandboxte AI-agentserver voor je team",
        summary: "Eén Linux-server met geïsoleerde bwrap-sandboxes per lid, auditlogs, gedeelde projectbestanden en een /v1-gateway voor Ollama.",
      },
      {
        key: "tailscale",
        title: "Claude Code op je telefoon via Tailscale",
        summary: "Geen open poort, een echt HTTPS-certificaat en een QR-code die al naar je .ts.net-adres wijst.",
      },
      {
        key: "sso",
        title: "Inloggen voor teams met Authentik of Keycloak",
        summary: "OpenID Connect-SSO met PKCE, gecontroleerd aanmaken van accounts en rechten per lid.",
      },
      {
        key: "limits",
        title: "Een agent laten doorwerken bij een limiet van 5 uur of per week",
        summary: "Noyau zet de agent over naar een ander account van jou, of naar een andere engine als je dat toestaat, en hervat de taak.",
      },
      {
        key: "notify",
        title: "Een melding krijgen wanneer je codeeragent klaar is of je nodig heeft",
        summary: "Een pushmelding op je telefoon of desktop wanneer een agent klaar is, een vraag stelt of goedkeuring nodig heeft, en stilte zolang zijn achtergrondtaken lopen.",
      },
      {
        key: "parallel",
        title: "Meerdere codeeragents parallel draaien op dezelfde repository",
        summary: "Eén git-worktree en branch per agent, alle threads naast elkaar en de diff van elke beurt.",
      },
      {
        key: "persistent",
        title: "Claude Code laten doordraaien nadat je de terminal sluit",
        summary: "Elke agent leeft in een eigen tmux-sessie: het tabblad, de app of SSH sluiten houdt hem niet tegen.",
      },
      {
        key: "review",
        title: "Nakijken wat een AI-agent wijzigde voordat het main bereikt",
        summary: "Diff per beurt, niet-gecommit of per branch, toolaanroepen met exitcodes, daarna een voorgestelde commit en pull request.",
      },
      {
        key: "schedule",
        title: "Een AI-codeeragent inplannen om zelfstandig te werken",
        summary: "Terugkerende prompts, webhooktriggers en missies die in cycli lopen, met goedkeuringsmodi en meldingen.",
      },
      {
        key: "secrets",
        title: "Een agent een API-sleutel geven zonder die in de chat te plakken",
        summary: "De sleutel komt in een privébestand met 0600-rechten op je machine; de agent krijgt alleen het pad.",
      },
      {
        key: "gateway",
        title: "Je lokale modellen met je team delen via één API",
        summary: "Eén OpenAI-compatibel /v1-endpoint vóór Ollama of vLLM, met een sleutel, modellen en limieten per persoon.",
      },
      {
        key: "subscription",
        title: "Je Claude- of ChatGPT-abonnement gebruiken vanuit een webinterface",
        summary: "Claude Code en Codex ingelogd met je abonnement, in een web-, desktop- en telefooninterface met live quota.",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Een melding krijgen wanneer Claude Code of Codex klaar is of goedkeuring nodig heeft · Noyau",
      description: "Ontvang een pushmelding op je telefoon of desktop wanneer Claude Code, Codex of Gemini CLI klaar is, op een antwoord wacht of om goedkeuring vraagt, zonder naar de terminal te kijken.",
      eyebrow: "Handleiding · Meldingen",
      h1: "Een melding krijgen wanneer je codeeragent klaar is of je nodig heeft.",
      lead: "Stop met elke paar minuten de terminal checken: laat de agent je laten weten wanneer hij klaar is, vastzit op een vraag of op goedkeuring wacht.",
      citable: "Om een melding te krijgen wanneer Claude Code, Codex of Gemini CLI klaar is of goedkeuring nodig heeft, draai je de agent in Noyau (gratis, open source, zelf gehost). Noyau leest de hooks en het scherm van elke agent en stuurt een pushmelding naar je telefoon, de desktopapp of de browser wanneer de agent op een antwoord wacht, om goedkeuring vraagt, zijn beurt afrondt, of wanneer een quotum wordt gereset. Het blijft stil zolang de achtergrondcommando's of subagents van de agent nog lopen, en je kiest per engine welke meldingen je ontvangt.",
      stepsTitle: "In drie stappen ingesteld",
      steps: [
        [
          "Start je agents in Noyau",
          "Eén commando installeert Noyau als achtergrondservice; start van daaruit Claude Code, Codex of Gemini CLI, elk in een eigen tmux-sessie op je machine.",
        ],
        [
          "Zet meldingen aan",
          "Sta meldingen toe in de webapp, in de desktopapp (macOS, Windows, Linux) of op je telefoon zodra die gekoppeld is met `noyau qr`.",
        ],
        [
          "Antwoord vanuit de melding",
          "Tik erop om de thread van de agent te openen: beantwoord zijn vraag, keur de actie goed of weiger die, of lees het eindantwoord.",
        ],
      ],
      faq: [
        [
          "Hoe weet ik wanneer Claude Code klaar is zonder naar de terminal te kijken?",
          "Draai het in Noyau. De hooks van Claude Code melden elk einde van een beurt en elk goedkeuringsverzoek; Noyau stelt ze voor je in en maakt er pushmeldingen van op elk gekoppeld apparaat, met een link terug naar de thread.",
        ],
        [
          "Krijg ik tijdens lange achtergrondtaken om de paar minuten een melding?",
          "Nee. Noyau wacht ongeveer 20 seconden na het einde van een beurt en blijft stil zolang de achtergrondcommando's of subagents van de agent nog lopen, zodat een lange taak eindigt met één enkele melding \"klaar\".",
        ],
      ],
      links: [
        ["feature-phone", "Telefoonapp"],
        ["mobile", "Mobiele app & PWA"],
        ["download", "Noyau installeren"],
      ],
    },
    parallel: {
      title: "Meerdere Claude Code- of Codex-agents parallel draaien op één repo · Noyau",
      description: "Draai meerdere AI-codeeragents tegelijk op hetzelfde project zonder dat ze elkaars werk overschrijven: één git-worktree en branch per agent, diffs per beurt en agents die onderling afstemmen.",
      eyebrow: "Handleiding · Parallelle agents",
      h1: "Meerdere codeeragents parallel draaien op dezelfde repository.",
      lead: "Twee agents die in dezelfde checkout werken, overschrijven elkaars bestanden. Geef elk een eigen worktree en branch, en volg ze allemaal vanaf één scherm.",
      citable: "Om meerdere Claude Code-, Codex- of Gemini CLI-agents zonder conflicten parallel op één repository te draaien, start je ze in Noyau met \"Elke nieuwe agent werkt in een eigen git-worktree\" ingeschakeld: elke agent werkt dan op een eigen branch in een aparte map, terwijl Noyau alle threads naast elkaar toont, met de diff van elke beurt en welke agents nog bezig zijn. Je merget elke branch zodra die klaar is, en een team van agents kan één missie verdelen en elkaar berichten sturen.",
      stepsTitle: "Zo doe je het",
      steps: [
        [
          "Zet worktrees aan voor het project",
          "Zet in de projectinstellingen \"Elke nieuwe agent werkt in een eigen git-worktree\" aan (of stel het in via de noyau.json van het project).",
        ],
        [
          "Start één agent per taak",
          "Elke agent krijgt een eigen branch en map; kies per agent Claude Code, Codex, Gemini CLI of een andere engine.",
        ],
        [
          "Bekijk en merge elke branch",
          "Het Git-paneel toont de diff van elke agent per beurt of per branch en stelt de commit, push en pull request voor je op.",
        ],
      ],
      faq: [
        [
          "Kunnen twee AI-codeeragents tegelijk aan dezelfde git-repository werken?",
          "Ja, als elk in een eigen git-worktree werkt. Noyau maakt er één per agent aan op een eigen branch, zodat hun wijzigingen gescheiden blijven tot je ze merget.",
        ],
        [
          "Kunnen de agents afstemmen in plaats van blind te werken?",
          "Ja. \"Een team starten\" zet meerdere agents op één missie: ze verdelen het werk en sturen elkaar berichten, en elk houdt een eigen thread die je kunt volgen.",
        ],
      ],
      links: [
        ["feature-agents", "Agents en Git"],
        ["feature-collaboration", "Teams van agents"],
        ["doc-noyau-json", "Worktrees in noyau.json"],
      ],
    },
    persistent: {
      title: "Claude Code laten doordraaien na het sluiten van de terminal of SSH · Noyau",
      description: "Laat Claude Code, Codex en Gemini CLI doordraaien wanneer je de terminal of het browsertabblad sluit, of wanneer een SSH-verbinding wegvalt: blijvende tmux-sessies die je vanaf elk apparaat weer opent.",
      eyebrow: "Handleiding · Blijvende agents",
      h1: "Claude Code laten doordraaien nadat je de terminal sluit.",
      lead: "Een gesloten terminal, een gesloten tabblad of een weggevallen SSH-verbinding mag geen taak van twee uur onderbreken.",
      citable: "Om Claude Code, Codex of Gemini CLI te laten doordraaien nadat je de terminal sluit of een SSH-verbinding verliest, draai je ze via Noyau: elke agent leeft in een eigen tmux-sessie, beheerd door een achtergrondservice, en blijft dus werken wanneer je het tabblad, de app of de verbinding sluit. Hij overleeft ook herstarts en updates van Noyau. Later open je dezelfde thread weer vanuit een browser, de desktopapp of je telefoon. Voor werk dat 's nachts moet doorgaan, installeer je Noyau op een machine die aan blijft, zoals een desktop, een thuisserver of een VPS.",
      stepsTitle: "Zo werkt het",
      steps: [
        [
          "Installeer Noyau op de machine die het werk doet",
          "Het draait als achtergrondservice (systemd op Linux, een LaunchAgent op macOS, WSL2 op Windows) en start opnieuw op met de machine.",
        ],
        ["Start de agent vanuit Noyau", "Elke agent draait in een eigen tmux-sessie; de browser of de desktopapp sluiten houdt hem niet tegen."],
        ["Kom terug vanaf elke plek", "Open de thread vanaf een andere computer of je telefoon; berichten die je stuurt terwijl hij werkt, wachten op hun beurt."],
      ],
      faq: [
        [
          "Waarom stopt Claude Code wanneer mijn SSH-sessie wegvalt?",
          "Omdat het als kindproces van die shell draait. tmux of screen houden het in leven, maar dan koppel je handmatig opnieuw aan een kale terminal. Noyau draait elke agent voor je in tmux en toont hem als een leesbare thread op elk apparaat.",
        ],
        [
          "Blijft de agent draaien als Noyau herstart of updatet?",
          "Ja. Agentsessies leven in tmux, buiten het serverproces van Noyau, en Noyau maakt na een herstart of update opnieuw verbinding met ze.",
        ],
      ],
      links: [
        ["feature-collaboration", "Achtergrondagents"],
        ["doc-remote-access", "Externe toegang"],
        ["download", "Noyau installeren"],
      ],
    },
    review: {
      title: "Nakijken wat een AI-codeeragent heeft gewijzigd voordat je merget · Noyau",
      description: "Zie precies wat Claude Code of Codex heeft gewijzigd: diff per beurt, niet-gecommitte wijzigingen of de hele branch, toolaanroepen met exitcodes, en een voorgestelde commit en pull request om te controleren.",
      eyebrow: "Handleiding · Code review",
      h1: "Nakijken wat een AI-agent wijzigde voordat het main bereikt.",
      lead: "Een agent kan in één beurt tientallen bestanden aanpassen. Lees zijn wijzigingen beurt voor beurt, op een eigen branch, voordat er iets wordt gemerged.",
      citable: "Om de wijzigingen van een AI-codeeragent zoals Claude Code of Codex na te kijken, draai je hem in Noyau: elke thread heeft een Git-paneel dat de diff van elke beurt, de niet-gecommitte wijzigingen en de hele branch toont, en dat het commitbericht, de push en de pull request voor je opstelt om te controleren. Toolaanroepen verschijnen als kaarten met hun exitcode en uitvoer. Met één git-worktree per agent blijft zijn werk op een eigen branch tot je het merget.",
      stepsTitle: "Een reviewflow in drie stappen",
      steps: [
        ["Laat de agent op een eigen branch werken", "Zet in het project één worktree per agent aan, zodat zijn wijzigingen op een eigen branch blijven."],
        ["Lees de diff per beurt", "Open het Git-paneel om te zien wat elke beurt veranderde, het niet-gecommitte werk of de hele branch ten opzichte van de basis."],
        ["Commit, push en open de pull request", "Noyau stelt het commitbericht en de pull request op; jij past ze aan en bevestigt."],
      ],
      faq: [
        [
          "Hoe zie ik welke bestanden Claude Code heeft aangepast?",
          "In Noyau worden de toolaanroepen van elke beurt gegroepeerd in kaarten, en het Git-paneel toont de gewijzigde bestanden met hun diff voor die beurt, voor het niet-gecommitte werk of voor de hele branch.",
        ],
        [
          "Kan ik een beurt terugdraaien die me niet bevalt?",
          "Bewerk het bericht waarmee die begon, en de agent herstart het gesprek vlak daarvoor. Bestandswijzigingen worden niet vanzelf teruggedraaid: gooi ze weg via Git, wat eenvoudig is wanneer de agent op een eigen branch werkt.",
        ],
      ],
      links: [
        ["feature-agents", "Agents en Git"],
        ["doc-using", "Noyau gebruiken"],
        ["download", "Noyau installeren"],
      ],
    },
    schedule: {
      title: "Een AI-codeeragent elke nacht laten draaien met een planning · Noyau",
      description: "Draai Claude Code, Codex of een andere codeeragent volgens een planning of via een webhook, of geef hem een missie waar hij in cycli aan werkt, met goedkeuringsmodi en meldingen.",
      eyebrow: "Handleiding · Automatiseringen",
      h1: "Een AI-codeeragent inplannen om zelfstandig te werken.",
      lead: "Nachtelijke updates van dependencies, een wekelijkse audit, een fix na elke mislukte build: laat een agent ze uitvoeren in een thread die je de volgende ochtend kunt lezen.",
      citable: "Om Claude Code, Codex of een andere codeeragent volgens een planning te draaien, gebruik je de automatiseringen van Noyau: plan een terugkerende prompt voor een agent, start een prompt via een webhook, of geef een agent een missie waar hij in cycli aan werkt tot hij oplevert. Goedkeuringsmodi bepalen wat hij mag doen zonder te vragen, en je krijgt een melding wanneer hij je nodig heeft of klaar is. Agents draaien op je eigen machine, dus die moet op dat moment aan staan.",
      stepsTitle: "Zo stel je het in",
      steps: [
        ["Kies het project en de engine", "Kies waar de agent werkt en of Claude Code, Codex of een andere engine hem draait."],
        [
          "Plan een prompt of stel een missie in",
          "Maak een terugkerende prompt (elke nacht, elke maandag…), een webhooktrigger, of een missie met een doel dat de agent in cycli nastreeft.",
        ],
        [
          "Kies wat hij zelfstandig mag doen",
          "Kies een van de vier goedkeuringsmodi; de agent vraagt het voor alles daarbuiten, en jij antwoordt vanuit de melding.",
        ],
      ],
      faq: [
        [
          "Kan Claude Code via een cron-planning draaien?",
          "Claude Code heeft geen eigen planner. Een cronjob die `claude -p` draait werkt, maar laat alleen logs achter. Noyau plant de prompt in een echte agentthread die je kunt lezen en voortzetten, met goedkeuringen en meldingen.",
        ],
        [
          "Moet mijn computer aan blijven?",
          "Ja. Agents draaien op je machine, dus plan ze in op een machine die op dat moment aan staat, zoals een desktop, een thuisserver of een VPS.",
        ],
      ],
      links: [
        ["feature-agents", "Missies en automatiseringen"],
        ["feature-phone", "Meldingen"],
        ["doc-api", "Webhooks en API"],
      ],
    },
    secrets: {
      title: "Een AI-codeeragent een API-sleutel geven zonder die in de chat te plakken · Noyau",
      description: "Wanneer Claude Code of Codex om een API-sleutel of token vraagt, sla die dan op in een privébestand op je machine in plaats van in het gesprek, zodat hij buiten de chatgeschiedenis blijft.",
      eyebrow: "Handleiding · Secrets",
      h1: "Een agent een API-sleutel geven zonder die in de chat te plakken.",
      lead: "Een sleutel die je in een prompt plakt, blijft staan in de gespreksgeschiedenis, in de transcriptbestanden en soms in commits.",
      citable: "Wanneer een codeeragent in Noyau om een API-sleutel of token vraagt, toont Noyau een kaart \"Secret gevraagd\" in plaats van je de sleutel in het gesprek te laten plakken. De waarde wordt weggeschreven naar een privébestand op je machine dat alleen jouw gebruiker kan lezen (rechten 0600), en de agent krijgt alleen het pad van het bestand, met de instructie het nooit te tonen, zodat de sleutel buiten de chatgeschiedenis blijft. Oude sleutelbestanden worden na 24 uur verwijderd, en een verzoek dat je weigert, blijft weggeklikt.",
      stepsTitle: "Wat er gebeurt",
      steps: [
        ["De agent vraagt om een sleutel", "Noyau herkent het verzoek in het antwoord van de agent en toont een kaart met \"Veilig opslaan\" en \"Weigeren\"."],
        ["Je typt de sleutel in de kaart", "Hij gaat rechtstreeks naar een privébestand met 0600-rechten op de server, nooit naar het berichtvak of de thread."],
        ["De agent leest hem uit het bestand", "Hij krijgt het pad van het bestand en gebruikt de sleutel in zijn commando's zonder hem af te drukken."],
      ],
      faq: [
        [
          "Is het veilig om een API-sleutel in Claude Code of Codex te plakken?",
          "Het werkt, maar de sleutel staat dan in de gespreksgeschiedenis en in transcriptbestanden. De secretkaart van Noyau bewaart hem in een privébestand en geeft de agent alleen het pad.",
        ],
        [
          "Wat als ik de sleutel niet wil geven?",
          "Klik op Weigeren: de kaart verdwijnt en komt niet terug, ook niet na overschakelen naar de terminalweergave of het herladen van de pagina.",
        ],
      ],
      links: [
        ["feature-security", "Beveiliging"],
        ["feature-agents", "Agents"],
        ["download", "Noyau installeren"],
      ],
    },
    gateway: {
      title: "Lokale Ollama-modellen met je team delen via een OpenAI-compatibele API · Noyau",
      description: "Geef teamgenoten en tools toegang tot je Ollama-, vLLM-, LiteLLM- of LM Studio-modellen via één OpenAI-compatibel /v1-endpoint, met een persoonlijke sleutel, modelregels en limieten per persoon.",
      eyebrow: "Handleiding · Modelgateway",
      h1: "Je lokale modellen met je team delen via één API.",
      lead: "Als je de poort van Ollama openzet naar het netwerk, krijgt iedereen toegang tot alles, zonder sleutels en zonder limieten.",
      citable: "Om teamgenoten en tools je Ollama-, vLLM-, LiteLLM- of LM Studio-modellen te laten gebruiken zonder ze rechtstreeks bloot te stellen, zet je de modelgateway van Noyau ervoor: die serveert OpenAI-compatibele `/v1`- en Anthropic `/v1/messages`-endpoints, geeft iedereen een eigen `ny_`-sleutel en past modelregels per rol toe, plus limieten op aanvragen en tokens. Tools zoals OpenCode, Continue, Cline, Aider of je eigen scripts gebruiken dan het adres van Noyau met die sleutel.",
      stepsTitle: "Zo stel je het in",
      steps: [
        [
          "Koppel je modelservers",
          "Gebruik in Beheer de Ollama die Noyau beheert, of voeg een bestaand vLLM-, LiteLLM- of LM Studio-endpoint toe.",
        ],
        ["Maak een sleutel per persoon of tool", "Elke `ny_`-sleutel hoort bij een lid, met de modellen die het mag gebruiken en zijn limieten op aanvragen en tokens."],
        [
          "Laat je tools naar Noyau wijzen",
          "Gebruik het adres van Noyau gevolgd door `/v1` als OpenAI-base-URL (of `/v1/messages` voor Anthropic-clients), met de `ny_`-sleutel.",
        ],
      ],
      faq: [
        [
          "Hoe geef ik mijn team toegang tot Ollama zonder poort 11434 open te zetten?",
          "Houd Ollama op localhost en laat de gateway van Noyau antwoorden: leden authenticeren met persoonlijke `ny_`-sleutels via HTTPS, en je kunt op elk moment een sleutel intrekken of de modellen ervan beperken.",
        ],
        [
          "Welke tools kunnen de gateway van Noyau gebruiken?",
          "Alles wat een OpenAI-compatibele base-URL en een API-sleutel accepteert, zoals OpenCode, Continue, Cline, Aider of de officiële OpenAI-SDK's, plus Anthropic Messages-clients op `/v1/messages`.",
        ],
      ],
      links: [
        ["feature-gateway", "Modelgateway"],
        ["doc-gateway", "Gatewaydocumentatie"],
        ["usecase-team", "Teamserver"],
      ],
    },
    subscription: {
      title: "Je Claude Pro/Max- of ChatGPT-abonnement gebruiken in een webinterface · Noyau",
      description: "Gebruik het Claude- of ChatGPT-abonnement waar je al voor betaalt via Claude Code en Codex, vanuit een web-, desktop- of telefooninterface, in plaats van API-sleutels die per token betalen.",
      eyebrow: "Handleiding · Abonnementen",
      h1: "Je Claude- of ChatGPT-abonnement gebruiken vanuit een webinterface.",
      lead: "De meeste zelf gehoste AI-webinterfaces hebben API-sleutels nodig die per token worden gefactureerd. Codeerabonnementen werken via hun officiële commandoregeltools.",
      citable: "Claude Pro- en Max-abonnementen werken in Claude Code, en ChatGPT-abonnementen werken in Codex, via de officiële aanmelding van elke leverancier in plaats van een API-sleutel. Noyau draait die officiële CLI's op je machine en geeft ze een web-, desktop- en telefooninterface, zodat je het abonnement blijft gebruiken waar je al voor betaalt, met live bijhouden van quota voor 5 uur en per week, en meerdere accounts per engine als je die hebt. Controleer de voorwaarden van je provider voor jouw abonnement.",
      stepsTitle: "Zo stel je het in",
      steps: [
        ["Installeer Noyau", "Eén commando op Linux, macOS of Windows (WSL2); Noyau kan Claude Code, Codex en andere engines voor je installeren."],
        [
          "Meld je aan met je abonnement",
          "Open vanuit Noyau de officiële aanmelding van de engine (je Claude-account voor Claude Code, je ChatGPT-account voor Codex); er is geen API-sleutel nodig.",
        ],
        ["Werk vanaf elk scherm", "Start agents vanuit de browser, de desktopapp of je telefoon; Noyau toont het resterende quotum van elk account."],
      ],
      faq: [
        [
          "Kan ik mijn Claude Max-abonnement in een webinterface gebruiken in plaats van te betalen voor API-tegoed?",
          "Chatinterfaces zoals Open WebUI of LibreChat roepen model-API's aan, die per token worden gefactureerd. Noyau stuurt de officiële Claude Code-CLI aan, aangemeld met je Claude-abonnement, en toont die in een webinterface; de aanvragen lopen nog steeds via Claude Code zelf.",
        ],
        [
          "Ziet of bewaart Noyau mijn aanmeldgegevens?",
          "Elke engine meldt zich aan via zijn officiële procedure en bewaart zijn inloggegevens op je machine. Noyau draait op diezelfde machine, zonder cloudaccount en zonder telemetrie.",
        ],
      ],
      links: [
        ["feature-accounts", "Accounts en quota"],
        ["usecase-limits", "Doorwerken bij een limiet"],
        ["download", "Noyau installeren"],
      ],
    },
    phone: {
      title: "Claude Code, Codex en Gemini CLI bedienen vanaf je telefoon · Noyau",
      description: "Zo volg, keur je goed en stuur je Claude Code, Codex en Gemini CLI bij vanaf je iPhone of Android met Noyau, koppelen via QR-code, passkeys en WireGuard of Tailscale.",
      eyebrow: "Toepassing · Mobiele bediening",
      h1: "Claude Code en Codex bedienen vanaf je telefoon.",
      lead: "Laat agents in tmux draaien op je werkstation of thuisserver en beantwoord ze vanaf elke plek, zonder te worstelen met SSH op een telefoontoetsenbord.",
      citable: "Om Claude Code, Codex of Gemini CLI vanaf je telefoon te bedienen, installeer je Noyau op je Linux-, macOS- of Windows-machine (WSL2), scan je de QR-code die `noyau qr` toont, voeg je de webapp toe aan je beginscherm (of gebruik je de komende iOS-/Android-apps), en maak je op afstand verbinding via WireGuard, Tailscale of een Cloudflare Tunnel.",
      stepsTitle: "Zo werkt het in drie stappen",
      steps: [
        [
          "Draai Noyau op je machine",
          "Eén commando installeert Noyau als achtergrondservice en start je agent-CLI's in blijvende tmux-sessies.",
        ],
        [
          "Koppel je telefoon met een QR-code",
          "Voer `noyau qr` uit, open de link in Safari of Chrome, voeg hem toe aan je beginscherm en ontgrendel met Face ID of vingerafdruk via passkeys.",
        ],
        [
          "Goedkeuren, antwoorden en wisselen onderweg",
          "Ontvang pushmeldingen wanneer een agent input nodig heeft of een quotum bereikt, beantwoord goedkeuringskaarten met één tik en bekijk git-diffs vanaf elke plek.",
        ],
      ],
      faq: [
        [
          "Met welke interface kan ik Claude Code en Codex bedienen vanaf mijn telefoon?",
          "Noyau biedt een mobile-first webapp (PWA) die je vandaag al kunt installeren en die rechtstreeks met je eigen machine verbindt; iOS- en Android-apps in de stores volgen binnenkort. Anders dan kale SSH-terminals toont Noyau toolaanroepen, git-diffs en goedkeuringskaarten met één tik in een vorm die past bij touchscreens.",
        ],
        [
          "Moet ik poorten openzetten op mijn thuisrouter?",
          "Nee. De installatiehandleiding van Noyau ondersteunt WireGuard, Tailscale en Cloudflare Tunnels, zodat je je agents veilig bereikt zonder openbare poorten open te zetten.",
        ],
      ],
      links: [
        ["mobile", "Handleiding mobiele app & PWA"],
        ["download", "Noyau installeren"],
        ["doc-remote-access", "Documentatie externe toegang"],
      ],
    },
    quota: {
      title: "Geheugen dat de agent volgt over AI-codeerengines heen · Noyau",
      description: "Verplaats een agent tussen Claude Code, Codex en Antigravity zonder alles opnieuw uit te leggen: zijn geheugen staat in Noyau en wordt door de volgende engine teruggelezen.",
      eyebrow: "Toepassing · Gedeeld geheugen",
      h1: "Het geheugen volgt de agent over engines heen.",
      lead: "Wissel midden in een taak van engine zonder de beslissingen, randvoorwaarden en volgende stappen kwijt te raken.",
      citable: "Elke Noyau-agent heeft één blijvend geheugen in Noyau, buiten welke afzonderlijke CLI dan ook: beslissingen, randvoorwaarden, huidige stand en volgende stappen. Wanneer de agent overstapt tussen Claude Code, Codex en Antigravity, leest de volgende engine dat geheugen terug voordat hij verdergaat — terwijl 25+ andere CLI-engines naast elkaar in dezelfde werkruimte draaien.",
      stepsTitle: "Zo werkt gedeeld geheugen",
      steps: [
        [
          "Eén geheugen per agent",
          "Elke agent bewaart duurzame notities (beslissingen, randvoorwaarden, huidige stand, volgende stappen) in Noyau, buiten Git, met geschiedenis.",
        ],
        ["Wissel van engine via het agentmenu", "Kies een andere engine voor dezelfde agentidentiteit; de thread toont de wissel."],
        [
          "De volgende engine leest het terug",
          "Codex, Claude Code of Antigravity leest eerst het gedeelde geheugen, zodat hij verdergaat waar de vorige engine was gebleven.",
        ],
      ],
      faq: [
        [
          "Hoe behoud ik de context wanneer ik een agent van Claude Code naar Codex verplaats?",
          "In Noyau staan het duurzame geheugen en de gespreksthread van de agent in Noyau, niet in één enkel CLI-proces. Wanneer je van engine wisselt, vraagt Noyau de nieuwe engine om dat geheugen terug te lezen voordat hij verdergaat.",
        ],
        [
          "Kan Noyau ook meerdere accounts van dezelfde engine gebruiken?",
          "Ja, als optie. Je kunt meerdere accounts per engine koppelen en per profiel kiezen of een agent naar een ander account overstapt wanneer een limiet is bereikt; controleer eerst de voorwaarden van je provider.",
        ],
      ],
      links: [
        ["feature-accounts", "Functie gedeeld geheugen"],
        ["doc-agent-memory", "Documentatie agentgeheugen"],
        ["doc-agent-identities", "Documentatie agentidentiteiten"],
      ],
    },
    team: {
      title: "Zelf gehoste AI-codeeragentserver voor teams met Linux-sandbox · Noyau",
      description: "Draai één zelf gehoste Noyau-server voor je team of huishouden: rechten per lid, Linux-bwrap-sandboxes, auditlog, gedeelde notities/taken en een /v1-gateway voor Ollama.",
      eyebrow: "Toepassing · Zelf gehost voor teams",
      h1: "Eén zelf gehoste agentserver voor je hele team.",
      lead: "Deel rekenkracht, lokale modellen, projectbriefings en opleveringen op één Linux-machine, terwijl de inloggegevens en werkruimtes van elk lid geïsoleerd blijven.",
      citable: "Noyau maakt van een Linux-server een multi-user AI-codeerwerkruimte waarin elk lid een eigen login krijgt, fijnmazige rechten en agents in een bwrap-sandbox, geïsoleerd van de SSH-sleutels van de host en van andere projecten, ondersteund door een onveranderlijke auditlog en een OpenAI-compatibele /v1-modelgateway.",
      stepsTitle: "Wat een team krijgt op één server",
      steps: [
        [
          "Linux-bwrap-sandboxing per lid",
          "Agents en terminals van leden draaien zonder root binnen bubblewrap (bwrap) en zien alleen hun eigen werkmap en thuismap.",
        ],
        [
          "Fijnmazige rechten & auditlog",
          "Nieuwe leden beginnen zonder gevoelige rechten; beheerders kennen rechten voor agents, terminal, volledige toegang of communicatie tussen agents afzonderlijk toe en bekijken elke accountactie in de auditlog.",
        ],
        [
          "Gedeelde /v1-modelgateway",
          "Serveer Ollama, vLLM, LiteLLM of LM Studio achter /v1/chat/completions en /v1/messages, met ny_-sleutels per gebruiker, allowlists voor modellen en dagelijkse tokenlimieten.",
        ],
      ],
      faq: [
        [
          "Hoe isoleert Noyau de agents van teamleden op een gedeelde Linux-server?",
          "Op Linux met user namespaces draait Noyau de agents en terminals van leden binnen bubblewrap (bwrap), met een eigen geïsoleerde thuismap en werkmap, zodat ze geen toegang hebben tot de SSH-sleutels van de host, de serverdata van Noyau of projecten waar ze niets mee te maken hebben.",
        ],
        [
          "Kunnen externe tools zoals Continue, Cline of Aider de modelgateway van Noyau gebruiken?",
          "Ja. Noyau biedt OpenAI-compatibele /v1-endpoints en Anthropic /v1/messages, met ny_-sleutels per gebruiker en regels voor aanvragen en tokens.",
        ],
      ],
      links: [
        ["feature-team", "Functie team & sandbox"],
        ["feature-gateway", "Modelgateway & API"],
        ["doc-securite-multi-utilisateurs", "Documentatie multi-user beveiliging"],
      ],
    },
    tailscale: {
      title: "Claude Code op iPhone of Android via Tailscale · Noyau",
      description: "Stap voor stap: bereik Claude Code, Codex en je andere agents vanaf je telefoon via Tailscale, zonder open poort en met een echt HTTPS-certificaat, met Noyau.",
      eyebrow: "Handleiding · Tailscale",
      h1: "Claude Code op je telefoon via Tailscale.",
      lead: "Houd je agents op je computer en bereik ze overal via je tailnet, zonder een poort op je router open te zetten.",
      citable: "Om Claude Code via Tailscale te gebruiken vanaf een iPhone of Android-telefoon: installeer Noyau op de machine waarop Claude Code draait, voer `sudo tailscale up` uit, zet HTTPS-certificaten aan in de Tailscale-console, voer `sudo tailscale serve --bg https+insecure://127.0.0.1:4243` uit en scan daarna `noyau qr` met een telefoon die is aangemeld bij hetzelfde tailnet. Noyau detecteert het adres https://<machine>.<tailnet>.ts.net en zet het in de QR-code.",
      stepsTitle: "In drie stappen ingesteld",
      steps: [
        [
          "Installeer Noyau en Tailscale op de machine",
          "Installeer Noyau met één commando, daarna Tailscale, en voer `sudo tailscale up` uit. Installeer de Tailscale-app op je telefoon en meld je aan bij hetzelfde tailnet.",
        ],
        [
          "Serveer Noyau met een echt certificaat",
          "Zet in de Tailscale-console DNS > HTTPS Certificates aan en voer daarna `sudo tailscale serve --bg https+insecure://127.0.0.1:4243` uit. Tailscale stuurt het verkeer via TLS door naar Noyau, zodat beveiligde cookies en WebSockets blijven werken.",
        ],
        [
          "Koppel de telefoon met `noyau qr`",
          "Voer `noyau qr` uit en scan de code: die wijst naar je .ts.net-adres. Voeg de webapp toe aan je beginscherm en ontgrendel hem met Face ID of een vingerafdruk.",
        ],
      ],
      faq: [
        [
          "Moet ik een poort op mijn router openzetten om Tailscale te gebruiken?",
          "Nee. Tailscale verbindt je apparaten zonder port forwarding, en Noyau is alleen bereikbaar voor apparaten in je tailnet.",
        ],
        [
          "Kan ik Tailscale gebruiken zonder `tailscale serve`?",
          "Ja. Open https://100.x.y.z:4243 (het tailnet-adres van de machine) en accepteer eenmalig het lokale certificaat van Noyau, of installeer /noyau-ca.cer op de telefoon. `tailscale serve` bespaart je die stap alleen dankzij een echt certificaat.",
        ],
      ],
      links: [
        ["doc-remote-access", "Documentatie externe toegang"],
        ["mobile", "Mobiele app & PWA"],
        ["usecase-phone", "Agents bedienen vanaf je telefoon"],
      ],
    },
    sso: {
      title: "Single sign-on voor je AI-agentserver met Authentik of Keycloak (OIDC) · Noyau",
      description: "Laat je team inloggen op een zelf gehoste Noyau met Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID of elke andere OpenID Connect-provider, met PKCE en gecontroleerd aanmaken van accounts.",
      eyebrow: "Handleiding · OIDC-SSO",
      h1: "Inloggen voor teams met Authentik, Keycloak of elke OIDC-provider.",
      lead: "Je team logt in op de agentserver met de identiteitsprovider die je al draait, en jij bepaalt wie een account krijgt.",
      citable: "Noyau ondersteunt standaard single sign-on via OpenID Connect 1.0 (Authorization Code met PKCE S256, tokens gecontroleerd tegen de JWKS-sleutels van de provider). Een beheerder vult in Beheer de Issuer-URL, de client-ID en een optioneel client secret in, registreert https://<your-noyau>/api/auth/oidc/callback bij de provider en kiest hoe nieuwe gebruikers worden behandeld: alleen bestaande accounts, accounts die wachten op goedkeuring door een beheerder, of actieve leden met veilige standaardinstellingen, optioneel beperkt tot e-maildomeinen.",
      stepsTitle: "In drie stappen ingesteld",
      steps: [
        [
          "Maak een client aan in je identiteitsprovider",
          "Maak in Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID of GitLab een OpenID Connect-client aan met de redirect-URI https://<your-noyau>/api/auth/oidc/callback.",
        ],
        [
          "Stel SSO in via Beheer in Noyau",
          "Vul de Issuer-URL, client-ID en client secret in (optioneel voor een openbare PKCE-client), klik op Discovery testen om de ondertekeningssleutels te laden en schakel daarna SSO in: het aanmeldscherm toont een knop “Doorgaan met …”.",
        ],
        [
          "Kies wie een account krijgt",
          "Koppel alleen bestaande accounts op e-mailadres, maak accounts aan die wachten op goedkeuring door een beheerder, of maak actieve leden aan met veilige standaardinstellingen, optioneel beperkt tot je e-maildomeinen. Leden behouden de rechten per lid, de auditlog en de Linux-sandbox van Noyau.",
        ],
      ],
      faq: [
        [
          "Welke identiteitsproviders werken met SSO in Noyau?",
          "Elke OpenID Connect 1.0-provider die een discovery-document publiceert, zoals Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID of GitLab.",
        ],
        [
          "Krijgen nieuwe gebruikers via SSO meteen toegang tot agents?",
          "Nee. Standaard kunnen alleen bestaande accounts inloggen. Accounts die via SSO worden aangemaakt, beginnen met veilige standaardinstellingen, en beheerders kennen rechten voor agents, terminal of volledige toegang één voor één toe.",
        ],
      ],
      links: [
        ["feature-team", "Functie team & sandbox"],
        ["doc-securite-multi-utilisateurs", "Documentatie multi-user beveiliging"],
        ["usecase-team", "Zelf gehoste teamserver"],
      ],
    },
    limits: {
      title: "Claude Code en Codex laten doorwerken bij een limiet van 5 uur of per week · Noyau",
      description: "Wanneer Claude Code of Codex zijn gebruikslimiet van 5 uur of per week bereikt, kan Noyau de agent naar een ander account van jou of naar een andere engine verplaatsen en de onderbroken taak hervatten. Hoe het werkt en hoe je het instelt.",
      eyebrow: "Handleiding · Gebruikslimieten",
      h1: "Een agent laten doorwerken wanneer hij een gebruikslimiet bereikt.",
      lead: "Een lange taak hoort niet om 3 uur 's nachts te stoppen omdat een venster van 5 uur op is. Noyau houdt de quota in de gaten en geeft de agent door aan een account of engine die nog ruimte heeft.",
      citable: "Noyau leest de quota van 5 uur en 7 dagen van elk Claude-account en de rate limits van elk Codex-account. Wanneer het quotum van een inactieve agent op nul staat, of de CLI zijn limietscherm toont, herstart Noyau dezelfde thread op een ander account van jou met een vers, positief quotum, en stuurt de agent daarna een bericht om de onderbroken taak te hervatten. Het wisselt nooit tijdens een actieve beurt en kiest nooit een account waarvan het quotum onbekend is. Een optionele modus valt ook terug op een andere engine (Claude Code, Codex of Antigravity), met overdracht van de geschiedenis.",
      stepsTitle: "In drie stappen ingesteld",
      steps: [
        [
          "Voeg je accounts toe",
          "Voeg in Instellingen > Accounts en engines een Claude- of Codex-account toe: Noyau opent de officiële aanmelding (`claude auth login` of `codex login --device-auth`) en toont je de link en de code. Je typt nooit een wachtwoord in Noyau.",
        ],
        [
          "Kies wat er bij de limiet gebeurt",
          "Kies Uit, Ander account (de standaard) of Ander account of andere engine. De terugval op een andere engine wacht 3 minuten na de limiet en grijpt alleen in als er geen account van dezelfde engine klaarstaat.",
        ],
        [
          "Laat het draaien",
          "Wanneer een agent zijn limiet bereikt, toont de thread een markering, krijg je een melding en hervat de agent op het nieuwe account. Je kunt het wisselen ook uitzetten voor één Claude-agent.",
        ],
      ],
      faq: [
        [
          "Wisselt Noyau al voordat de limiet is bereikt?",
          "Nee. Het wisselt wanneer het quotum op nul staat of de CLI zijn limietscherm toont, nooit midden in een beurt, en nooit terwijl er een vraag, een subagent of een overdracht openstaat.",
        ],
        [
          "Staan Anthropic of OpenAI wisselen tussen meerdere accounts toe?",
          "Controleer de voorwaarden van je provider voor jouw abonnement. Noyau toont die waarschuwing wanneer je wisselen aanzet. Terugvallen op een andere engine gebruikt een ander abonnement dat je hebt, en je kunt wisselen ook helemaal uit laten.",
        ],
      ],
      links: [
        ["feature-accounts", "Functie accounts & geheugen"],
        ["usecase-quota", "Het geheugen volgt de agent over engines heen"],
        ["compare-coding-agents", "Codeeragent-CLI's vergeleken"],
      ],
    },
  },
};
