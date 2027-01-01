// SPDX-License-Identifier: AGPL-3.0-only
// Fake data for demo mode (screenshots, README video). No real names: projects Atlas, Orbit, Helix, Lumen.
import { demoEnglish, inEnglish } from "./demo-english.js";
import { localDay } from "../../../../packages/shared/local-day.js";

const MIN = 60000;

const demoLogo = (bg, fg, svgBody) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${bg}"/><g fill="none" stroke="${fg}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${svgBody}</g></svg>`)}`;

// Neutral stand-in for a profile photo: a soft landscape, no face, nothing that could be a real person.
export const DEMO_AVATAR = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6c38b"/><stop offset="1" stop-color="#e07a5f"/></linearGradient></defs><rect width="128" height="128" fill="url(#s)"/><circle cx="84" cy="50" r="16" fill="#fff3d6"/><path d="M0 92 34 62l24 20 22-16 48 34v28H0z" fill="#3d405b"/><path d="M0 108 40 84l30 18 22-10 36 18v18H0z" fill="#2b2d42"/></svg>')}`;

// ?persona=builder|team shows the plain-language board and missions a non-developer profile gets.
function demoPersona() {
  const persona = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("persona");
  return persona ? { appearance: { persona } } : {};
}

export function demoData(now = Date.now()) {
  const ago = (minutes) => new Date(now - minutes * MIN).toISOString();
  const at = (minutes) => now - minutes * MIN;
  const profile = { id: "demo", name: "Alex", theme: "noyau", primary: true, role: "admin", hasPassword: false, avatarUrl: DEMO_AVATAR, homeWidgets: { weather: true, sensors: true, resources: true }, ...demoPersona() };
  const projects = [
    { id: "atlas", name: "Atlas", description: "Application mobile de réservation", rootPath: "~/code/atlas", canEdit: true, ownStopHook: true, nativeAutoMode: false, color: "violet", logoUrl: demoLogo("#231c3d", "#b79cff", '<path d="M18 46 32 16l14 30M23 36h18"/>') },
    { id: "orbit", name: "Orbit", description: "Site et tableau de bord SaaS", rootPath: "~/code/orbit", canEdit: true, color: "blue", logoUrl: demoLogo("#152538", "#6fb8ff", '<circle cx="32" cy="32" r="10"/><ellipse cx="32" cy="32" rx="22" ry="9" transform="rotate(-25 32 32)"/>') },
    { id: "helix", name: "Helix", description: "Pipeline de données et API", rootPath: "~/code/helix", canEdit: true, color: "emerald", logoUrl: demoLogo("#132a20", "#5ee6a0", '<path d="M20 18c16 0 8 28 24 28M44 18c-16 0-8 28-24 28"/>') },
    { id: "lumen", name: "Lumen", description: "Marketing et contenus", rootPath: "~/code/lumen", canEdit: true, color: "amber", logoUrl: demoLogo("#2e2412", "#ffd166", '<circle cx="32" cy="32" r="9"/><path d="M32 14v5M32 45v5M14 32h5M45 32h5M19 19l4 4M41 41l4 4M45 19l-4 4M23 41l-4 4"/>') },
  ];
  const byId = Object.fromEntries(projects.map((project) => [project.id, project]));
  const agent = (id, name, projectId, assistant, state, label, minutes, extra = {}) => ({
    id: `demo-${id}`, name, assistant, projectId, project: projectId ? { name: byId[projectId].name, logoUrl: byId[projectId].logoUrl } : null, logoUrl: projectId ? byId[projectId].logoUrl : null, managed: true, canEdit: true,
    agentStatus: { state, label, ...(state === "working" ? { since: ago(minutes) } : {}) }, activityAt: ago(minutes), createdAt: ago(minutes + 900), description: extra.description || "",
    usage: { contextPercent: 38 + ((name.length * 7) % 55) }, ...extra,
  });
  const sessions = [
    agent("noyau", "Noyau", null, "claude", "available", "Disponible", 900, { core: true, description: "Pilote tout ton espace : agents, projets, plugins et modules" }),
    agent("atlas-checkout", "Paiement en un geste", "atlas", "claude", "working", "Travaille", 1, { description: "Apple Pay et Google Pay dans le tunnel de réservation", favorite: true }),
    agent("atlas-tests", "Tests de bout en bout", "atlas", "codex", "waiting", "Waiting for you", 3, { description: "Couvrir l'annulation et le remboursement" }),
    agent("atlas-a11y", "Accessibilité", "atlas", "gemini", "available", "Disponible", 48, { creatorId: "demo-atlas-checkout", description: "Contraste, lecteur d'écran, tailles tactiles" }),
    agent("orbit-billing", "Facturation Stripe", "orbit", "claude", "working", "Travaille", 6, { description: "Plans annuels, avoirs et factures PDF" }),
    agent("orbit-perf", "Performance", "orbit", "codex", "limited", "Limite atteinte", 140, { description: "Temps de chargement du tableau de bord" }),
    agent("helix-ingest", "Ingestion temps réel", "helix", "claude", "available", "Disponible", 22, { description: "Kafka vers Postgres, reprise sur erreur" }),
    agent("helix-api", "API publique v2", "helix", "codex", "working", "Travaille", 9, { creatorId: "demo-helix-ingest", description: "Pagination, limites de débit, documentation" }),
    agent("lumen-blog", "Articles de lancement", "lumen", "claude", "available", "Disponible", 260, { favorite: true, threadRank: 1 }),
    agent("lumen-newsletter", "Newsletter de mars", "lumen", "gemini", "available", "Disponible", 30, { snoozedUntil: ago(-14 * 60), snoozedAt: ago(30) }),
    agent("orbit-seo", "Audit SEO", "orbit", "claude", "available", "Disponible", 1500, { settledAt: ago(400), settledBy: "founder" }),
    agent("scratch-idee", "Idée d'extension navigateur", null, "codex", "available", "Disponible", 70, { scratch: true, cwd: "~/.noyau/scratch/browser-extension" }),
    agent("shell", "Terminal", null, "shell", "available", "Disponible", 600),
  ];
  const conversations = {
    "demo-atlas-checkout": [
      { direction: "in", kind: "founder", text: "Ajoute Apple Pay et Google Pay au tunnel de réservation. Garde le paiement par carte en secours.", at: at(42) },
      { direction: "out", kind: "reply", text: "Je commence par l'état actuel du tunnel.\n\n- `CheckoutScreen.tsx` appelle directement l'API carte\n- aucun service de paiement abstrait\n\nJe propose d'introduire un `PaymentSheet` commun, puis de brancher les deux portefeuilles dessus.", at: at(40) },
      { direction: "in", kind: "founder", text: "Ok, vas-y. Pense au mode sombre.", at: at(35) },
      { direction: "out", kind: "reply", text: "**Fait :**\n\n1. `PaymentSheet` avec trois méthodes : Apple Pay, Google Pay, carte\n2. Bouton natif selon la plateforme, carte en repli\n3. Thème sombre testé sur iPhone 15 et Pixel 8\n\nTests : 48 réussis, 0 échec. Je prépare la capture du parcours.", at: at(1) },
    ],
    "demo-atlas-tests": [
      { direction: "in", kind: "founder", text: "Écris les tests de bout en bout pour l'annulation d'une réservation.", at: at(30) },
      { direction: "out", kind: "reply", text: "Trois scénarios couverts : annulation gratuite, annulation tardive avec frais, remboursement partiel.\n\nQuestion : l'annulation tardive doit-elle rembourser les frais de service ?", at: at(3) },
    ],
    "demo-orbit-billing": [
      { direction: "in", kind: "founder", text: "Passe les plans annuels en facturation Stripe, avec avoir au prorata.", at: at(80) },
      { direction: "out", kind: "reply", text: "Migration prête. Les abonnements mensuels existants restent intacts ; le passage à l'annuel crée un avoir au prorata.\n\n| Plan | Mensuel | Annuel |\n|---|---|---|\n| Équipe | 29 € | 290 € |\n| Pro | 79 € | 790 € |\n\nJe génère maintenant les factures PDF.", at: at(6) },
    ],
    "demo-helix-api": [
      { direction: "in", kind: "founder", text: "Ajoute la pagination par curseur à l'API v2 et documente-la.", at: at(55) },
      { direction: "out", kind: "reply", text: "Pagination par curseur ajoutée sur `/v2/events` et `/v2/sources`. Je rédige la page de documentation avec des exemples `curl`.", at: at(9) },
    ],
  };
  const call = (id, kind, title, minutes, extra = {}) => ({ id: `demo-tool-${id}`, kind, title, status: "ok", at: at(minutes), endedAt: at(minutes) + 2400, ...extra });
  const conversationTools = {
    "demo-atlas-checkout": [
      call(1, "read", "CheckoutScreen.tsx", 41.6), call(2, "search", "ApplePay", 41.4), call(3, "read", "payment.ts", 41.2),
      call(4, "edit", "PaymentSheet.tsx", 30, { changes: [{ path: "src/PaymentSheet.tsx", added: 18, removed: 2 }] }),
      call(5, "edit", "CheckoutScreen.tsx", 20, { changes: [{ path: "src/CheckoutScreen.tsx", added: 5, removed: 6 }] }),
      call(6, "command", "npm test", 8, { exitCode: 0 }),
    ],
  };
  const inbox = [
    { sessionId: "demo-atlas-tests", kind: "prompt", text: "L'annulation tardive doit-elle rembourser les frais de service ?", at: ago(3) },
    { sessionId: "demo-orbit-perf", kind: "limit", text: "Limite d'usage atteinte, reprise à 14 h", at: ago(140) },
    { sessionId: "demo-atlas-checkout", kind: "reply", text: "Paiement en un geste : 48 tests réussis.", at: ago(1) },
  ];
  const todo = (id, text, status, projectId, minutes, extra = {}) => ({ id: `demo-todo-${id}`, text, status, projectId, createdAt: ago(minutes), updatedAt: ago(minutes), comments: [], ...extra });
  // Tasks tied to agents, branches and PRs: the board shows git tracking and the Missions view follows them.
  const link = (sessionId) => ({ sessionId, sessionName: sessions.find((entry) => entry.id === sessionId)?.name });
  // Second-model review verdict shown on the card and in the task drawer.
  const review = (state, round, reviewer, head, counts, summary, mergeBlocked) => ({ state, mode: "required", round, maxRounds: 3, reviewer, head, counts, summary, mergeBlocked, at: ago(round === 1 ? 2 : 15) });
  const comment = (text, minutes) => ({ id: `demo-c-${minutes}`, text, author: "Noyau", kind: "agent", createdAt: ago(minutes) });
  // Start and due dates around today, in days, so the timeline and the calendar open filled.
  const day = (offset) => {
    const date = new Date(now);
    date.setDate(date.getDate() + offset);
    return localDay(date);
  };
  const span = (start, end) => ({ startDate: day(start), dueDate: day(end) });
  const todos = [
    todo("1", "Valider le parcours Apple Pay sur iPhone", "review", "atlas", 20, { ...span(-12, 2), ...link("demo-atlas-checkout"), key: "ATL-12", type: "feature", priority: "high", branch: "ATL-12-apple-pay", pr: { number: 214, state: "OPEN", url: "https://example.com/atlas/pull/214", provider: "github" },
      comments: [comment("PR #214 liée.", 8), comment("Fin de tour : 6 files changed · branch ATL-12-apple-pay.", 12)], activityAt: ago(1) }),
    todo("2", "Relire la grille tarifaire annuelle", "todo", "orbit", 70, span(4, 9)),
    todo("3", "Publier la doc de l'API v2", "doing", "helix", 120, { ...span(-8, 5), ...link("demo-helix-api"), key: "HLX-7", type: "chore", branch: "HLX-7-cursor-docs", activityAt: ago(9) }),
    todo("4", "Article : « Pourquoi nous avons réécrit Helix »", "todo", "lumen", 400, { priority: "low" }),
    todo("5", "Corriger le contraste des boutons secondaires", "done", "atlas", 900, { ...span(-18, -1), completedAt: ago(300), ...link("demo-atlas-a11y"), key: "ATL-9", type: "bug", branch: "ATL-9-contrast", pr: { number: 201, state: "MERGED", url: "https://example.com/atlas/pull/201", provider: "github" }, commit: "9f2c4e1" }),
    todo("6", "Passer les plans annuels sur Stripe", "doing", "orbit", 180, { ...span(-5, 12), ...link("demo-orbit-billing"), key: "ORB-31", type: "feature", priority: "high", branch: "ORB-31-annual-plans", pr: { number: 88, state: "DRAFT", url: "https://example.com/orbit/pull/88", provider: "github" }, activityAt: ago(6) }),
    todo("7", "Tests de bout en bout de l'annulation", "review", "atlas", 240, { ...span(-4, 1), ...link("demo-atlas-tests"), key: "ATL-14", type: "chore", branch: "ATL-14-cancel-e2e", pr: { number: 219, state: "OPEN", url: "https://example.com/atlas/pull/219", provider: "github" }, activityAt: ago(3),
      aiReview: review("changes", 1, { engine: "codex", model: "gpt-5.5" }, "4f2a9c1", { blocker: 1, major: 1, minor: 1, nit: 0 }, "Un remboursement peut être débité deux fois quand le prestataire de paiement dépasse le délai.", true) }),
    todo("8", "Paiement en trois fois", "doing", "atlas", 50, { ...span(-3, 10), key: "ATL-15", type: "feature", priority: "medium", branch: "ATL-15-split-payment", activityAt: ago(4) }),
    todo("9", "Panier disponible hors ligne", "todo", "atlas", 600, { ...span(7, 20), key: "ATL-16", type: "feature", priority: "medium" }),
    todo("10", "Retour arrière qui ferme l'app sur Android", "todo", "atlas", 300, { key: "ATL-17", type: "bug", priority: "high" }),
  ];
  todos[0].aiReview = review("approved", 2, { engine: "claude", model: "sonnet" }, "9c0d1e2", { blocker: 0, major: 0, minor: 0, nit: 1 }, "Le parcours est sûr et couvert par les tests.", false);
  for (const item of inbox) { const session = sessions.find((entry) => entry.id === item.sessionId); Object.assign(item, { name: session.name, projectId: session.projectId }); }
  const later = (minutes) => new Date(now + minutes * MIN).toISOString();
  const quotas = {
    codex: { windows: [{ label: "5 h", windowMinutes: 300, remainingPercent: 72, resetsAt: later(140) }, { label: "7 j", windowMinutes: 10080, remainingPercent: 58, resetsAt: later(4000) }],
      limitResets: { left: 1, grants: [{ id: "demo-codex-reset", label: "Full reset (Weekly + 5 hr)", description: "", usableNow: true, left: 1, endsAt: later(30 * 24 * 60) }] } },
    claude: { fiveHour: { remainingPercent: 64, resetsAt: later(95) }, sevenDay: { remainingPercent: 81, resetsAt: later(5200) } },
    antigravity: { windows: [{ label: "5 h", windowMinutes: 300, remainingPercent: 90, resetsAt: later(200) }] },
  };
  // One folder per project, like the real Obsidian file: the Todo view groups by folder.
  const todoFolders = projects.map((project) => ({ id: `demo-folder-${project.id}`, name: project.name, projectId: project.id, parentId: null }));
  // Fake machine: plausible temperature and resources, nothing measured.
  const hardware = { cpuTemp: 54, state: "normal", alertLabel: "Température normale" };
  const proc = (id, name, cpuPercent, rssMb) => ({ id, name, pid: 4000 + id.length * 17, processes: 3, cpuPercent, rssMb, swapMb: 0 });
  const resources = {
    cpu: { percent: 23, loadAvg: [1.4, 1.2, 1.1], cores: 16 },
    memory: { percent: 46, usedMb: 14800, totalMb: 32000, availableMb: 17200, swapTotalMb: 0, swapUsedMb: 0, swapPercent: 0 },
    disk: { percent: 58, usedKb: 541e6, totalKb: 933e6, availableKb: 392e6 },
    gpus: [], hints: [], processCount: 412,
    topCpu: [proc("node", "node", 18, 820), proc("postgres", "postgres", 6, 410)],
    topMemory: [{ ...proc("tests", "com.apple.Virtualization.VirtualMachine", 4, 2400), kind: "vm", vmName: "tests" }, proc("node", "node", 18, 820), proc("postgres", "postgres", 6, 410)],
    topSwap: [], agents: [],
    consumers: [
      { id: "app:Firefox", kind: "app", name: "Firefox", rssMb: 5300, processes: 24 },
      { id: "agents:", kind: "agents", name: null, rssMb: 3100, processes: 18 },
      { id: "vm:1", kind: "vm", name: "tests", rssMb: 2400, processes: 1 },
    ],
    memoryHistory: Array.from({ length: 61 }, (_, index) => ({ at: Date.now() - (60 - index) * 60_000, percent: Math.round(43 + 6 * Math.sin(index / 7) + (index > 30 && index < 42 ? 9 : 0)) })),
    timestamp: Date.now(),
  };
  const english = demoEnglish();
  const data = { profile, projects, sessions, conversations, conversationTools, inbox, todos, todoFolders, quotas, hardware, resources };
  return { ...(english ? inEnglish(data) : data), map: (projectId) => { const map = demoMap(projectId, projects, sessions); return english ? inEnglish(map) : map; } };
}

