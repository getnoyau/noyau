// Localized 3-profile audience cards ("Developer · Builder · Team") for the homepage.

export const AUDIENCES_COPY = {
  en: {
    eyebrow: "Built for how you actually work",
    title: "One workspace, three clear ways to use it.",
    lead: "Noyau stays calm on project work and reveals deep Git and terminal tools only when a project has a repository.",
    cards: [
      {
        badge: "Developer",
        title: "Keep coding agents moving across engines",
        text: "Run Claude Code, Codex, Gemini CLI and 25+ engines side by side in persistent tmux sessions with Git worktrees and diffs.",
        points: [
          "Switch Claude Code ↔ Codex without re-explaining your repo",
          "Review diffs, branches and terminal output in one clean view",
          "Approve runs and reply from your phone when away from desk",
        ],
        cta: "Explore coding workflows",
        route: "usecase-quota",
      },
      {
        badge: "Builder & Founder",
        title: "Run an AI team across every project deliverable",
        text: "Move beyond code-only IDEs: combine autonomous agents with Markdown notes, Kanban boards, Playbooks and shared files.",
        points: [
          "Git tools stay out of the way on non-code projects",
          "Split view on demand: agent + files, notes or Kanban side by side",
          "Scheduled Playbooks with a human review queue before shipping",
        ],
        cta: "Try the interactive demo",
        demo: true,
      },
      {
        badge: "Team & Agency",
        title: "One self-hosted server, isolated per member",
        text: "Give your team shared AI infrastructure without handing everyone root access or paying per-seat cloud markups.",
        points: [
          "Multi-user accounts, granular project shares & audit log",
          "Standard OIDC SSO (Authentik, Keycloak, Google, Okta, Entra) + Passkeys",
          "Linux bwrap + Landlock sandbox for members & built-in /v1 gateway",
        ],
        cta: "See team architecture",
        route: "usecase-team",
      },
    ],
  },
  fr: {
    eyebrow: "Pensé pour votre façon de travailler",
    title: "Un seul espace, trois usages bien distincts.",
    lead: "Noyau reste calme sur vos projets et n'affiche les outils Git et terminal que lorsqu'un projet contient un dépôt.",
    cards: [
      {
        badge: "Développeur",
        title: "Faites avancer vos agents de code sans coupure",
        text: "Faites tourner Claude Code, Codex, Gemini CLI et 25+ moteurs côte à côte dans des sessions tmux persistantes avec worktrees et diffs.",
        points: [
          "Passez de Claude Code à Codex sans tout réexpliquer",
          "Relisez diffs, branches et terminal dans une interface sobre",
          "Validez une action ou répondez depuis votre téléphone",
        ],
        cta: "Voir la continuité mémoire",
        route: "usecase-quota",
      },
      {
        badge: "Builder & Fondateur",
        title: "Pilotez une équipe d'agents sur tous vos livrables",
        text: "Plus qu'un IDE : réunissez agents autonomes, notes Markdown, Kanban, Playbooks et fichiers partagés sur votre machine.",
        points: [
          "Les outils dev s'effacent sur les projets hors code",
          "Vue Split à la demande : agent + fichiers, notes ou tâches",
          "Playbooks planifiés avec file de validation humaine",
        ],
        cta: "Essayer la démo en direct",
        demo: true,
      },
      {
        badge: "Équipe & Agence",
        title: "Un seul serveur auto-hébergé, isolé par membre",
        text: "Offrez une infrastructure IA partagée à votre équipe sans ouvrir la machine en grand ni payer un SaaS au siège.",
        points: [
          "Multi-utilisateurs, partages par projet et journal d'audit",
          "SSO OIDC standard (Authentik, Keycloak, Google, Okta, Entra) + Passkeys",
          "Bac à sable Linux bwrap + Landlock pour les membres et passerelle /v1",
        ],
        cta: "Voir le déploiement équipe",
        route: "usecase-team",
      },
    ],
  },
  es: {
    eyebrow: "Diseñado para tu forma real de trabajar",
    title: "Un solo espacio, tres formas claras de usarlo.",
    lead: "Noyau mantiene la calma en tus proyectos y solo muestra herramientas Git y terminal cuando hay un repositorio.",
    cards: [
      {
        badge: "Desarrollador",
        title: "Mantén tus agentes de código en marcha",
        text: "Ejecuta Claude Code, Codex, Gemini CLI y 25+ motores en sesiones tmux persistentes con worktrees y diffs.",
        points: [
          "Cambia entre Claude Code y Codex sin volver a explicar el proyecto",
          "Revisa diffs, ramas y terminal en una interfaz limpia",
          "Aprueba ejecuciones y responde desde el teléfono",
        ],
        cta: "Ver memoria compartida",
        route: "usecase-quota",
      },
      {
        badge: "Builder y Fundador",
        title: "Dirige un equipo de IA en cada entregable",
        text: "Más allá de un IDE: combina agentes autónomos con notas Markdown, Kanban, Playbooks y archivos compartidos.",
        points: [
          "Las herramientas dev se ocultan en proyectos sin código",
          "Vista dividida bajo demanda: agente + archivos, notas o tareas",
          "Playbooks programados con cola de revisión humana",
        ],
        cta: "Probar la demo en vivo",
        demo: true,
      },
      {
        badge: "Equipo y Agencia",
        title: "Un servidor autoalojado, aislado por miembro",
        text: "Comparte infraestructura de IA con tu equipo sin dar acceso total a la máquina ni pagar márgenes por asiento.",
        points: [
          "Multiusuario, permisos por proyecto y registro de auditoría",
          "SSO OIDC estándar (Authentik, Keycloak, Google, Okta, Entra) + Passkeys",
          "Aislamiento Linux bwrap + Landlock y pasarela /v1 integrada",
        ],
        cta: "Ver arquitectura de equipo",
        route: "usecase-team",
      },
    ],
  },
  de: {
    eyebrow: "Gemacht für echte Arbeitsabläufe",
    title: "Ein Arbeitsbereich, drei klare Einsatzprofile.",
    lead: "Noyau bleibt bei Projekten ruhig und blendet Git- und Terminal-Werkzeuge nur ein, wenn ein Repository vorhanden ist.",
    cards: [
      {
        badge: "Entwickler",
        title: "Coding-Agenten ohne Unterbrechung steuern",
        text: "Betreibe Claude Code, Codex, Gemini CLI und 25+ Engines nebeneinander in persistenten tmux-Sitzungen mit Worktrees und Diffs.",
        points: [
          "Zwischen Claude Code und Codex wechseln, ohne alles neu zu erklären",
          "Diffs, Branches und Terminal in einer klaren Oberfläche prüfen",
          "Läufe unterwegs direkt vom Smartphone freigeben",
        ],
        cta: "Speicher-Kontinuität ansehen",
        route: "usecase-quota",
      },
      {
        badge: "Builder & Gründer",
        title: "Ein KI-Team für alle Projektergebnisse",
        text: "Mehr als eine IDE: vereine autonome Agenten mit Markdown-Notizen, Kanban, Playbooks und geteilten Dateien.",
        points: [
          "Dev-Werkzeuge bleiben bei Nicht-Code-Projekten ausgeblendet",
          "Split-Ansicht nach Bedarf: Agent + Dateien, Notizen oder Aufgaben",
          "Geplante Playbooks mit menschlicher Freigabe-Warteschlange",
        ],
        cta: "Live-Demo ausprobieren",
        demo: true,
      },
      {
        badge: "Team & Agentur",
        title: "Ein selbst gehosteter Server, pro Mitglied isoliert",
        text: "Teile KI-Infrastruktur im Team, ohne allen Vollzugriff auf den Rechner zu geben oder Cloud-Aufschläge zu zahlen.",
        points: [
          "Mehrbenutzerkonten, Projektfreigaben und Audit-Protokoll",
          "Standard-OIDC-SSO (Authentik, Keycloak, Google, Okta, Entra) + Passkeys",
          "Linux-bwrap- & Landlock-Sandbox für Mitglieder und /v1-Gateway",
        ],
        cta: "Team-Architektur ansehen",
        route: "usecase-team",
      },
    ],
  },
};
