// SPDX-License-Identifier: AGPL-3.0-only
// Italian SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "Confronti",
  navUsecases: "Casi d'uso",
  sourcesTitle: "Fonti verificate (novembre 2026)",
  faqTitle: "Domande frequenti",
  homeCitable: "Noyau è un centro di comando gratuito, open source (AGPL-3.0) e self-hosted per agenti di programmazione IA. Esegue Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi e agenti ACP in tmux sulla tua macchina, dà a ogni agente una memoria persistente che lo segue da un motore all'altro e ti permette di seguire e guidare ogni agente dal desktop o dal telefono.",
  compareHub: {
    title: "Noyau vs Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code e Cursor Cloud Agents",
    description: "Confronti onesti e verificati tra Noyau e Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code e Cursor Cloud Agents: architettura, CLI di agenti, memoria tra motori, SSO OIDC multi-utente, sandbox e licenze.",
    eyebrow: "Confronti",
    h1: "Come si confronta Noyau con le alternative.",
    lead: "Ogni strumento self-hosted risolve un problema diverso. Qui trovi confronti verificabili basati sulla documentazione pubblica di ciascun progetto a novembre 2026.",
    citable: "Scegli Open WebUI o LibreChat per una chat web su API o Ollama. Scegli T3 Code o Paseo per un'app di programmazione essenziale, o Timon per una postazione per agenti pensata per un singolo sviluppatore. Scegli Noyau se vuoi agenti tmux persistenti che comunicano tra loro, eseguono missioni pianificate e conservano un'unica memoria tra motori, una sandbox Linux per ogni membro del team e uno spazio di lavoro condiviso self-hosted (note, attività Kanban, file condivisi, gateway /v1).",
    cardsTitle: "Confronti dettagliati",
    cards: [
      {
        key: "open-webui",
        title: "Noyau vs Open WebUI",
        summary: "Cabina di regia per CLI di agenti contro piattaforma matura di chat self-hosted con i modelli, con Open Terminal.",
      },
      {
        key: "t3-code",
        title: "Noyau vs T3 Code",
        summary: "Server multi-utente con memoria tra motori e sandbox bwrap contro app di programmazione essenziale con licenza MIT.",
      },
      {
        key: "timon",
        title: "Noyau vs Timon",
        summary: "Multi-utente gratuito, SSO e una sandbox per membro contro una postazione curata per un solo utente, con un piano Pro per i team.",
      },
      {
        key: "librechat",
        title: "Noyau vs LibreChat",
        summary: "Orchestrazione di agenti di programmazione da terminale in tmux contro interfaccia di chat multi-provider basata su API.",
      },
      {
        key: "paseo",
        title: "Noyau vs Paseo",
        summary: "Sandbox multi-utente e memoria tra motori contro relay cifrato e registro di plugin.",
      },
      {
        key: "orca",
        title: "Noyau vs Orca",
        summary: "Spazio di lavoro sobrio con memoria tra motori e server multi-utente contro IDE di worktree molto denso.",
      },
      {
        key: "claude-code",
        title: "Noyau vs solo Claude Code",
        summary: "Spazio di lavoro multi-motore self-hosted contro Claude Code con Remote Control e app Claude di Anthropic.",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau vs Cursor Cloud Agents",
        summary: "Agenti sulla tua macchina con i tuoi abbonamenti contro VM cloud del fornitore fatturate a consumo (ora Grok Build).",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "Cosa ottiene ogni CLI di agenti di programmazione in Noyau: account, quote in tempo reale, cambio al limite, passaggio di memoria, ripresa.",
      },
    ],
    faq: [
      [
        "Esiste un'alternativa open source a Open WebUI per le CLI di agenti di programmazione?",
        "Noyau è un centro di comando open source AGPL-3.0 pensato specificamente per le CLI di agenti di programmazione (Claude Code, Codex, Gemini CLI, OpenCode) anziché per le API di chat con i modelli. Open WebUI resta più forte per la chat generica con i modelli e il RAG, mentre Noyau si concentra su sessioni di agenti in tmux, memoria condivisa, git worktree e controllo da mobile.",
      ],
      [
        "Noyau sostituisce Claude Code, Codex o Gemini CLI?",
        "No. Noyau avvia e supervisiona le CLI ufficiali già installate sulla tua macchina con i tuoi abbonamenti o le tue chiavi API, trasformando ogni sessione tmux in un thread leggibile con accesso diretto al terminale.",
      ],
      [
        "Perché Noyau include un gateway di modelli se esegue CLI di agenti?",
        "Il gateway /v1 di Noyau permette ad altri strumenti locali (OpenCode, Continue, Cline, Aider o script) di condividere i tuoi modelli Ollama, vLLM, LiteLLM o LM Studio tramite chiavi ny_ per utente con limiti di richieste e di token.",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau vs Open WebUI · Confronto onesto",
      description: "Confronta Noyau e Open WebUI su fatti verificabili: CLI di agenti contro chat con i modelli, Open Terminal, sandbox multi-utente, pool di quote, gateway di modelli e licenze.",
      eyebrow: "Noyau vs Open WebUI",
      h1: "Noyau vs Open WebUI",
      lead: "Open WebUI è la chat web self-hosted di riferimento per i modelli Ollama e compatibili con OpenAI. Noyau è un centro di comando self-hosted pensato specificamente per le CLI di agenti di programmazione da terminale.",
      citable: "In breve: Open WebUI eccelle nella chat con API di modelli locali e cloud, nel RAG e nei Tools/Functions della community; Noyau eccelle nell'esecuzione di agenti di programmazione da terminale (Claude Code, Codex, Gemini CLI, OpenCode) in tmux con cambio automatico di account al limite di quota, memoria condivisa tra motori, git worktree e sandbox Linux bwrap gratuita per ogni membro.",
      head: ["Funzionalità", "Noyau", "Open WebUI"],
      rows: [
        ["Obiettivo principale", "Centro di comando per CLI di agenti di programmazione IA in tmux", "Piattaforma di chat IA self-hosted con RAG, Tools e Open Terminal"],
        [
          "CLI di programmazione supportate",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, ACP, comandi personalizzati",
          "Agenti Codex, Claude Code, Pi e ACP tramite Open Terminal",
        ],
        ["Pool di account per le quote", "Cambio automatico a un altro account o motore al limite di quota", "Non documentato"],
        ["Memoria tra motori", "Memoria persistente per agente salvata in Noyau e riletta dopo il cambio", "Cambio di modello all'interno di un thread di chat"],
        [
          "Multi-utente e sandbox",
          "Ruoli, registro di audit e sandbox Linux bwrap per membro inclusi (AGPL-3.0)",
          "Ruoli RBAC; Open Terminal multi-utente in un unico container (gratuito), container separati per utente (Terminals) richiedono la licenza Enterprise",
        ],
        [
          "Git e spazio di lavoro",
          "Git worktree per agente, diff, bozze di PR, note, attività, mappa dei servizi in tempo reale",
          "Incentrato su chat, basi di conoscenza, prompt dello spazio di lavoro e Tools",
        ],
        [
          "Gateway di modelli (/v1)",
          "Sì (formati OpenAI e Anthropic, chiavi ny_ e limiti per utente)",
          "Sì (proxy/pipeline compatibili con Ollama e OpenAI)",
        ],
        ["Licenza", "AGPL-3.0 (licenza commerciale opzionale)", "Open WebUI License (BSD-3 con clausola sul branding)"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Paghi già un abbonamento a Claude Code, Codex o Gemini CLI e vuoi guidarli dal desktop o dal telefono.",
        "Vuoi che gli agenti continuino a lavorare quando un account raggiunge la finestra di quota di 5 ore o di 7 giorni.",
        "Ti servono sandbox Linux bwrap isolate per ogni membro del team senza licenza Enterprise.",
      ],
      otherWinsTitle: "Quando Open WebUI è avanti",
      otherWins: [
        "Vuoi soprattutto un'interfaccia ricca in stile ChatGPT su modelli Ollama o via API, con RAG sui documenti e generazione di immagini.",
        "Vuoi un ecosistema ampio e maturo di Tools, Functions e Pipelines della community.",
        "Preferisci una licenza permissiva in stile BSD-3 (soggetta alla sua clausola sul branding) rispetto ad AGPL-3.0.",
      ],
      faq: [
        [
          "Noyau può sostituire Open WebUI per i modelli Ollama locali?",
          "Sì per gli agenti di programmazione e per i client API locali tramite il gateway /v1 di Noyau e OpenCode, anche se Open WebUI offre un'interfaccia più ricca di chat generica, RAG e libreria di prompt per l'uso quotidiano dei modelli.",
        ],
        [
          "Come si confronta Open Terminal di Open WebUI con Noyau?",
          "Open Terminal aggiunge CLI di agenti dentro Open WebUI (spazi di lavoro in un unico container gratuiti, container separati per utente tramite Terminals con la licenza Enterprise). Noyau fa delle CLI di agenti il suo elemento centrale, con persistenza tmux, schede di conversazione strutturate, cambio tra più account e più motori, memoria condivisa tra motori e sandbox bwrap in AGPL-3.0.",
        ],
      ],
      sources: [
        ["Open WebUI GitHub", "https://github.com/open-webui/open-webui"],
        ["Open WebUI License", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals Multi-User", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["Perché Noyau", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau vs T3 Code · Confronto onesto",
      description: "Confronta Noyau e T3 Code: MIT contro AGPL-3.0, passaggio tra motori con memoria condivisa, sandbox bwrap multi-utente, note/attività e app mobile.",
      eyebrow: "Noyau vs T3 Code",
      h1: "Noyau vs T3 Code",
      lead: "Noyau e T3 Code portano entrambi gli agenti di programmazione IA in uno spazio di lavoro unificato. T3 Code punta su un'esperienza di programmazione rapida ed essenziale. Noyau estende lo spazio degli agenti con memoria persistente, conoscenza di progetto, monitoraggio dell'infrastruttura e amministrazione multi-utente. Scegli lo strumento che si adatta al tuo modo di lavorare.",
      citable: "In breve: T3 Code (MIT) è un'app di programmazione rapida ed essenziale con Git worktree, diff, delega tra motori e accesso remoto T3 Connect. Noyau (AGPL-3.0) è uno spazio di lavoro self-hosted per agenti che aggiunge agenti tmux persistenti, missioni pianificate, messaggistica tra agenti, memoria condivisa tra motori, sandbox Linux multi-utente, note e attività e un gateway di modelli /v1.",
      head: ["Funzionalità", "Noyau", "T3 Code"],
      rows: [
        [
          "Architettura",
          "Server self-hosted (sessioni tmux persistenti, systemd o Docker) con app web/PWA e app desktop Electron; app iPhone e Android sugli store in attesa di revisione",
          "App desktop (macOS, Windows, Linux), app web e app iOS/Android pubblicate, per un server locale o remoto",
        ],
        [
          "CLI di agenti",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, agenti ACP, comandi personalizzati",
          "Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, qualsiasi agente ACP",
        ],
        [
          "Orchestrazione degli agenti",
          "Piani con esecuzioni notturne al ritmo delle quote, missioni pianificate e cron, messaggistica tra agenti, revisione da parte di un secondo modello, bacheche di monitoraggio",
          "Thread di programmazione con delega tra motori; attività pianificate; workflow in Labs (ripresa dopo il riavvio, pianificazioni, webhook, approvazioni)",
        ],
        [
          "Passaggio tra motori e memoria",
          "Memoria persistente per agente in Noyau, riletta dopo un cambio di motore",
          "Passaggio di cronologia portabile e a budget tra provider",
        ],
        [
          "Più account per motore",
          "Più account per motore, quote in tempo reale, cambio automatico al raggiungimento del limite",
          "Un account di lavoro e uno personale; nessun cambio automatico, per scelta",
        ],
        [
          "Browser integrato",
          "Un browser per missione che puoi prendere in mano, annotare e registrare",
          "Browser di anteprima accanto al thread, con annotazioni e registrazioni",
        ],
        [
          "Multi-utente e sandbox",
          "Account multi-utente, ruoli, passkey, registro di audit; su Linux, una sandbox bwrap + Landlock",
          "Policy gestita per macchina e link ospite",
        ],
        [
          "Spazio di lavoro e operazioni",
          "Note (importazione da Obsidian/Notion), attività Kanban, file condivisi, mappa in tempo reale di macchine e servizi",
          "Incentrato su sessioni di programmazione, Git worktree e diff",
        ],
        ["IA e controllo vocale", "Barra di comando IA Ctrl+K e dettatura vocale", "Input vocale"],
        [
          "Gateway di modelli e modelli locali",
          "Gateway /v1 OpenAI e Anthropic con chiavi ny_ per utente e limiti giornalieri; Ollama e modelli locali",
          "Nessun modello locale; accesso MCP per agenti esterni",
        ],
        [
          "Dati di utilizzo",
          "Nessuna telemetria",
          "Eventi di utilizzo di base attivi per impostazione predefinita, disattivabili con DO_NOT_TRACK=1",
        ],
        ["Licenza", "AGPL-3.0 (licenza commerciale opzionale)", "MIT"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Vuoi agenti che restano attivi sulla tua macchina, collaborano, eseguono missioni pianificate e conservano la memoria quando cambiano motore.",
        "Vuoi un unico spazio di lavoro self-hosted per il tuo team: sandbox Linux, registro di audit, note, attività Kanban, file condivisi e un gateway /v1.",
        "Vuoi guidare i tuoi agenti dal desktop o dal telefono, con un'unica memoria condivisa tra motori.",
        "Usi già T3 Code o Timon: Noyau importa la tua configurazione (vedi la guida all'importazione).",
      ],
      otherWinsTitle: "Quando T3 Code è avanti",
      otherWins: [
        "Preferisci una licenza MIT permissiva e un'interfaccia dedicata alla programmazione.",
        "Vuoi l'accesso remoto T3 Connect (gratuito fino a 3 host) con binari desktop pronti da installare e app iOS/Android pubblicate sugli store.",
        "Vuoi un'esperienza di programmazione rapida ed essenziale, senza moduli aggiuntivi per lo spazio di lavoro.",
      ],
      faq: [
        [
          "Come gestisce Noyau più account e più motori?",
          "Puoi collegare più account per motore (come Claude o Codex) e scegliere per profilo se un agente passa all'account successivo o si sposta su un altro motore rileggendo la sua memoria condivisa.",
        ],
        [
          "Noyau supporta git worktree e delega tra agenti come T3 Code?",
          "Sì. Ogni agente in Noyau può lavorare in un git worktree isolato sul proprio branch, e gli agenti possono scambiarsi messaggi, fare fork e delegarsi attività.",
        ],
        [
          "Posso passare da T3 Code a Noyau?",
          "Sì. Noyau importa una configurazione di T3 Code o Timon; la guida all'importazione elenca cosa viene trasferito.",
        ],
      ],
      sources: [
        ["T3 Code GitHub", "https://github.com/pingdotgg/t3code"],
        ["FAQ di T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["Documentazione del provider Claude di T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["Accesso remoto di T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["Dati di utilizzo del prodotto T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["Importa la tua configurazione di Timon o T3 Code", "/docs/import-timon-t3-code/"],
        ["Perché Noyau", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau vs Timon · Confronto onesto",
      description: "Confronta Noyau e Timon su fatti verificabili: due postazioni per agenti con licenza AGPL-3.0, multi-utente gratuito con SSO e una sandbox per membro contro un piano Pro, pipeline di revisione, esecuzioni notturne e accesso dal telefono.",
      eyebrow: "Noyau vs Timon",
      h1: "Noyau vs Timon",
      lead: "Timon e Noyau sono vicini: entrambi sono AGPL-3.0, entrambi eseguono sulla tua macchina le CLI di agenti che già paghi, con una bacheca Kanban, un git worktree per attività, un secondo modello per la revisione, esecuzioni notturne e un ripiego quando una quota si esaurisce. Si distinguono per il destinatario della versione gratuita e per quanto ciascuno va oltre il singolo sviluppatore.",
      citable: "In breve: Timon (AGPL-3.0 con eccezione per i plugin, CLA, marchi riservati) è una postazione per agenti curata per Windows, macOS e Linux, con un orchestratore, una pipeline di codice, revisione e merge, workflow visivi, un'estensione per Chrome e plugin firmati; il suo piano gratuito prevede un utente su una macchina, e il multi-utente con ruoli fa parte di un piano Pro il cui prezzo non è ancora pubblicato. Noyau (AGPL-3.0, licenza commerciale opzionale) offre gratuitamente multi-utente con ruoli, SSO OIDC, passkey e una sandbox Linux per membro, conserva un'unica memoria per agente tra motori e dalla v0.306.0 include anche i Piani con esecuzioni notturne, la revisione da parte di un secondo modello, un browser per missione e Multichat.",
      head: ["Funzionalità", "Noyau", "Timon"],
      rows: [
        [
          "Architettura",
          "Server self-hosted (sessioni tmux persistenti, systemd o Docker), app web installabile sul telefono, app desktop",
          "Daemon in background (systemd, launchd o attività pianificata di Windows) con app desktop e interfaccia web",
        ],
        [
          "CLI di agenti",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, agenti ACP, comandi personalizzati",
          "Claude Code, Codex, GitHub Copilot, Grok, opencode, Pi, Kimi, Ollama Cloud, Hermes, qualsiasi agente ACP, plugin di provider",
        ],
        [
          "Pianificazione ed esecuzioni notturne",
          "I Piani dividono un lavoro in parti ordinate, ciascuna con il proprio motore; avvio immediato o di notte al ritmo delle tue quote, con un riepilogo al mattino; missioni pianificate e cron",
          "L'orchestratore divide un lavoro in attività Kanban con un modello per ruolo; routine, cron, webhook GitHub/GitLab, workflow visivi, serie notturne al ritmo delle quote",
        ],
        [
          "Revisione prima del merge",
          "La bacheca mostra branch, pull request e controlli di ogni attività; revisione opzionale da parte di un secondo modello",
          "Pipeline di codice, revisione e merge: un worktree per attività, un revisore su un altro modello, un merger che esegue i test",
        ],
        [
          "Memoria e quote",
          "Una memoria persistente per agente, riletta dopo un cambio di account o di motore; più account per motore con quote in tempo reale",
          "Memoria degli agenti e un archivio locale di note iniettati nelle missioni successive; la conversazione passa al backend successivo al limite di quota",
        ],
        [
          "Più utenti",
          "Gratis: account, ruoli, SSO OIDC, passkey, registro di audit",
          "Piano gratuito: un utente su una macchina; multi-utente con ruoli e gruppi nei piani Pro e Cloud (prezzo non pubblicato)",
        ],
        [
          "Isolamento tra persone",
          "Su Linux, agenti e terminali di ogni membro girano nella propria sandbox bwrap + Landlock",
          "Ogni missione gira con l'account di sistema di Timon; delimitata da Landlock su Linux e dalla sandbox di macOS, nessuna delimitazione su Windows",
        ],
        [
          "Browser e Multichat",
          "Un browser per missione che puoi prendere in mano, annotare e registrare; Multichat con note, attività, file e terminali accanto agli agenti",
          "Browser integrato isolato per missione, con annotazioni e registrazioni; griglia Multichat fino a nove agenti; estensione per Chrome",
        ],
        [
          "Telefono",
          "App web installabile con risposte via push, APK Android; app iPhone e Android sugli store in attesa di revisione",
          "Interfaccia web sul telefono con notifiche push; Telegram",
        ],
        [
          "Spazio di lavoro",
          "Note, attività Kanban, file condivisi, calendario, mappa in tempo reale di macchine e servizi, gateway /v1 OpenAI/Anthropic",
          "Archivio di note, connettori Gmail/Calendar/Drive, widget, pagine e temi da plugin firmati",
        ],
        ["Dati di utilizzo", "Nessuna telemetria", "Statistiche di utilizzo anonime, attive per impostazione predefinita, disattivabili"],
        ["Licenza", "AGPL-3.0 (licenza commerciale opzionale)", "Solo AGPL-3.0 con eccezione per i plugin; SDK e template MIT; CLA"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Il tuo team ha bisogno oggi di più utenti, ruoli, SSO OIDC e passkey, senza aspettare il prezzo di un piano a pagamento.",
        "Gli agenti di ogni membro devono restare nella propria sandbox Linux, lontani dai file e dalle chiavi degli altri.",
        "Vuoi che la memoria di un agente lo segua quando cambia motore, e un gateway /v1 per gli altri tuoi strumenti.",
        "Usi già Timon o T3 Code: Noyau importa la tua configurazione (vedi la guida all'importazione).",
      ],
      otherWinsTitle: "Quando Timon è avanti",
      otherWins: [
        "Lavori da solo su Windows o macOS e vuoi un servizio in background nativo e un programma di installazione verificato su un elenco di release firmato.",
        "Vuoi un orchestratore con ruoli definiti (coder, reviewer, merger) e un canvas visivo di workflow con esecuzioni che puoi riprodurre.",
        "Vuoi un'estensione per Chrome, l'accesso da Telegram, connettori Gmail/Calendar/Drive e un SDK per plugin pubblicato con licenza MIT su npm.",
      ],
      faq: [
        [
          "Timon è gratuito per un team?",
          "Il piano gratuito di Timon è per un utente su una macchina. Gli account multi-utente con ruoli fanno parte dei piani Pro e Cloud, i cui prezzi non erano pubblicati a dicembre 2026. In Noyau, più utenti con ruoli, SSO OIDC, passkey e una sandbox per membro sono gratuiti.",
        ],
        [
          "Noyau è un fork di Timon?",
          "No. Sono progetti indipendenti che usano entrambi l'AGPL-3.0 e pilotano entrambi le CLI di agenti a cui hai già effettuato l'accesso; fanno scelte diverse su team, isolamento e memoria.",
        ],
        [
          "Posso passare da Timon a Noyau?",
          "Sì. Noyau importa una configurazione di Timon o T3 Code; la guida all'importazione elenca cosa viene trasferito.",
        ],
      ],
      sources: [
        ["Timon GitHub (README)", "https://github.com/ai-timon/timon"],
        ["Timon LICENSING.md", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["Timon TRADEMARKS.md", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Prezzi di Timon", "https://timon-ai.com/pricing"],
        ["Timon: più account", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon: isolamento delle missioni", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon: privacy", "https://docs.timon-ai.com/usage/privacy"],
        ["CHANGELOG di Timon", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["Importa la tua configurazione di Timon o T3 Code", "/docs/import-timon-t3-code/"],
        ["Changelog di Noyau", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau vs LibreChat · Confronto onesto",
      description: "Confronta Noyau e LibreChat: orchestrazione di CLI di agenti di programmazione locali in tmux contro chat self-hosted su API multi-provider, MCP, sandbox e costi.",
      eyebrow: "Noyau vs LibreChat",
      h1: "Noyau vs LibreChat",
      lead: "LibreChat è una chat web versatile con licenza MIT per le API dei modelli IA. Noyau è un centro di comando per agenti di programmazione da terminale che girano sulla tua macchina.",
      citable: "In breve: LibreChat si collega alle API dei LLM (OpenAI, Anthropic, Google, AWS Bedrock, Ollama) per una chat web ricca, Artifacts e Code Interpreter; Noyau esegue CLI di agenti di programmazione locali (Claude Code, Codex, Gemini CLI, OpenCode) in tmux con i tuoi abbonamenti esistenti, con accesso diretto al terminale, git worktree, gestione di più account e memoria tra motori.",
      head: ["Funzionalità", "Noyau", "LibreChat"],
      rows: [
        [
          "Come gira l'IA",
          "Esegue CLI di agenti locali in tmux (abbonamenti o chiavi API)",
          "Chiama direttamente le API dei LLM (chiavi API, Bedrock, Azure, Ollama); BYOM sperimentale nella v0.8.9",
        ],
        [
          "Terminale e workflow Git",
          "Terminale xterm dal vivo a un clic, git worktree, diff e PR turno per turno",
          "Interfaccia di chat web con Code Interpreter e Artifacts React/HTML",
        ],
        [
          "Collaborazione tra agenti",
          "Bus di messaggi tra agenti, mappa degli scambi in tempo reale, file e attività di progetto condivisi",
          "Generatore di agenti con strumenti MCP e ricerca nei file",
        ],
        [
          "Quote e continuità tra motori",
          "Cambio automatico tra account in pool al limite di quota; sposta il thread tra CLI con la memoria",
          "Cambio manuale di modello/preset nella chat",
        ],
        [
          "Multi-utente e autenticazione",
          "Account locali, passkey (Face ID/Touch ID), ruoli, sandbox Linux bwrap",
          "Autenticazione multi-utente matura, OAuth2/OIDC/LDAP, preset",
        ],
        [
          "Gateway di modelli (/v1)",
          "Gateway OpenAI e Anthropic integrato per strumenti esterni",
          "Consuma endpoint; non è pensato come cabina di regia per CLI a valle",
        ],
        ["Licenza", "AGPL-3.0 (licenza commerciale opzionale)", "MIT"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Vuoi usare i tuoi abbonamenti Claude Pro/Max o ChatGPT/Codex CLI invece di pagare le API a token per gli agenti di programmazione.",
        "Ti servono agenti che modificano repository locali reali in git worktree, con ispezione diretta del terminale.",
        "Vuoi seguire gli agenti di programmazione e rispondere loro dal telefono, con notifiche push.",
      ],
      otherWinsTitle: "Quando LibreChat è avanti",
      otherWins: [
        "Vuoi un'app web in stile ChatGPT pronta per l'azienda, con SSO OIDC/SAML/LDAP e licenza MIT.",
        "Il tuo team chatta soprattutto con più API cloud, crea Artifacts o usa Code Interpreter nel browser.",
        "Non esegui agenti di programmazione da CLI locali in tmux.",
      ],
      faq: [
        [
          "Posso usare Noyau insieme a LibreChat?",
          "Sì. Puoi collegare LibreChat al gateway di modelli /v1 di Noyau per condividere modelli Ollama o vLLM locali con chiavi per utente e limiti di richieste, usando intanto Noyau per supervisionare gli agenti di programmazione da terminale.",
        ],
        [
          "Quale dei due è pensato per controllare Claude Code da remoto?",
          "LibreChat è pensato per chattare con le API dei modelli. Noyau è costruito appositamente per le sessioni di Claude Code, Codex e Gemini CLI in tmux, con schede strutturate per gli strumenti, richieste di approvazione e notifiche su mobile.",
        ],
      ],
      sources: [
        ["LibreChat GitHub", "https://github.com/danny-avila/LibreChat"],
        ["Documentazione di LibreChat", "https://www.librechat.ai/docs"],
        ["Funzionalità di Noyau", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau vs Paseo · Confronto onesto",
      description: "Confronta Noyau e Paseo: orchestrazione self-hosted di agenti di programmazione IA, sandbox bwrap multi-utente, gestione di più account, memoria tra motori e Apache-2.0 contro AGPL-3.0.",
      eyebrow: "Noyau vs Paseo",
      h1: "Noyau vs Paseo",
      lead: "Noyau e Paseo eseguono entrambi CLI di agenti di programmazione sulla tua macchina e ti permettono di guidarle da desktop, web e mobile.",
      citable: "In breve: Paseo (Apache-2.0) offre git worktree in parallelo, orchestrazione degli agenti, un registro pubblico di plugin (paseo.sh/plugins) e un relay integrato con cifratura end-to-end; Noyau (AGPL-3.0) aggiunge un server multi-utente con ruoli, registro di audit e sandbox Linux bwrap, cambio configurabile tra più account e più motori, memoria persistente tra motori, note/attività/file integrati e un gateway di modelli /v1 compatibile con OpenAI.",
      head: ["Funzionalità", "Noyau", "Paseo"],
      rows: [
        [
          "CLI di agenti sulla tua macchina",
          "Sì (Claude Code, Codex, Gemini CLI, OpenCode, ACP, personalizzate)",
          "Sì (Claude Code, Codex, Copilot, OpenCode, Pi, Antigravity, Muse Code)",
        ],
        [
          "Desktop, web e mobile",
          "Web/PWA e desktop Electron oggi; app iOS e Android sugli store in arrivo",
          "Sì (desktop, web, iOS e Android native, CLI)",
        ],
        ["Git worktree e comunicazione tra agenti", "Sì", "Sì"],
        ["Server multi-utente e sandbox", "Sì: ruoli, registro di audit, sandbox Linux bwrap", "Non documentato"],
        ["Più account e cambio di motore", "Sì: cambio configurabile tra account e motori + finestre 5h/7g", "Non documentato"],
        ["Memoria condivisa tra motori", "Sì: memoria persistente per agente tra le CLI", "Non documentato"],
        [
          "Accesso remoto",
          "WireGuard, Tailscale, Cloudflare Tunnel, reverse proxy (Noyau Connect in arrivo)",
          "Relay integrato con cifratura end-to-end (getpaseo/paseo-relay) oppure diretto/Tailscale",
        ],
        ["Plugin e gateway di modelli", "Primi plugin isolati + gateway /v1 OpenAI/Anthropic", "Registro pubblico di plugin (paseo.sh/plugins)"],
        ["Licenza", "AGPL-3.0 (licenza commerciale opzionale)", "Apache-2.0"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Condividi un server con un team o in famiglia e ti servono permessi per utente, registro di audit e sandbox Linux bwrap.",
        "Vuoi gestire più account e avere un'unica memoria persistente condivisa tra Claude Code, Codex e Gemini.",
        "Vuoi note di progetto, attività Kanban, file condivisi e un gateway /v1 compatibile con OpenAI nello stesso server self-hosted.",
      ],
      otherWinsTitle: "Quando Paseo è avanti",
      otherWins: [
        "Preferisci una licenza Apache-2.0 con una community attiva su Discord/Reddit e un registro pubblico di plugin (`paseo plugin add`).",
        "Vuoi un relay integrato con cifratura end-to-end, disponibile subito senza configurare WireGuard o Tailscale.",
      ],
      faq: [
        [
          "Noyau richiede un relay cloud per l'accesso remoto dal telefono?",
          "No. Già oggi puoi raggiungere il tuo Noyau self-hosted dal telefono a costo zero con WireGuard, Tailscale, un Cloudflare Tunnel o il tuo reverse proxy HTTPS. È in arrivo anche un Noyau Connect opzionale.",
        ],
        [
          "In cosa differiscono Noyau e Paseo su isolamento multi-utente e plugin?",
          "Noyau punta su server multi-utente con sandbox Linux bwrap, registri di audit e continuità tra più account e più motori (con i primi plugin isolati), mentre Paseo punta su un'orchestrazione Apache-2.0 con un singolo daemon, un registro pubblico di plugin e un relay cifrato.",
        ],
      ],
      sources: [
        ["Paseo GitHub", "https://github.com/getpaseo/paseo"],
        ["Licenza di Paseo (Apache-2.0)", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Paseo Plugins", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau vs Orca · Confronto onesto",
      description: "Confronta Noyau e Orca (stablyai/orca): spazio di lavoro multi-utente sobrio con memoria tra motori, note e sandbox contro IDE di worktree molto denso con Linear/Slack.",
      eyebrow: "Noyau vs Orca",
      h1: "Noyau vs Orca",
      lead: "Noyau e Orca eseguono entrambi le tue CLI di agenti di programmazione in Git worktree paralleli e ti permettono di seguirle da desktop e mobile.",
      citable: "In breve: Orca (stablyai/orca) è un IDE di worktree denso, per utenti esperti, con annotazioni inline sui diff, ispezione del browser in Design Mode e integrazioni con Slack e Linear; Noyau (AGPL-3.0) offre un centro di comando più sobrio e ordinato con memoria persistente tra motori, note Obsidian integrate, attività Kanban e file condivisi, monitoraggio in tempo reale di macchine e servizi, sandbox Linux bwrap multi-utente e un gateway /v1 compatibile con OpenAI.",
      head: ["Funzionalità", "Noyau", "Orca"],
      rows: [
        [
          "Interfaccia ed ergonomia",
          "Interfaccia pulita centrata sui thread (desktop e mobile), complessità progressiva",
          "IDE di worktree denso a più pannelli, pensato per utenti molto esperti",
        ],
        [
          "CLI di agenti sulla tua macchina",
          "Sì (Claude Code, Codex, Gemini CLI, OpenCode, Pi, Oh My Pi, ACP)",
          "Sì (Claude Code, Codex, OpenCode, Pi, Grok)",
        ],
        ["Stesso thread tra motori", "Sì: la memoria persistente per agente lo segue tra le CLI", "No (sessioni di agente separate per worktree)"],
        [
          "Spazio di lavoro (note, attività, file)",
          "Note Obsidian integrate, Kanban basato su prove e file condivisi",
          "Solo codice e diff (bacheche esterne Linear/GitHub)",
        ],
        ["Server multi-utente e sandbox", "Sì: ruoli, passkey/Face ID, registro di audit, sandbox Linux bwrap", "Pensato per un singolo utente su desktop/SSH"],
        ["Mappa di macchine e servizi", "Mappa systemd/Docker in tempo reale, log, riparazione e sospensione eco", "No"],
        [
          "Revisione dei diff e anteprima nel browser",
          "Diff integrato, Git, rewind e anteprima nel browser con più viewport",
          "Revisione dei diff con annotazioni e Design Mode di Chromium",
        ],
        ["Integrazioni", "PR GitHub, MCP, gateway /v1 OpenAI/Anthropic", "GitHub, Linear, companion Slack, orca-mcp"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Vuoi un'interfaccia pulita e tranquilla, comoda da usare anche dal telefono, senza un IDE affollato a più pannelli.",
        "Vuoi un'unica memoria di agente che segue un thread da Claude Code a Codex, più il cambio di account al limite di quota.",
        "Vuoi note, attività Kanban, file condivisi, monitoraggio delle macchine in tempo reale e un server multi-utente con sandbox in un unico strumento self-hosted.",
      ],
      otherWinsTitle: "Quando Orca è avanti",
      otherWins: [
        "Ami una cabina di regia densa a più pannelli in stile IDE, con fan-out dei prompt su più worktree e workflow Linear/Slack approfonditi.",
        "Ti affidi molto ai pacchetti di annotazioni riga per riga sui diff e all'ispezione degli elementi con la Design Mode di Chromium.",
      ],
      faq: [
        [
          "In cosa differiscono Noyau e Orca nell'uso quotidiano?",
          "Orca concentra worktree, diff, ispezione del browser e Linear/Slack in un IDE desktop molto denso. Noyau mantiene l'interfaccia sobria e leggibile sia su desktop sia su telefono, aggiungendo memoria condivisa tra motori, note/Kanban/file, monitoraggio delle macchine e sandbox Linux multi-utente.",
        ],
        [
          "Anche Noyau può isolare gli agenti in Git worktree?",
          "Sì. Noyau supporta branch e worktree Git per agente, diff in tempo reale e rewind, oltre alla sandbox multi-utente su Linux.",
        ],
      ],
      sources: [
        ["Orca GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau vs solo Claude Code (Remote Control) · Confronto onesto",
      description: "Ti serve Noyau se usi già Claude Code? Confronta Claude Code con Remote Control e l'app Claude con Noyau: motori, memoria tra motori, percorso dei dati, account e team.",
      eyebrow: "Noyau vs solo Claude Code",
      h1: "Noyau vs Claude Code da solo",
      lead: "Noyau non sostituisce Claude Code: lo esegue. La vera domanda è se ti basta Claude Code con il Remote Control di Anthropic, o se vuoi uno spazio di lavoro self-hosted intorno.",
      citable: "In breve: il Remote Control di Claude Code collega una sessione di Claude Code in esecuzione sulla tua macchina a claude.ai/code e all'app Claude per iOS/Android tramite l'API di Anthropic (piani Pro, Max, Ultra, Team o Enterprise; non con chiavi API). Noyau è uno spazio di lavoro gratuito, open source (AGPL-3.0) e self-hosted che esegue Claude Code accanto a Codex, Gemini CLI, OpenCode e altre CLI in tmux, mantiene un'unica memoria per agente tra i motori, può cambiare account al limite di quota e serve la sua interfaccia dalla tua macchina.",
      head: ["Funzionalità", "Noyau", "Solo Claude Code"],
      rows: [
        [
          "Che cos'è",
          "Spazio di lavoro self-hosted che esegue e supervisiona CLI di agenti, Claude Code compreso",
          "L'agente di programmazione ufficiale di Anthropic (terminale, IDE, app desktop, web)",
        ],
        [
          "Accesso da telefono e browser",
          "App web/PWA servita dalla tua macchina via LAN, Tailscale, WireGuard o il tuo reverse proxy; app iOS e Android sugli store in arrivo",
          "Remote Control da claude.ai/code e dall'app Claude per iOS/Android",
        ],
        [
          "Dove passa la conversazione",
          "Tra i tuoi dispositivi e la tua macchina; i prompt vanno solo al provider IA che usi",
          "Instradata tramite l'API di Anthropic; la trascrizione è conservata sui server di Anthropic finché il Remote Control è connesso",
        ],
        [
          "Motori",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Grok Build, Copilot, Kiro, Pi, agenti ACP, comandi personalizzati",
          "Modelli Claude",
        ],
        [
          "Memoria tra motori",
          "Un'unica memoria persistente per agente, riletta quando cambia motore",
          "CLAUDE.md e memoria automatica, dentro Claude Code",
        ],
        [
          "Più account",
          "Più account Claude per profilo; cambio opzionale a un altro account o motore al limite di 5 ore o di 7 giorni",
          "Un solo login alla volta, da cambiare con /login",
        ],
        [
          "Team",
          "Server multi-utente: ruoli, passkey, SSO OIDC, registro di audit, sandbox Linux bwrap per membro",
          "Piani Team ed Enterprise gestiti nelle impostazioni di amministrazione di Anthropic",
        ],
        [
          "Login supportati",
          "Gli stessi di Claude Code: abbonamento claude.ai, chiave API, Bedrock, gateway",
          "Il Remote Control richiede un piano claude.ai; non disponibile con chiavi API, Bedrock, un ANTHROPIC_BASE_URL personalizzato o Zero Data Retention",
        ],
        ["Licenza", "AGPL-3.0, gratuita (licenza commerciale opzionale)", "Proprietaria, inclusa nei piani Claude"],
      ],
      noyauWinsTitle: "Quando aggiungere Noyau",
      noyauWins: [
        "Usi più di un motore (Claude Code più Codex, Gemini CLI o OpenCode) e li vuoi in un unico posto con una memoria condivisa.",
        "Vuoi un accesso remoto che non dipenda dal relay di un fornitore, anche con chiavi API, Bedrock o un gateway, dove il Remote Control non è disponibile.",
        "Condividi la macchina con un team o con la famiglia e ti servono account separati, SSO, un registro di audit e sandbox.",
      ],
      otherWinsTitle: "Quando basta Claude Code da solo",
      otherWins: [
        "Usi solo Claude Code e vuoi il percorso ufficiale dall'app Claude sul telefono, senza server da gestire.",
        "Vuoi le funzionalità integrate di Anthropic dall'inizio alla fine: sessioni cloud, Claude Desktop, subagenti e workflow sincronizzati tra i dispositivi.",
        "Hai un piano Claude e non ti servono altri motori, memoria condivisa o amministrazione del team.",
      ],
      faq: [
        [
          "Mi serve ancora Claude Code se installo Noyau?",
          "Sì. Noyau avvia la CLI ufficiale di Claude Code installata sulla tua macchina, con il tuo login, e mostra ogni sessione come un thread leggibile con il terminale vero a un clic.",
        ],
        [
          "Posso continuare a usare il Remote Control di Claude Code con Noyau?",
          "Sì. Il Remote Control è una funzionalità di Claude Code e Noyau non lo disattiva. Molti usano Noyau per supervisionare tutti i loro agenti, motori e account da un'unica interfaccia self-hosted, e l'app Claude per le sessioni che avviano da soli.",
        ],
      ],
      sources: [
        ["Claude Code Remote Control", "https://code.claude.com/docs/en/remote-control"],
        ["Panoramica di Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Claude Code sul web", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["Perché Noyau", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau vs Cursor Cloud Agents (Grok Build, ex Background Agents) · Confronto onesto",
      description: "Confronta Noyau con Cursor Cloud Agents, ora Grok Build Cloud Agents ed ex Background Agents: la tua macchina contro le VM cloud del fornitore, motori, abbonamenti, accesso del team e costi.",
      eyebrow: "Noyau vs Cursor Cloud Agents",
      h1: "Noyau vs Cursor Cloud Agents",
      lead: "I Background Agents di Cursor sono diventati Cloud Agents, ora documentati con il nome Grok Build. Girano in VM cloud gestite dal fornitore. Noyau esegue i tuoi agenti su una macchina che possiedi.",
      citable: "In breve: Cursor Cloud Agents (ora Grok Build Cloud Agents, ex Background Agents) clonano il tuo repository in VM cloud isolate, possono eseguire molti agenti in parallelo mentre il tuo computer è spento, si avviano dall'app desktop, da cursor.com/agents, iOS, Slack, GitHub, Linear o da un'API e consumano l'utilizzo di un piano a pagamento. Noyau esegue Claude Code, Codex, Gemini CLI, la Cursor CLI e altri agenti sul tuo computer o server con gli abbonamenti che hai già, un'unica memoria per agente tra i motori e un'interfaccia self-hosted per desktop e telefono.",
      head: ["Funzionalità", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "Dove girano gli agenti",
          "Sul tuo computer o server, in sessioni tmux persistenti",
          "VM cloud isolate gestite dal fornitore (macchine self-hosted disponibili per l'esecuzione degli strumenti)",
        ],
        [
          "Accesso al codice",
          "La tua copia di lavoro locale e i git worktree; niente da caricare",
          "Repository clonato da GitHub, GitLab, Azure DevOps o Bitbucket; modifiche inviate su un branch",
        ],
        [
          "Motori e modelli",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor CLI, Grok Build, Copilot, Kiro, Pi, agenti ACP",
          "Una selezione curata di modelli dentro l'agente del fornitore",
        ],
        [
          "Costo",
          "Gratuito e open source; usa gli abbonamenti o le chiavi API che hai già",
          "Utilizzo del piano alla tariffa del modello; richiede Premium, Teams, Enterprise o un piano a pagamento legacy",
        ],
        [
          "Da dove avvii e guidi gli agenti",
          "App web/PWA e app desktop; telefono via LAN, VPN o tunnel",
          "App desktop, cursor.com/agents, app iOS, PWA Android, Slack, Teams, GitHub, Linear, Jira, API",
        ],
        ["Funziona con il computer spento", "Solo se Noyau gira su una macchina sempre accesa (home server, VPS)", "Sì"],
        ["Memoria tra motori", "Un'unica memoria persistente per agente, riletta dopo un cambio di motore", "All'interno dell'agente del fornitore"],
        [
          "Team",
          "Account self-hosted, ruoli, SSO OIDC, registro di audit, sandbox Linux bwrap per membro",
          "Team del fornitore con agenti condivisi, account di servizio del team e controlli di accesso ai repository",
        ],
        ["Licenza", "AGPL-3.0 (licenza commerciale opzionale)", "Servizio ospitato proprietario"],
      ],
      noyauWinsTitle: "Quando scegliere Noyau",
      noyauWins: [
        "Vuoi che codice, segreti e agenti restino sulla tua macchina o sul tuo server invece che in una VM del fornitore.",
        "Paghi già Claude Code, Codex o Gemini CLI e non vuoi una seconda bolletta a consumo per ogni esecuzione di un agente.",
        "Usi più motori e vuoi un'unica memoria per agente, il cambio tra più account e uno spazio di lavoro self-hosted per il team.",
      ],
      otherWinsTitle: "Quando Cursor Cloud Agents è avanti",
      otherWins: [
        "Vuoi molti agenti in parallelo senza tenere accesa nessuna macchina, con ambienti cloud gestiti, snapshot e controllo remoto del desktop.",
        "Il tuo team lavora nei commenti di Slack, Linear, Jira o GitHub e vuole avviare gli agenti direttamente lì.",
        "Vuoi screenshot, video e log allegati a pull request pronte per il merge, senza configurare nulla.",
      ],
      faq: [
        [
          "Cursor Background Agents e Cloud Agents sono la stessa cosa?",
          "Sì. I Background Agents sono stati rinominati Cloud Agents, e la documentazione ora li presenta con il nome Grok Build. Girano in VM cloud isolate anziché sul tuo portatile.",
        ],
        [
          "Esiste un'alternativa self-hosted ai background agents di Cursor?",
          "Noyau è una di queste: mantiene gli agenti attivi in tmux sul tuo computer o server, ti permette di avviarli e seguirli dal desktop o dal telefono e funziona con Claude Code, Codex, Gemini CLI, OpenCode e la Cursor CLI. Il compromesso è che la macchina su cui gira Noyau deve restare accesa.",
        ],
      ],
      sources: [
        ["Documentazione di Cloud Agents", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["Perché Noyau", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI (2026) · Noyau",
      description: "Confronta fianco a fianco cinque CLI di agenti di programmazione: Claude Code, Codex, OpenCode, GitHub Copilot CLI e Kiro CLI. Licenza, modelli, più account, quote in tempo reale, cambio ai limiti e passaggio di memoria in Noyau.",
      eyebrow: "CLI di agenti di programmazione a confronto",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "Non devi sceglierne uno solo. Noyau li esegue tutti e cinque sulla tua macchina, ognuno nella propria sessione tmux, ma non hanno tutti lo stesso livello di integrazione. Ecco cosa ottiene ciascuno.",
      citable: "In breve: Noyau esegue Claude Code, Codex, OpenCode, GitHub Copilot CLI, Kiro CLI e una ventina di altre CLI di agenti in tmux sulla tua macchina. Claude Code e Codex hanno l'integrazione più profonda: più account, quote di 5 ore e settimanali in tempo reale, cambio automatico a un altro account al limite e passaggio della cronologia quando l'agente si sposta su un altro motore. OpenCode, Copilot CLI e Kiro CLI funzionano con un selettore di modello e la ripresa dell'ultima sessione nella cartella; Noyau mostra per loro un badge del piano ma non ne legge le quote.",
      head: ["In Noyau", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["Produttore e licenza", "Anthropic, proprietaria", "OpenAI, Apache-2.0", "Open source, MIT", "GitHub, proprietaria", "AWS, proprietaria"],
        [
          "Come lo esegue Noyau",
          "Integrazione nativa",
          "Integrazione nativa",
          "CLI del registro in tmux",
          "CLI del registro in tmux",
          "CLI del registro in tmux",
        ],
        ["Installazione dal browser", "Un clic (admin)", "Un clic (admin)", "Sì (npm)", "Sì (npm)", "Sì (script di installazione; manuale su Windows)"],
        ["Selettore di modello", "Sì, letto dalla CLI installata", "Sì, dalla cache dei modelli della CLI", "Sì", "Sì, elenco fisso", "Sì"],
        ["Ripresa", "Stesso thread", "Stesso thread", "Ultima sessione nella cartella", "Ultima sessione nella cartella", "Ultima sessione nella cartella"],
        ["Più account per profilo", "Sì, più router API", "Sì", "Sì", "Un solo login", "Un solo login"],
        ["Quote in tempo reale", "Finestre di 5 ore e 7 giorni", "Finestre di rate limit", "Solo badge del piano", "Solo badge del piano", "Solo badge del piano"],
        [
          "Cambio al limite",
          "A un altro account Claude, oppure a Codex o Antigravity (opt-in)",
          "A un altro account Codex, oppure a Claude o Antigravity (opt-in)",
          "No",
          "No",
          "No",
        ],
        ["Passaggio della cronologia a un altro motore", "Sì", "Sì", "No", "No", "No"],
      ],
      noyauWinsTitle: "Scegli Claude Code o Codex quando",
      noyauWins: [
        "Esegui attività lunghe e vuoi che Noyau le porti avanti su un altro account o motore quando scatta un limite di 5 ore o settimanale.",
        "Vuoi spostare un agente tra motori e far rileggere la sua cronologia al nuovo motore.",
        "Vuoi le quote di tutti gli account in un'unica schermata.",
      ],
      otherWinsTitle: "Scegli OpenCode, Copilot CLI o Kiro CLI quando",
      otherWins: [
        "Vuoi un agente open source con il provider di modelli che preferisci (OpenCode).",
        "Il tuo team paga già GitHub Copilot o usa AWS e Kiro.",
        "Ti basta avere l'agente in una sessione persistente raggiungibile dal telefono, con ripresa e selettore di modello.",
      ],
      faq: [
        [
          "Posso eseguire Claude Code, Codex e OpenCode contemporaneamente in Noyau?",
          "Sì. Ogni agente è una sessione tmux separata sulla tua macchina, quindi puoi far girare più motori fianco a fianco nello stesso progetto, ognuno nel proprio Git worktree se vuoi.",
        ],
        [
          "E gli altri agenti, o gli agenti ACP?",
          "Noyau elenca anche Gemini CLI, Antigravity, Cursor CLI, Grok Build, Pi, Amp, Goose, Aider, Qwen Code e altri, e ha una voce generica per qualsiasi agente Agent Client Protocol (ACP): inserisci il suo comando e Noyau lo mostra come un thread.",
        ],
      ],
      sources: [
        ["Panoramica di Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["Documentazione di OpenCode", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "Casi d'uso · Noyau",
    description: "Workflow reali con Noyau: controlla Claude Code e Codex dal telefono, sposta un agente tra motori con la sua memoria e ospita un server per il team con sandbox.",
    eyebrow: "Casi d'uso",
    h1: "Cosa si costruisce e si fa girare con Noyau.",
    lead: "Configurazioni concrete, dallo sviluppatore solitario in movimento ai piccoli team che condividono una macchina Linux.",
    citable: "Noyau copre le configurazioni più comuni: guidare Claude Code, Codex e Gemini CLI dal telefono; spostare un'attività di programmazione lunga tra motori con un'unica memoria condivisa; ospitare uno spazio di lavoro multi-utente per la programmazione con IA, con sandbox Linux bwrap e un gateway di modelli /v1; raggiungere gli agenti via Tailscale senza porte aperte; far proseguire un agente al limite di 5 ore o settimanale; e l'accesso del team tramite SSO OpenID Connect (Authentik, Keycloak, Entra ID). Le sue guide rispondono anche alle esigenze di tutti i giorni: ricevere una notifica quando Claude Code o Codex finisce, eseguire più agenti in parallelo in un repository, mantenerli attivi dopo la chiusura del terminale o di SSH, rivedere cosa ha modificato un agente, pianificare un agente, dargli una chiave API senza incollarla nella chat, condividere i modelli Ollama locali con un team tramite un'API compatibile con OpenAI e usare un abbonamento Claude o ChatGPT in un'interfaccia web.",
    cards: [
      {
        key: "phone",
        title: "Controlla Claude Code e Codex dal telefono",
        summary: "Abbina con un codice QR, sblocca con Face ID o impronta digitale, rispondi alle richieste di approvazione e ricevi notifiche push ovunque.",
      },
      {
        key: "quota",
        title: "La memoria segue l'agente tra i motori",
        summary: "Sposta un'attività tra Claude Code, Codex o Antigravity e il motore successivo rilegge la sua memoria.",
      },
      {
        key: "team",
        title: "Ospita un server di agenti IA con sandbox per il tuo team",
        summary: "Un unico server Linux con sandbox bwrap isolate per i membri, registri di audit, file di progetto condivisi e un gateway /v1 per Ollama.",
      },
      {
        key: "tailscale",
        title: "Claude Code sul telefono via Tailscale",
        summary: "Nessuna porta aperta, un vero certificato HTTPS e un codice QR che punta già al tuo indirizzo .ts.net.",
      },
      {
        key: "sso",
        title: "Accesso del team con Authentik o Keycloak",
        summary: "SSO OpenID Connect con PKCE, creazione degli account controllata e diritti per membro.",
      },
      {
        key: "limits",
        title: "Fai proseguire un agente al limite di 5 ore o settimanale",
        summary: "Noyau sposta l'agente su un altro dei tuoi account, o su un altro motore se lo consenti, e riprende l'attività.",
      },
      {
        key: "notify",
        title: "Ricevi una notifica quando il tuo agente finisce o ha bisogno di te",
        summary: "Una notifica push su telefono o desktop quando un agente finisce, fa una domanda o chiede un'approvazione, e silenzio mentre girano i suoi job in background.",
      },
      {
        key: "parallel",
        title: "Esegui più agenti di programmazione in parallelo sullo stesso repository",
        summary: "Un git worktree e un branch per agente, tutti i thread fianco a fianco e il diff di ogni turno.",
      },
      {
        key: "persistent",
        title: "Mantieni attivo Claude Code dopo aver chiuso il terminale",
        summary: "Ogni agente vive nella propria sessione tmux: chiudere la scheda, l'app o SSH non lo ferma.",
      },
      {
        key: "review",
        title: "Rivedi cosa ha modificato un agente IA prima che arrivi su main",
        summary: "Diff per turno, delle modifiche non committate o del branch, chiamate agli strumenti con codici di uscita, poi una bozza di commit e di pull request.",
      },
      {
        key: "schedule",
        title: "Pianifica un agente di programmazione IA che lavori da solo",
        summary: "Prompt ricorrenti, trigger via webhook e missioni eseguite a cicli, con modalità di approvazione e notifiche.",
      },
      {
        key: "secrets",
        title: "Dai a un agente una chiave API senza incollarla nella chat",
        summary: "La chiave finisce in un file privato 0600 sulla tua macchina; l'agente riceve solo il suo percorso.",
      },
      {
        key: "gateway",
        title: "Condividi i tuoi modelli locali con il team tramite un'unica API",
        summary: "Un unico endpoint /v1 compatibile con OpenAI davanti a Ollama o vLLM, con chiave, modelli e limiti per persona.",
      },
      {
        key: "subscription",
        title: "Usa il tuo piano Claude o ChatGPT da un'interfaccia web",
        summary: "Claude Code e Codex collegati con il tuo piano, in un'interfaccia web, desktop e mobile con quote in tempo reale.",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Come ricevere una notifica quando Claude Code o Codex finisce o chiede un'approvazione · Noyau",
      description: "Ricevi una notifica push su telefono o desktop quando Claude Code, Codex o Gemini CLI finisce, attende una risposta o chiede un'approvazione, senza stare a guardare il terminale.",
      eyebrow: "Guida · Notifiche",
      h1: "Ricevi una notifica quando il tuo agente finisce o ha bisogno di te.",
      lead: "Smetti di controllare il terminale ogni pochi minuti: lascia che sia l'agente a dirti quando ha finito, quando è bloccato su una domanda o quando attende un'approvazione.",
      citable: "Per ricevere una notifica quando Claude Code, Codex o Gemini CLI finisce o chiede un'approvazione, esegui l'agente dentro Noyau (gratuito, open source, self-hosted). Noyau legge gli hook e lo schermo di ogni agente e invia una notifica push al telefono, all'app desktop o al browser quando l'agente attende una risposta, chiede un'approvazione, termina il suo turno o quando una quota si azzera. Resta in silenzio finché i comandi in background o i subagenti dell'agente sono ancora in esecuzione, e scegli tu quali avvisi ricevere per ogni motore.",
      stepsTitle: "Configuralo in tre passaggi",
      steps: [
        [
          "Avvia i tuoi agenti in Noyau",
          "Un solo comando installa Noyau come servizio in background; avvia da lì Claude Code, Codex o Gemini CLI, ognuno nella propria sessione tmux sulla tua macchina.",
        ],
        [
          "Attiva le notifiche",
          "Consenti le notifiche nell'app web, nell'app desktop (macOS, Windows, Linux) o sul telefono dopo averlo abbinato con `noyau qr`.",
        ],
        [
          "Rispondi dalla notifica",
          "Toccala per aprire il thread dell'agente: rispondi alla sua domanda, approva o rifiuta l'azione oppure leggi la risposta finale.",
        ],
      ],
      faq: [
        [
          "Come faccio a sapere quando Claude Code ha finito senza guardare il terminale?",
          "Eseguilo in Noyau. Gli hook di Claude Code segnalano la fine di ogni turno e ogni richiesta di approvazione; Noyau li configura per te e li trasforma in notifiche push su tutti i dispositivi abbinati, con un link al thread.",
        ],
        [
          "Riceverò una notifica ogni pochi minuti durante i job lunghi in background?",
          "No. Noyau attende circa 20 secondi dopo la fine di un turno e resta in silenzio finché i comandi in background o i subagenti dell'agente sono ancora in esecuzione, così un job lungo si chiude con un unico avviso \"terminato\".",
        ],
      ],
      links: [
        ["feature-phone", "App per telefono"],
        ["mobile", "App mobile e PWA"],
        ["download", "Installa Noyau"],
      ],
    },
    parallel: {
      title: "Come eseguire più agenti Claude Code o Codex in parallelo su un repo · Noyau",
      description: "Esegui più agenti di programmazione IA insieme sullo stesso progetto senza che si sovrascrivano: un git worktree e un branch per agente, diff per turno e agenti che si coordinano.",
      eyebrow: "Guida · Agenti in parallelo",
      h1: "Esegui più agenti di programmazione in parallelo sullo stesso repository.",
      lead: "Due agenti che modificano la stessa copia di lavoro si sovrascrivono i file a vicenda. Dai a ciascuno il proprio worktree e il proprio branch, e seguili tutti da un'unica schermata.",
      citable: "Per eseguire più agenti Claude Code, Codex o Gemini CLI in parallelo su un repository senza conflitti, avviali in Noyau con l'opzione \"Ogni nuovo agente lavora nel proprio git worktree\" attiva: ogni agente lavora così su un branch dedicato in una cartella separata, mentre Noyau mostra tutti i thread fianco a fianco, il diff di ogni turno e quali agenti stanno ancora lavorando. Fai il merge di ogni branch quando è pronto, e un team di agenti può suddividersi una missione e scambiarsi messaggi.",
      stepsTitle: "Come fare",
      steps: [
        [
          "Attiva i worktree per il progetto",
          "Nelle impostazioni del progetto, attiva \"Ogni nuovo agente lavora nel proprio git worktree\" (oppure impostalo nel noyau.json del progetto).",
        ],
        [
          "Avvia un agente per attività",
          "Ogni agente ha il proprio branch e la propria cartella; scegli Claude Code, Codex, Gemini CLI o un altro motore per ciascuno.",
        ],
        [
          "Rivedi e fai il merge di ogni branch",
          "Il pannello Git mostra il diff di ogni agente per turno o per branch e prepara la bozza di commit, push e pull request.",
        ],
      ],
      faq: [
        [
          "Due agenti di programmazione IA possono lavorare sullo stesso repository git contemporaneamente?",
          "Sì, se ciascuno lavora nel proprio git worktree. Noyau ne crea uno per agente su un branch dedicato, così le loro modifiche restano separate finché non fai il merge.",
        ],
        [
          "Gli agenti possono coordinarsi invece di lavorare alla cieca?",
          "Sì. \"Avvia un team\" lancia più agenti su un'unica missione: si dividono il lavoro e si scambiano messaggi, e ciascuno mantiene il proprio thread che puoi seguire.",
        ],
      ],
      links: [
        ["feature-agents", "Agenti e Git"],
        ["feature-collaboration", "Team di agenti"],
        ["doc-noyau-json", "Worktree in noyau.json"],
      ],
    },
    persistent: {
      title: "Come mantenere attivo Claude Code dopo aver chiuso il terminale o SSH · Noyau",
      description: "Mantieni attivi Claude Code, Codex e Gemini CLI quando chiudi il terminale o la scheda del browser, o quando cade una connessione SSH: sessioni tmux persistenti che riapri da qualsiasi dispositivo.",
      eyebrow: "Guida · Agenti persistenti",
      h1: "Mantieni attivo Claude Code dopo aver chiuso il terminale.",
      lead: "Un terminale chiuso, una scheda chiusa o una connessione SSH caduta non dovrebbero interrompere un'attività di due ore.",
      citable: "Per mantenere attivi Claude Code, Codex o Gemini CLI dopo aver chiuso il terminale o perso una connessione SSH, eseguili tramite Noyau: ogni agente vive nella propria sessione tmux gestita da un servizio in background, quindi continua a lavorare quando chiudi la scheda, l'app o la connessione, e sopravvive ai riavvii e agli aggiornamenti di Noyau. Riapri lo stesso thread più tardi da un browser, dall'app desktop o dal telefono. Per il lavoro che deve continuare di notte, installa Noyau su una macchina che resta accesa, come un desktop, un home server o un VPS.",
      stepsTitle: "Come funziona",
      steps: [
        [
          "Installa Noyau sulla macchina che esegue il lavoro",
          "Gira come servizio in background (systemd su Linux, un LaunchAgent su macOS, WSL2 su Windows) e si riavvia insieme alla macchina.",
        ],
        ["Avvia l'agente da Noyau", "Ogni agente gira nella propria sessione tmux; chiudere il browser o l'app desktop non lo ferma."],
        ["Riprendi da dove vuoi", "Apri il thread da un altro computer o dal telefono; i messaggi che invii mentre lavora aspettano il loro turno."],
      ],
      faq: [
        [
          "Perché Claude Code si ferma quando la mia sessione SSH si disconnette?",
          "Perché gira come processo figlio di quella shell. tmux o screen lo mantengono in vita, ma devi ricollegarti a mano a un terminale grezzo. Noyau esegue ogni agente in tmux per te e lo mostra come un thread leggibile su qualsiasi dispositivo.",
        ],
        [
          "L'agente continua a girare se Noyau si riavvia o si aggiorna?",
          "Sì. Le sessioni degli agenti vivono in tmux, fuori dal processo del server Noyau, e Noyau si ricollega a esse dopo un riavvio o un aggiornamento.",
        ],
      ],
      links: [
        ["feature-collaboration", "Agenti in background"],
        ["doc-remote-access", "Accesso remoto"],
        ["download", "Installa Noyau"],
      ],
    },
    review: {
      title: "Come rivedere cosa ha modificato un agente di programmazione IA prima del merge · Noyau",
      description: "Vedi esattamente cosa hanno modificato Claude Code o Codex: diff per turno, modifiche non committate o intero branch, chiamate agli strumenti con codici di uscita e una bozza di commit e pull request da controllare.",
      eyebrow: "Guida · Revisione del codice",
      h1: "Rivedi cosa ha modificato un agente IA prima che arrivi su main.",
      lead: "Un agente può toccare decine di file in un solo turno. Leggi le sue modifiche turno per turno, sul suo branch, prima che venga fatto qualsiasi merge.",
      citable: "Per rivedere le modifiche fatte da un agente di programmazione IA come Claude Code o Codex, eseguilo in Noyau: ogni thread ha un pannello Git che mostra il diff di ogni turno, le modifiche non committate e l'intero branch, e prepara il messaggio di commit, il push e la pull request da farti controllare. Le chiamate agli strumenti appaiono come schede con il loro codice di uscita e l'output. Con un git worktree per agente, il suo lavoro resta sul suo branch finché non fai il merge.",
      stepsTitle: "Un flusso di revisione in tre passaggi",
      steps: [
        ["Lascia lavorare l'agente sul suo branch", "Attiva un worktree per agente nel progetto, così le sue modifiche restano su un branch dedicato."],
        ["Leggi il diff per turno", "Apri il pannello Git per vedere cosa ha cambiato ogni turno, il lavoro non committato o l'intero branch rispetto alla sua base."],
        ["Commit, push e apertura della pull request", "Noyau prepara la bozza del messaggio di commit e della pull request; tu li modifichi e confermi."],
      ],
      faq: [
        [
          "Come vedo quali file ha modificato Claude Code?",
          "In Noyau, le chiamate agli strumenti di ogni turno sono raggruppate in schede, e il pannello Git elenca i file modificati con il relativo diff per quel turno, per il lavoro non committato o per l'intero branch.",
        ],
        [
          "Posso annullare un turno che non mi piace?",
          "Modifica il messaggio che l'ha avviato e l'agente riprende la conversazione da poco prima. Le modifiche ai file non vengono annullate da sole: scartale da Git, cosa semplice quando l'agente lavora sul proprio branch.",
        ],
      ],
      links: [
        ["feature-agents", "Agenti e Git"],
        ["doc-using", "Usare Noyau"],
        ["download", "Installa Noyau"],
      ],
    },
    schedule: {
      title: "Come pianificare un agente di programmazione IA ogni notte · Noyau",
      description: "Esegui Claude Code, Codex o un altro agente di programmazione su pianificazione o da un webhook, oppure affidagli una missione da portare avanti a cicli, con modalità di approvazione e notifiche.",
      eyebrow: "Guida · Automazioni",
      h1: "Pianifica un agente di programmazione IA che lavori da solo.",
      lead: "Aggiornamenti notturni delle dipendenze, un audit settimanale, una correzione dopo ogni build fallita: lascia che li esegua un agente in un thread che puoi leggere la mattina dopo.",
      citable: "Per eseguire Claude Code, Codex o un altro agente di programmazione su pianificazione, usa le automazioni di Noyau: pianifica un prompt ricorrente per un agente, attiva un prompt da un webhook oppure affida a un agente una missione da portare avanti a cicli finché non consegna. Le modalità di approvazione stabiliscono cosa può fare senza chiedere, e ricevi una notifica quando ha bisogno di te o finisce. Gli agenti girano sulla tua macchina, quindi deve essere accesa a quell'ora.",
      stepsTitle: "Come configurarlo",
      steps: [
        ["Scegli il progetto e il motore", "Decidi dove lavora l'agente e se a eseguirlo è Claude Code, Codex o un altro motore."],
        [
          "Pianifica un prompt o definisci una missione",
          "Crea un prompt ricorrente (ogni notte, ogni lunedì…), un trigger via webhook o una missione con un obiettivo che l'agente persegue a cicli.",
        ],
        [
          "Scegli cosa può fare da solo",
          "Scegli una delle quattro modalità di approvazione; per tutto ciò che esce da quei confini l'agente chiede prima, e tu rispondi dalla notifica.",
        ],
      ],
      faq: [
        [
          "Claude Code può girare su una pianificazione cron?",
          "Claude Code non ha un proprio scheduler. Un cron job che esegue `claude -p` funziona, ma lascia dietro di sé solo dei log. Noyau pianifica il prompt in un vero thread di agente che puoi leggere e continuare, con approvazioni e notifiche.",
        ],
        [
          "Il mio computer deve restare acceso?",
          "Sì. Gli agenti girano sulla tua macchina, quindi pianificali su una che sia accesa a quell'ora, come un desktop, un home server o un VPS.",
        ],
      ],
      links: [
        ["feature-agents", "Missioni e automazioni"],
        ["feature-phone", "Notifiche"],
        ["doc-api", "Webhook e API"],
      ],
    },
    secrets: {
      title: "Come dare una chiave API a un agente di programmazione IA senza incollarla in chat · Noyau",
      description: "Quando Claude Code o Codex ti chiede una chiave API o un token, salvalo in un file privato sulla tua macchina invece che nella conversazione, così resta fuori dalla cronologia della chat.",
      eyebrow: "Guida · Segreti",
      h1: "Dai a un agente una chiave API senza incollarla nella chat.",
      lead: "Una chiave incollata in un prompt resta nella cronologia della conversazione, nei file di trascrizione e a volte nei commit.",
      citable: "Quando un agente di programmazione che gira in Noyau chiede una chiave API o un token, Noyau mostra una scheda \"Segreto richiesto\" invece di lasciartelo incollare nella conversazione. Il valore viene scritto in un file privato sulla tua macchina leggibile solo dal tuo utente (permessi 0600), e l'agente riceve solo il percorso del file con l'istruzione di non mostrarlo mai, così la chiave resta fuori dalla cronologia della chat. I vecchi file di chiavi vengono rimossi dopo 24 ore, e una richiesta che rifiuti resta chiusa.",
      stepsTitle: "Cosa succede",
      steps: [
        ["L'agente chiede una chiave", "Noyau riconosce la richiesta nella risposta dell'agente e mostra una scheda con \"Salva in modo sicuro\" e \"Rifiuta\"."],
        ["Digiti la chiave nella scheda", "Va direttamente in un file privato 0600 sul server, mai nel campo dei messaggi né nel thread."],
        ["L'agente la legge dal file", "Riceve il percorso del file e usa la chiave nei suoi comandi senza stamparla."],
      ],
      faq: [
        [
          "È sicuro incollare una chiave API in Claude Code o Codex?",
          "Funziona, ma la chiave resta poi nella cronologia della conversazione e nei file di trascrizione. La scheda dei segreti di Noyau la conserva in un file privato e dà all'agente solo il percorso.",
        ],
        [
          "E se non voglio fornire la chiave?",
          "Premi Rifiuta: la scheda scompare e non ricompare, nemmeno dopo essere passato alla vista terminale o aver ricaricato la pagina.",
        ],
      ],
      links: [
        ["feature-security", "Sicurezza"],
        ["feature-agents", "Agenti"],
        ["download", "Installa Noyau"],
      ],
    },
    gateway: {
      title: "Come condividere i modelli Ollama locali con il team tramite un'API compatibile con OpenAI · Noyau",
      description: "Dai a colleghi e strumenti l'accesso ai tuoi modelli Ollama, vLLM, LiteLLM o LM Studio tramite un unico endpoint /v1 compatibile con OpenAI, con chiave personale, regole sui modelli e limiti per persona.",
      eyebrow: "Guida · Gateway di modelli",
      h1: "Condividi i tuoi modelli locali con il team tramite un'unica API.",
      lead: "Aprire la porta di Ollama sulla rete dà tutto a tutti, senza chiavi e senza limiti.",
      citable: "Per permettere a colleghi e strumenti di usare i tuoi modelli Ollama, vLLM, LiteLLM o LM Studio senza esporli direttamente, mettici davanti il gateway di modelli di Noyau: espone endpoint `/v1` compatibili con OpenAI e `/v1/messages` Anthropic, dà a ogni persona la propria chiave `ny_` e applica regole sui modelli per ruolo, oltre a limiti di richieste e di token. Strumenti come OpenCode, Continue, Cline, Aider o i tuoi script usano poi l'indirizzo di Noyau con quella chiave.",
      stepsTitle: "Come configurarlo",
      steps: [
        [
          "Collega i tuoi server di modelli",
          "In Amministrazione, usa l'Ollama gestito da Noyau oppure aggiungi un endpoint vLLM, LiteLLM o LM Studio esistente.",
        ],
        ["Crea una chiave per persona o strumento", "Ogni chiave `ny_` appartiene a un membro, con i modelli che può usare e i suoi limiti di richieste e di token."],
        [
          "Punta i tuoi strumenti su Noyau",
          "Usa l'indirizzo di Noyau seguito da `/v1` come base URL OpenAI (o `/v1/messages` per i client Anthropic) con la chiave `ny_`.",
        ],
      ],
      faq: [
        [
          "Come do al mio team l'accesso a Ollama senza aprire la porta 11434?",
          "Lascia Ollama su localhost e fai rispondere al suo posto il gateway di Noyau: i membri si autenticano con chiavi `ny_` personali via HTTPS, e puoi revocare una chiave o limitarne i modelli in qualsiasi momento.",
        ],
        [
          "Quali strumenti possono usare il gateway di Noyau?",
          "Qualsiasi strumento che accetti una base URL compatibile con OpenAI e una chiave API, come OpenCode, Continue, Cline, Aider o gli SDK ufficiali di OpenAI, oltre ai client Anthropic Messages su `/v1/messages`.",
        ],
      ],
      links: [
        ["feature-gateway", "Gateway di modelli"],
        ["doc-gateway", "Documentazione del gateway"],
        ["usecase-team", "Server per il team"],
      ],
    },
    subscription: {
      title: "Come usare il tuo piano Claude Pro/Max o ChatGPT in un'interfaccia web · Noyau",
      description: "Usa l'abbonamento Claude o ChatGPT che paghi già tramite Claude Code e Codex, da un'interfaccia web, desktop o mobile, invece delle chiavi API pagate a token.",
      eyebrow: "Guida · Abbonamenti",
      h1: "Usa il tuo piano Claude o ChatGPT da un'interfaccia web.",
      lead: "La maggior parte delle interfacce web IA self-hosted richiede chiavi API fatturate a token. I piani per la programmazione funzionano tramite i loro strumenti ufficiali da riga di comando.",
      citable: "I piani Claude Pro e Max funzionano in Claude Code e i piani ChatGPT funzionano in Codex, tramite l'accesso ufficiale di ciascun fornitore anziché una chiave API. Noyau esegue queste CLI ufficiali sulla tua macchina e dà loro un'interfaccia web, desktop e mobile, così continui a usare il piano che paghi già, con il monitoraggio in tempo reale delle quote di 5 ore e settimanali e più account per motore se li hai. Verifica le condizioni del tuo provider per il tuo piano.",
      stepsTitle: "Come configurarlo",
      steps: [
        ["Installa Noyau", "Un solo comando su Linux, macOS o Windows (WSL2); Noyau può installare per te Claude Code, Codex e altri motori."],
        [
          "Accedi con il tuo piano",
          "Apri da Noyau l'accesso ufficiale del motore (il tuo account Claude per Claude Code, il tuo account ChatGPT per Codex); non serve nessuna chiave API.",
        ],
        ["Lavora da qualsiasi schermo", "Avvia gli agenti dal browser, dall'app desktop o dal telefono; Noyau mostra la quota residua di ogni account."],
      ],
      faq: [
        [
          "Posso usare il mio abbonamento Claude Max in un'interfaccia web invece di pagare crediti API?",
          "Le interfacce di chat come Open WebUI o LibreChat chiamano le API dei modelli, fatturate a token. Noyau guida la CLI ufficiale di Claude Code collegata al tuo piano Claude e la mostra in un'interfaccia web; le richieste passano comunque da Claude Code stesso.",
        ],
        [
          "Noyau vede o conserva il mio accesso?",
          "Ogni motore accede tramite il suo flusso ufficiale e conserva le credenziali sulla tua macchina. Noyau gira su quella stessa macchina, senza account cloud e senza telemetria.",
        ],
      ],
      links: [
        ["feature-accounts", "Account e quote"],
        ["usecase-limits", "Continuare al limite"],
        ["download", "Installa Noyau"],
      ],
    },
    phone: {
      title: "Controlla Claude Code, Codex e Gemini CLI dal telefono · Noyau",
      description: "Come seguire, approvare e guidare Claude Code, Codex e Gemini CLI da iPhone o Android con Noyau, abbinamento tramite codice QR, passkey e WireGuard o Tailscale.",
      eyebrow: "Caso d'uso · Controllo da mobile",
      h1: "Controlla Claude Code e Codex dal telefono.",
      lead: "Lascia gli agenti attivi in tmux sulla tua workstation o sul tuo home server e rispondi loro da ovunque, senza lottare con SSH sulla tastiera del telefono.",
      citable: "Per controllare Claude Code, Codex o Gemini CLI dal telefono, installa Noyau sulla tua macchina Linux, macOS o Windows (WSL2), scansiona il codice QR mostrato da `noyau qr`, aggiungi l'app web alla schermata Home (o usa le app iOS/Android in arrivo) e collegati da remoto via WireGuard, Tailscale o un Cloudflare Tunnel.",
      stepsTitle: "Come funziona in tre passaggi",
      steps: [
        [
          "Esegui Noyau sulla tua macchina",
          "Un solo comando installa Noyau come servizio in background e avvia le tue CLI di agenti in sessioni tmux persistenti.",
        ],
        [
          "Abbina il telefono con un codice QR",
          "Esegui `noyau qr`, apri il link in Safari o Chrome, aggiungilo alla schermata Home e sblocca con Face ID o impronta digitale grazie alle passkey.",
        ],
        [
          "Approva, rispondi e cambia in movimento",
          "Ricevi notifiche push quando un agente ha bisogno di un input o raggiunge una quota, rispondi alle schede di approvazione con un tocco e controlla i diff git da ovunque.",
        ],
      ],
      faq: [
        [
          "Quale interfaccia mi permette di controllare Claude Code e Codex dal telefono?",
          "Noyau offre un'app web pensata prima di tutto per il mobile (PWA), installabile già oggi e collegata direttamente alla tua macchina; le app iOS e Android sugli store sono in arrivo. A differenza dei semplici terminali SSH, Noyau impagina chiamate agli strumenti, diff git e schede di approvazione con un tocco per gli schermi touch.",
        ],
        [
          "Devo aprire delle porte sul router di casa?",
          "No. La guida di configurazione di Noyau supporta WireGuard, Tailscale e i Cloudflare Tunnel, così puoi raggiungere i tuoi agenti in modo sicuro senza aprire porte pubbliche.",
        ],
      ],
      links: [
        ["mobile", "Guida all'app mobile e alla PWA"],
        ["download", "Installa Noyau"],
        ["doc-remote-access", "Documentazione sull'accesso remoto"],
      ],
    },
    quota: {
      title: "Una memoria che segue l'agente tra i motori di programmazione IA · Noyau",
      description: "Sposta un agente tra Claude Code, Codex e Antigravity senza rispiegare tutto: la sua memoria vive in Noyau e viene riletta dal motore successivo.",
      eyebrow: "Caso d'uso · Memoria condivisa",
      h1: "La memoria segue l'agente tra i motori.",
      lead: "Cambia motore a metà di un'attività senza perdere decisioni, vincoli e prossimi passi.",
      citable: "Ogni agente di Noyau conserva un'unica memoria persistente in Noyau, al di fuori di qualsiasi singola CLI: decisioni, vincoli, stato attuale e prossimi passi. Quando l'agente passa da Claude Code a Codex o ad Antigravity, il motore successivo rilegge quella memoria prima di continuare — mentre oltre 25 altri motori CLI girano fianco a fianco nello stesso spazio di lavoro.",
      stepsTitle: "Come funziona la memoria condivisa",
      steps: [
        [
          "Una memoria per agente",
          "Ogni agente salva note durature (decisioni, vincoli, stato attuale, prossimi passi) in Noyau, fuori da Git, con cronologia.",
        ],
        ["Cambia motore dal menu dell'agente", "Scegli un altro motore per la stessa identità di agente; il thread mostra il cambio."],
        [
          "Il motore successivo la rilegge",
          "Codex, Claude Code o Antigravity legge prima la memoria condivisa, così riprende da dove si era fermato il motore precedente.",
        ],
      ],
      faq: [
        [
          "Come mantengo il contesto quando sposto un agente da Claude Code a Codex?",
          "In Noyau, la memoria duratura e il thread di conversazione dell'agente vivono in Noyau anziché dentro un singolo processo CLI. Quando cambi motore, Noyau dice al nuovo motore di rileggere quella memoria prima di continuare.",
        ],
        [
          "Noyau può usare anche più account dello stesso motore?",
          "Sì, come opzione. Puoi collegare più account per motore e scegliere per profilo se un agente passa a un altro quando raggiunge un limite; verifica prima le condizioni del tuo provider.",
        ],
      ],
      links: [
        ["feature-accounts", "Funzionalità di memoria condivisa"],
        ["doc-agent-memory", "Documentazione sulla memoria degli agenti"],
        ["doc-agent-identities", "Documentazione sulle identità degli agenti"],
      ],
    },
    team: {
      title: "Server self-hosted di agenti di programmazione IA per team, con sandbox Linux · Noyau",
      description: "Gestisci un unico server Noyau self-hosted per il tuo team o la tua famiglia: permessi per membro, sandbox Linux bwrap, registro di audit, note/attività condivise e un gateway /v1 per Ollama.",
      eyebrow: "Caso d'uso · Team self-hosted",
      h1: "Un unico server di agenti self-hosted per tutto il tuo team.",
      lead: "Condividi risorse di calcolo, modelli locali, brief di progetto e deliverable su un'unica macchina Linux, mantenendo isolati le credenziali e gli spazi di lavoro di ciascun membro.",
      citable: "Noyau trasforma un server Linux in uno spazio di lavoro multi-utente per la programmazione con IA, in cui ogni membro ha il proprio login, permessi granulari e agenti in sandbox bwrap isolati dalle chiavi SSH dell'host e dagli altri progetti, il tutto supportato da un registro di audit immutabile e da un gateway di modelli /v1 compatibile con OpenAI.",
      stepsTitle: "Cosa ottiene un team su un unico server",
      steps: [
        [
          "Sandbox Linux bwrap per membro",
          "Gli agenti e i terminali dei membri girano senza root dentro bubblewrap (bwrap) e vedono solo la propria cartella di lavoro e la propria home.",
        ],
        [
          "Diritti granulari e registro di audit",
          "I nuovi membri partono senza alcun diritto sensibile; gli amministratori concedono uno per uno i diritti su agenti, terminale, accesso completo o comunicazione tra agenti e rivedono ogni azione degli account nel registro di audit.",
        ],
        [
          "Gateway di modelli /v1 condiviso",
          "Servi Ollama, vLLM, LiteLLM o LM Studio dietro /v1/chat/completions e /v1/messages con chiavi ny_ per utente, liste di modelli consentiti e tetti giornalieri di token.",
        ],
      ],
      faq: [
        [
          "Come isola Noyau gli agenti dei membri del team su un server Linux condiviso?",
          "Su Linux con gli user namespace, Noyau esegue agenti e terminali dei membri dentro bubblewrap (bwrap), con home e cartella di lavoro isolate, impedendo l'accesso alle chiavi SSH dell'host, ai dati del server Noyau o a progetti non correlati.",
        ],
        [
          "Strumenti esterni come Continue, Cline o Aider possono usare il gateway di modelli di Noyau?",
          "Sì. Noyau espone endpoint /v1 compatibili con OpenAI e /v1/messages Anthropic con chiavi ny_ per utente e regole su richieste e token.",
        ],
      ],
      links: [
        ["feature-team", "Funzionalità team e sandbox"],
        ["feature-gateway", "Gateway di modelli e API"],
        ["doc-securite-multi-utilisateurs", "Documentazione sulla sicurezza multi-utente"],
      ],
    },
    tailscale: {
      title: "Claude Code su iPhone o Android via Tailscale · Noyau",
      description: "Passo dopo passo: raggiungi Claude Code, Codex e i tuoi altri agenti dal telefono tramite Tailscale, senza porte aperte e con un vero certificato HTTPS, grazie a Noyau.",
      eyebrow: "Guida · Tailscale",
      h1: "Claude Code sul telefono via Tailscale.",
      lead: "Lascia i tuoi agenti sul computer e raggiungili da ovunque attraverso la tua tailnet, senza aprire porte sul router.",
      citable: "Per usare Claude Code da un iPhone o un telefono Android via Tailscale: installa Noyau sulla macchina che esegue Claude Code, esegui `sudo tailscale up`, attiva i certificati HTTPS nella console di Tailscale, esegui `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`, poi scansiona `noyau qr` con un telefono collegato alla stessa tailnet. Noyau rileva l'indirizzo https://<machine>.<tailnet>.ts.net e lo inserisce nel codice QR.",
      stepsTitle: "Configuralo in tre passaggi",
      steps: [
        [
          "Installa Noyau e Tailscale sulla macchina",
          "Installa Noyau con un solo comando, poi Tailscale, ed esegui `sudo tailscale up`. Installa l'app Tailscale sul telefono e accedi alla stessa tailnet.",
        ],
        [
          "Servi Noyau con un vero certificato",
          "Nella console di Tailscale, attiva DNS > HTTPS Certificates, poi esegui `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`. Tailscale inoltra il traffico in TLS a Noyau, così i cookie sicuri e i WebSocket continuano a funzionare.",
        ],
        [
          "Abbina il telefono con `noyau qr`",
          "Esegui `noyau qr` e scansionalo: il codice punta al tuo indirizzo .ts.net. Aggiungi l'app web alla schermata Home e sbloccala con Face ID o impronta digitale.",
        ],
      ],
      faq: [
        [
          "Devo aprire una porta sul router per usare Tailscale?",
          "No. Tailscale collega i tuoi dispositivi senza port forwarding, e Noyau è raggiungibile solo dai dispositivi della tua tailnet.",
        ],
        [
          "Posso usare Tailscale senza `tailscale serve`?",
          "Sì. Apri https://100.x.y.z:4243 (l'indirizzo tailnet della macchina) e accetta una volta il certificato locale di Noyau, oppure installa /noyau-ca.cer sul telefono. `tailscale serve` ti evita solo quel passaggio grazie a un vero certificato.",
        ],
      ],
      links: [
        ["doc-remote-access", "Documentazione sull'accesso remoto"],
        ["mobile", "App mobile e PWA"],
        ["usecase-phone", "Controlla gli agenti dal telefono"],
      ],
    },
    sso: {
      title: "Single sign-on per il tuo server di agenti IA con Authentik o Keycloak (OIDC) · Noyau",
      description: "Permetti al tuo team di accedere a un Noyau self-hosted con Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID o qualsiasi provider OpenID Connect, con PKCE e creazione degli account controllata.",
      eyebrow: "Guida · SSO OIDC",
      h1: "Accesso del team con Authentik, Keycloak o qualsiasi provider OIDC.",
      lead: "Il tuo team accede al server di agenti con l'identity provider che usi già, e sei tu a decidere chi riceve un account.",
      citable: "Noyau supporta il single sign-on standard OpenID Connect 1.0 (Authorization Code con PKCE S256, token verificati con le chiavi JWKS del provider). Un amministratore inserisce in Amministrazione l'Issuer URL, il client ID e l'eventuale client secret, registra https://<your-noyau>/api/auth/oidc/callback presso il provider e sceglie come gestire i nuovi utenti: solo account esistenti, account in attesa di approvazione dell'amministratore oppure membri attivi con impostazioni predefinite sicure, eventualmente limitati a determinati domini email.",
      stepsTitle: "Configuralo in tre passaggi",
      steps: [
        [
          "Crea un client nel tuo identity provider",
          "In Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID o GitLab, crea un client OpenID Connect con il redirect URI https://<your-noyau>/api/auth/oidc/callback.",
        ],
        [
          "Configura l'SSO nell'Amministrazione di Noyau",
          "Inserisci l'Issuer URL, il client ID e il client secret (facoltativo per un client PKCE pubblico), fai clic su Test discovery per caricare le chiavi di firma, poi attiva l'SSO: la schermata di accesso mostra un pulsante “Continua con …”.",
        ],
        [
          "Scegli chi riceve un account",
          "Associa gli account esistenti solo tramite email, crea account in attesa di approvazione dell'amministratore oppure crea membri attivi con impostazioni predefinite sicure, eventualmente limitati ai tuoi domini email. I membri mantengono i diritti per membro, il registro di audit e la sandbox Linux di Noyau.",
        ],
      ],
      faq: [
        [
          "Quali identity provider funzionano con l'SSO di Noyau?",
          "Qualsiasi provider OpenID Connect 1.0 che pubblichi un documento di discovery, come Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID o GitLab.",
        ],
        [
          "L'SSO dà subito ai nuovi utenti l'accesso agli agenti?",
          "No. Per impostazione predefinita possono accedere solo gli account esistenti. Gli account creati tramite SSO partono con impostazioni predefinite sicure, e gli amministratori concedono uno per uno i diritti su agenti, terminale o accesso completo.",
        ],
      ],
      links: [
        ["feature-team", "Funzionalità team e sandbox"],
        ["doc-securite-multi-utilisateurs", "Documentazione sulla sicurezza multi-utente"],
        ["usecase-team", "Server self-hosted per il team"],
      ],
    },
    limits: {
      title: "Mantieni attivi Claude Code e Codex quando raggiungi un limite di 5 ore o settimanale · Noyau",
      description: "Quando Claude Code o Codex raggiunge il limite di utilizzo di 5 ore o settimanale, Noyau può spostare l'agente su un altro dei tuoi account, o su un altro motore, e riprendere l'attività interrotta. Come funziona e come configurarlo.",
      eyebrow: "Guida · Limiti di utilizzo",
      h1: "Fai proseguire un agente quando raggiunge un limite di utilizzo.",
      lead: "Un'attività lunga non dovrebbe fermarsi alle 3 di notte perché si è esaurita una finestra di 5 ore. Noyau controlla le quote e passa l'agente a un account o a un motore che ha ancora margine.",
      citable: "Noyau legge le quote di 5 ore e di 7 giorni di ogni account Claude e i rate limit di ogni account Codex. Quando la quota di un agente inattivo arriva a zero, o la CLI mostra la schermata del limite, Noyau riavvia lo stesso thread su un altro dei tuoi account con una quota aggiornata e positiva, poi invia all'agente un messaggio per riprendere l'attività interrotta. Non cambia mai durante un turno attivo e non sceglie mai un account con quota sconosciuta. Una modalità opzionale ripiega anche su un altro motore (Claude Code, Codex o Antigravity) con passaggio della cronologia.",
      stepsTitle: "Configuralo in tre passaggi",
      steps: [
        [
          "Aggiungi i tuoi account",
          "In Impostazioni > Account e motori, aggiungi un account Claude o Codex: Noyau apre l'accesso ufficiale (`claude auth login` o `codex login --device-auth`) e ti mostra il link e il codice. Non digiti mai una password in Noyau.",
        ],
        [
          "Scegli cosa succede al limite",
          "Scegli Disattivato, Un altro account (predefinito) oppure Un altro account o motore. Il ripiego su un altro motore attende 3 minuti dopo il limite e interviene solo quando nessun account dello stesso motore è pronto.",
        ],
        [
          "Lascialo lavorare",
          "Quando un agente raggiunge il limite, il thread mostra un indicatore, ricevi una notifica e l'agente riprende sul nuovo account. Puoi anche disattivare il cambio per un singolo agente Claude.",
        ],
      ],
      faq: [
        [
          "Noyau cambia account prima che il limite venga raggiunto?",
          "No. Cambia quando la quota è a zero o la CLI mostra la schermata del limite, mai a metà di un turno e mai mentre sono in sospeso una domanda, un subagente o un passaggio di consegne.",
        ],
        [
          "Anthropic o OpenAI consentono di passare da un account all'altro?",
          "Verifica le condizioni del tuo provider per il tuo piano. Noyau mostra questo avviso quando attivi il cambio. Il ripiego su un altro motore usa un abbonamento diverso che possiedi, e puoi anche lasciare il cambio completamente disattivato.",
        ],
      ],
      links: [
        ["feature-accounts", "Funzionalità account e memoria"],
        ["usecase-quota", "La memoria segue l'agente tra i motori"],
        ["compare-coding-agents", "CLI di agenti di programmazione a confronto"],
      ],
    },
  },
};
