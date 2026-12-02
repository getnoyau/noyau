// SPDX-License-Identifier: AGPL-3.0-only
// Registre déclaratif des moteurs lancés dans tmux. Ajouter un moteur = ajouter une entrée.
// Inspiré des pages fournisseurs de T3 Code (MIT, T3 Tools Inc.) ; rien n'en est copié.
// Les trois moteurs historiques (claude, codex, antigravity) gardent leur lancement dédié dans tmux.js :
// leur entrée ici ne sert qu'à l'affichage et à la détection.
//
// Gabarits d'arguments : "{model}", "{prompt}", "{session}" sont remplacés au lancement, jamais passés à un shell.
// capabilities : uniquement ce que la CLI fait vraiment ; une capacité absente masque l'option dans l'interface.
// plan (facultatif) : où lire l'offre de l'abonnement pour son badge, sans requête de plus (contrat dans subscription-plan.js).
//   { file: ".outil/auth.json", field: "account.plan" } ou { status: /plan:\s*(?<plan>[\w -]+)/i } sur la sortie de login.status.

export const BUILTIN_ENGINES = ["claude", "codex", "antigravity"];

export const ENGINE_REGISTRY = [
  { id: "claude", label: "Claude Code", glyph: "A", color: "orange", builtin: true, vendor: "Anthropic" },
  { id: "codex", label: "Codex", glyph: "C", color: "green", builtin: true, vendor: "OpenAI" },
  { id: "antigravity", label: "Antigravity", glyph: "G", color: "violet", builtin: true, vendor: "Google" },
  {
    id: "opencode",
    docs: "https://opencode.ai/docs/",
    label: "OpenCode",
    glyph: "O",
    color: "slate",
    vendor: "SST",
    binaries: ["opencode"],
    searchDirs: [".opencode/bin"],
    install: { npm: "opencode-ai" },
    update: { args: ["upgrade"] },
    login: { command: "opencode auth login", files: [".local/share/opencode/auth.json"], env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"] },
    launch: { model: ["--model", "{model}"], prompt: ["--prompt", "{prompt}"], continue: ["--continue"], resume: ["--session", "{session}"] },
    models: { args: ["models"], parse: "lines", requiresLogin: false },
    capabilities: { models: true, resume: "latest-in-folder", yolo: false, prompt: true },
    note: "Permissions réglées dans opencode.json : pas de mode « toutes permissions » en ligne de commande.",
  },
  {
    id: "cursor",
    docs: "https://cursor.com/cli",
    label: "Cursor",
    glyph: "Cu",
    color: "slate",
    vendor: "Cursor",
    binaries: ["cursor-agent", "agent"],
    searchDirs: [".local/bin"],
    install: { script: "curl https://cursor.com/install -fsS | bash" },
    update: { args: ["update"] },
    login: { command: "cursor-agent login", status: { args: ["status"], connected: /logged in/i, disconnected: /not logged in|login required/i }, env: ["CURSOR_API_KEY"] },
    launch: { model: ["--model", "{model}"], yolo: ["--force"], prompt: ["{prompt}"], continue: ["resume"], resume: ["--resume", "{session}"] },
    models: { args: ["models"], parse: "lines", requiresLogin: true },
    capabilities: { models: true, resume: "latest-in-folder", yolo: true, prompt: true },
  },
  {
    id: "grok",
    docs: "https://docs.x.ai",
    label: "Grok Build",
    glyph: "X",
    color: "slate",
    vendor: "xAI",
    binaries: ["grok"],
    searchDirs: [".grok/bin"],
    install: { npm: "@xai-official/grok" },
    update: { args: ["update"] },
    // `grok models` sort toujours en code 0 : seul le texte dit si la session est ouverte.
    login: { command: "grok login --device-auth", status: { args: ["models"], connected: /you are logged in/i, disconnected: /not authenticated|not logged in/i }, env: ["XAI_API_KEY"] },
    launch: { model: ["--model", "{model}"] },
    models: { args: ["models"], parse: "bullets", requiresLogin: false },
    capabilities: { models: true, resume: false, yolo: false, prompt: false },
    note: "Le premier message est tapé dans le terminal une fois Grok prêt.",
  },
  {
    id: "kiro",
    docs: "https://kiro.dev/docs/cli/",
    label: "Kiro CLI",
    glyph: "K",
    color: "violet",
    vendor: "AWS",
    binaries: ["kiro-cli"],
    searchDirs: [".local/bin"],
    install: { script: "curl -fsSL https://cli.kiro.dev/install | bash" },
    update: { script: "curl -fsSL https://cli.kiro.dev/install | bash" },
    login: { command: "kiro-cli login --use-device-flow", status: { args: ["whoami"], connected: /\S+@\S+|logged in|builder id|identity center/i, disconnected: /not logged in|log in first/i }, env: ["KIRO_API_KEY"] },
    launch: { base: ["chat"], model: ["--model", "{model}"], yolo: ["--trust-all-tools"], prompt: ["{prompt}"], continue: ["--resume"] },
    // Sans connexion, --list-models ouvre une connexion navigateur : jamais lancé avant whoami.
    models: { args: ["chat", "--list-models", "--format", "json"], parse: "json", requiresLogin: true },
    capabilities: { models: true, resume: "latest-in-folder", yolo: true, prompt: true },
  },
  {
    id: "gemini",
    docs: "https://github.com/google-gemini/gemini-cli",
    label: "Gemini CLI",
    glyph: "Ge",
    color: "blue",
    vendor: "Google",
    binaries: ["gemini"],
    install: { npm: "@google/gemini-cli" },
    update: { npm: "@google/gemini-cli" },
    login: { command: "gemini", files: [".gemini/oauth_creds.json"], env: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] },
    launch: { model: ["--model", "{model}"], yolo: ["--yolo"], prompt: ["--prompt-interactive", "{prompt}"], continue: ["--resume", "latest"] },
    models: { static: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite"] },
    capabilities: { models: true, resume: "latest-in-folder", yolo: true, prompt: true },
    note: "Gemini CLI ne liste pas ses modèles : liste courante intégrée, modèle libre accepté.",
  },
  {
    id: "copilot",
    docs: "https://docs.github.com/copilot/how-tos/use-copilot-agents/use-copilot-cli",
    label: "GitHub Copilot CLI",
    glyph: "GH",
    color: "slate",
    vendor: "GitHub",
    binaries: ["copilot"],
    install: { npm: "@github/copilot" },
    update: { npm: "@github/copilot" },
    login: { command: "copilot", hint: "Lance copilot puis tape /login.", files: [".copilot/config.json"], env: ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] },
    launch: { model: ["--model", "{model}"], yolo: ["--allow-all-tools"], prompt: ["--interactive", "{prompt}"], continue: ["--continue"], resume: ["--resume", "{session}"] },
    models: { static: ["claude-sonnet-4.5", "gpt-5", "claude-haiku-4.5"] },
    capabilities: { models: true, resume: "latest-in-folder", yolo: true, prompt: true },
    note: "Le relais /usr/bin/copilot de VS Code n'est compté comme installé que s'il répond à --version.",
  },
  {
    id: "pi",
    docs: "https://www.npmjs.com/package/@earendil-works/pi-coding-agent",
    label: "Pi",
    glyph: "π",
    color: "green",
    vendor: "Earendil",
    binaries: ["pi"],
    install: { npm: "@earendil-works/pi-coding-agent", npmArgs: ["--ignore-scripts"] },
    update: { args: ["update"] },
    login: { command: "pi", hint: "Lance pi puis tape /login.", files: [".pi/agent/auth.json"], env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"] },
    launch: { model: ["--model", "{model}"], prompt: ["{prompt}"], continue: ["--continue"], resume: ["--session", "{session}"] },
    models: { args: ["--list-models"], parse: "lines", requiresLogin: false },
    capabilities: { models: true, resume: "latest-in-folder", yolo: false, prompt: true },
    note: "Pi exécute ses outils sans demander : il n'a pas de mode restreint à activer ou couper.",
  },
  {
    id: "acp",
    label: "Agent ACP",
    glyph: "⇄",
    color: "violet",
    vendor: null,
    custom: true,
    acp: true,
    yoloLabel: "autorise chaque demande ACP",
    capabilities: { models: false, resume: true, yolo: true, prompt: true, acp: true },
    note: "N'importe quel agent qui parle le protocole ACP (Agent Client Protocol) sur stdio. Noyau l'affiche dans un terminal, lui transmet les demandes de permission et suit son contexte et son coût quand il les donne.",
  },
  {
    id: "custom",
    label: "Commande personnalisée",
    glyph: "{}",
    color: "blue",
    vendor: null,
    custom: true,
    capabilities: { models: false, resume: false, yolo: false, prompt: false, acp: false },
    note: "Toute CLI interactive installée sur le serveur. Pour un agent qui parle ACP sans interface terminal, choisis « Agent ACP ».",
  },
];

const BY_ID = new Map(ENGINE_REGISTRY.map((engine) => [engine.id, engine]));

export const engineEntry = (id) => BY_ID.get(id) || null;
export const GENERIC_ENGINES = ENGINE_REGISTRY.filter((engine) => !engine.builtin).map((engine) => engine.id);
export const isGenericEngine = (id) => GENERIC_ENGINES.includes(id);

const TEMPLATE = /\{(model|prompt|session)\}/g;
export function fillTemplate(template, values) {
  if (!template) return [];
  if (template.some((part) => [...part.matchAll(TEMPLATE)].some(([, key]) => !values[key]))) return [];
  return template.map((part) => part.replace(TEMPLATE, (_, key) => String(values[key])));
}

const ARG_LIMIT = 30;
const ARG_BYTES = 2000;
// Commande personnalisée : exécutable sans shell, arguments littéraux (pas d'expansion), bornés.
export function normalizeCustomCommand(value) {
  if (!value || typeof value !== "object") throw new Error("Commande personnalisée requise.");
  const command = String(value.command || "").trim();
  if (!command || command.length > 300 || /[\s;&|`$<>]/.test(command)) throw new Error("Exécutable invalide : un nom ou un chemin, sans espace ni caractère de shell.");
  const args = Array.isArray(value.args) ? value.args.map((arg) => String(arg)) : String(value.args || "").split("\n").map((arg) => arg.trim()).filter(Boolean);
  if (args.length > ARG_LIMIT || args.some((arg) => Buffer.byteLength(arg) > ARG_BYTES || /[\0\r\n]/.test(arg))) throw new Error("Arguments invalides : 30 au plus, une ligne chacun.");
  const label = String(value.label || "").trim().slice(0, 40) || command.split("/").pop();
  return { command, args, label };
}

// Arguments d'un moteur générique, dans l'ordre : base, modèle, permissions, reprise, puis premier message.
export function genericLaunchArgs(engine, { model = null, yolo = false, prompt = "", sessionId = null, resume = false, custom = null, bridge = null } = {}) {
  // Agent ACP : le pont Noyau porte les options, la commande de l'agent suit « -- » telle quelle.
  if (engine.acp) {
    if (!bridge?.script || !bridge?.state || !custom) throw new Error("Pont ACP indisponible.");
    return [bridge.script, "--state", bridge.state, ...(yolo ? ["--yolo"] : []), ...(resume ? ["--resume"] : []), ...(model ? ["--model", String(model)] : []), ...(prompt ? ["--prompt", String(prompt).slice(0, 50_000)] : []), "--", custom.command, ...custom.args];
  }
  if (engine.custom) return [...(custom?.args || [])];
  const launch = engine.launch || {};
  const args = [...(launch.base || [])];
  if (model) args.push(...fillTemplate(launch.model, { model }));
  if (yolo && engine.capabilities?.yolo) args.push(...(launch.yolo || []));
  if (resume) {
    const byId = sessionId ? fillTemplate(launch.resume, { session: sessionId }) : [];
    args.push(...(byId.length ? byId : engine.capabilities?.resume ? launch.continue || [] : []));
  }
  if (prompt && engine.capabilities?.prompt) args.push(...fillTemplate(launch.prompt, { prompt: String(prompt).slice(0, 50_000) }));
  return args;
}

// Vue envoyée au navigateur : pas de regex ni de gabarits internes.
export function publicEngine(engine) {
  return {
    id: engine.id,
    label: engine.label,
    glyph: engine.glyph,
    color: engine.color,
    vendor: engine.vendor || null,
    builtin: Boolean(engine.builtin),
    custom: Boolean(engine.custom),
    capabilities: engine.capabilities || null,
    loginCommand: engine.login?.command || null,
    loginHint: engine.login?.hint || null,
    docs: engine.docs || null,
    yoloFlag: engine.capabilities?.yolo ? engine.yoloLabel || (engine.launch?.yolo || []).join(" ") : null,
    installable: Boolean(engine.install),
    installLabel: engine.install?.npm ? `npm install -g ${engine.install.npm}` : engine.install?.script || null,
    note: engine.note || null,
  };
}

const ID_LINE = /^[A-Za-z0-9][\w.:/@-]{0,99}$/;
const titleOf = (id) => id.split("/").pop().replace(/[-_]/g, " ");

// Sorties de `models` : une liste par ligne, à puces (Grok), ou JSON (Kiro). Tout ce qui ne ressemble pas à un identifiant est écarté.
export function parseModelList(text, format) {
  const out = new Map();
  const add = (id, label = null, isDefault = false) => {
    const value = String(id || "").trim();
    if (ID_LINE.test(value) && !out.has(value)) out.set(value, { id: value, label: label || titleOf(value), efforts: [], defaultEffort: null, isDefault });
  };
  if (format === "json") {
    let data = null;
    try { data = JSON.parse(String(text).slice(String(text).search(/[[{]/))); } catch { data = null; }
    const list = Array.isArray(data) ? data : data?.models || data?.availableModels || [];
    for (const item of list) {
      if (typeof item === "string") add(item);
      else if (item) add(item.id || item.model_id || item.modelId || item.name, item.display_name || item.displayName || item.name, Boolean(item.default || item.isDefault));
    }
    return [...out.values()];
  }
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "");
    if (format === "bullets") {
      const match = line.match(/^\s*[*-]\s+(\S+)(.*)$/);
      if (match) add(match[1], null, /\(default\)/i.test(match[2]));
      continue;
    }
    const first = line.trim().split(/\s+/)[0] || "";
    // Lignes « modèle - libellé » ou « modèle  (défaut) » : on garde le premier mot s'il ressemble à un identifiant.
    if (first && !/[:]$/.test(first) && /[\d/-]/.test(first)) add(first.replace(/^[*-]/, ""), null, /\(default\)|\(current\)|\bdefault\b/i.test(line));
  }
  return [...out.values()];
}

// Entrées du guide « Mise en route » (server/setup-status.js) : mêmes champs que ses agents de base.
export function setupAgents() {
  return ENGINE_REGISTRY.filter((engine) => !engine.builtin && !engine.custom).map((engine) => ({
    id: engine.id,
    label: engine.label,
    bin: engine.binaries[0],
    bins: engine.binaries,
    install: engine.install?.npm ? `npm install -g ${engine.install.npm}` : engine.install?.script || null,
    login: engine.login?.command || null,
    docs: engine.docs || null,
    credentials: engine.login?.files || [],
  }));
}