// Map of a fake project: project agents, services, timers and APIs (same shape as apps/server/agent-map.js).
function demoMap(projectId, projects, sessions) {
  const project = projects.find((entry) => entry.id === projectId) || projects[0];
  const iso = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  const nodes = [{ id: "founder", type: "founder", label: "Fondateur", zone: "agents", status: "ok", activity: 6, meta: {} }];
  const links = [];
  const link = (source, target, kind, count = 1, minutes = 10) => links.push({ id: `${source}>${target}>${kind}`, source, target, kind, count, lastAt: iso(minutes), label: null });
  const agents = sessions.filter((session) => session.projectId === project.id);
  for (const session of agents) {
    const state = session.agentStatus?.state;
    nodes.push({ id: `agent:${session.id}`, type: "agent", label: session.name, zone: "agents", status: state === "working" ? "run" : "ok", activity: 3, sessionId: session.id,
      meta: { assistant: session.assistant, state, what: session.description || null, cost: "subscription", canMessage: true } });
    link("founder", `agent:${session.id}`, "founder", 4);
  }
  for (let index = 1; index < agents.length; index++) link(`agent:${agents[0].id}`, `agent:${agents[index].id}`, "message", 2, 20 + index * 7);
  const infra = [
    ["service", "api", "API de réservation", "prod", { host: "prod-1", what: "Réservations, paiements et annulations" }],
    ["service", "worker", "File d'envoi des e-mails", "prod", { host: "prod-1", what: "Confirmations et rappels" }],
    ["service", "db", "Base Postgres", "infra", { host: "ce PC", what: "Réservations et comptes clients" }],
    ["timer", "backup", "Sauvegarde nocturne", "infra", { scheduleText: "chaque nuit à 03:00", host: "nas" }],
    ["timer", "certs", "Renouvellement des certificats", "infra", { scheduleText: "chaque lundi à 04:00", host: "prod-1" }],
    ["cron", "report", "Rapport hebdomadaire", "infra", { scheduleText: "lundi 08:00", host: "prod-1" }],
    ["module", "site", "Site vitrine", "diffusion", { environment: "production", host: "vercel" }],
    ["module", "ops", "Exploitation", "prod", { host: "prod-1", what: "Démarre, arrête et surveille les services de production" }],
  ];
  for (const [type, id, label, zone, meta] of infra) nodes.push({ id: `ext:${id}`, type, label, zone, status: "ok", activity: 1, meta });
  const apis = [["stripe", "Stripe", "payant à l'usage"], ["postmark", "Postmark", "abonnement"], ["s3", "Stockage S3", "payant à l'usage"]];
  for (const [id, label, costLabel] of apis) nodes.push({ id: `api:${id}`, type: "api", label, zone: "external", status: "ok", activity: 1, meta: { costLabel, cost: "paid", lifecycle: "actif" } });
  link("ext:api", "api:stripe", "calls", 12); link("ext:worker", "api:postmark", "calls", 8); link("ext:backup", "api:s3", "calls", 1);
  link("ext:report", "ext:worker", "calls", 1); link("ext:site", "ext:api", "calls", 5); link("ext:api", "ext:db", "calls", 30); link("ext:worker", "ext:db", "calls", 6);
  // Like the real product: a module drives its systemd units; an agent is never linked to a service.
  link("ext:ops", "ext:api", "controls", 1); link("ext:ops", "ext:worker", "controls", 1, 50);
  return {
    generatedAt: new Date().toISOString(), scan: null, project: { id: project.id, name: project.name }, window: "24h",
    zones: ["agents", "diffusion", "prod", "infra", "external"], nodes, links,
    kpis: { agents: agents.length, working: agents.filter((session) => session.agentStatus?.state === "working").length, services: nodes.filter((node) => ["service", "timer", "cron"].includes(node.type)).length, errors: 0, nextRun: { at: iso(-180), label: "Sauvegarde nocturne" }, messages: links.filter((item) => item.kind === "message" || item.kind === "founder").reduce((sum, item) => sum + item.count, 0) },
    chats: [],
  };
}
