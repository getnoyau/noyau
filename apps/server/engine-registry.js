// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Declarative registry of engines launched in tmux. Adding an engine = adding an entry.
// Inspired by T3 Code's provider pages (MIT, T3 Tools Inc.); nothing is copied from them.
// The three legacy engines (claude, codex, antigravity) keep their dedicated launch in tmux.js:
// their entry here is only used for display and detection.
//
// Argument templates: "{model}", "{prompt}", "{session}" are substituted at launch, never passed to a shell.
// capabilities: only what the CLI really does; a missing capability hides the option in the UI.
// plan (optional): where to read the subscription tier for its badge, with no extra request (contract in subscription-plan.js).
//   { file: ".outil/auth.json", field: "account.plan" } or { status: /plan:\s*(?<plan>[\w -]+)/i } on the login.status output.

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
    acpCommand: ["opencode", "acp"],
    models: { args: ["models"], parse: "lines", requiresLogin: false },
    capabilities: { models: true, resume: "latest-in-folder", yolo: false, prompt: true },
    note: "Permissions are set in opencode.json: there is no command-line \"all permissions\" mode.",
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
    // `grok models` always exits with code 0: only the text says whether the session is open.
    login: { command: "grok login --device-auth", status: { args: ["models"], connected: /you are logged in/i, disconnected: /not authenticated|not logged in/i }, env: ["XAI_API_KEY", "CURSOR_API_KEY"] },
    launch: { model: ["--model", "{model}"] },
    models: { args: ["models"], parse: "bullets", requiresLogin: false },
    capabilities: { models: true, resume: false, yolo: false, prompt: false },
    note: "The first message is typed into the terminal once Grok is ready.",
  },
  {
    id: "muse",
    docs: "https://dev.meta.ai/docs/muse-code",
    label: "Muse Code",
    glyph: "M",
    color: "blue",
    vendor: "Meta",
    binaries: ["muse"],
    searchDirs: [".local/bin"],
    install: { manual: "https://dev.meta.ai/docs/muse-code" },
    login: { command: "muse login", hint: "Run muse login on the server or set META_API_KEY.", env: ["META_API_KEY"] },
    launch: { model: ["--model", "{model}"], yolo: ["--unrestricted"], prompt: ["{prompt}"] },
    models: { args: ["models"], parse: "lines", requiresLogin: false },
    capabilities: { models: true, resume: false, yolo: true, prompt: true },
    note: "Supports Supervised and Full access (--unrestricted). Inspired by T3 Code provider-muse (MIT).",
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
    acpCommand: ["kiro-cli", "acp"],
    // Without sign-in, --list-models opens a browser login: never run before whoami.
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
    models: { static: ["auto", "pro", "flash", "flash-lite"] },
    capabilities: { models: true, resume: "latest-in-folder", yolo: true, prompt: true },
    note: "Gemini CLI does not list its models: a built-in current list is used, and any model name is accepted.",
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
    acpCommand: ["copilot", "--acp"],
    models: { static: ["claude-opus-5.6", "claude-sonnet-5.6", "claude-haiku-5.5", "gpt-6.2-sol"] },
    capabilities: { models: true, resume: "latest-in-folder", yolo: true, prompt: true },
    note: "The VS Code /usr/bin/copilot shim only counts as installed if it answers --version.",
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
    acpCommand: ["omp", "--acp"],
    models: { args: ["--list-models"], parse: "lines", requiresLogin: false },
    capabilities: { models: true, resume: "latest-in-folder", yolo: false, prompt: true },
    note: "Pi runs its tools without asking: it has no restricted mode to turn on or off.",
  },
  {
    id: "omp",
    docs: "https://github.com/can1357/oh-my-pi",
    label: "Oh My Pi",
    glyph: "π",
    color: "green",
    vendor: "Oh My Pi",
    binaries: ["omp"],
    install: { npm: "@oh-my-pi/pi-coding-agent", npmArgs: ["--ignore-scripts"] },
    update: { args: ["update"] },
    login: { command: "omp", hint: "Launch omp then type /login.", files: [".omp/agent/agent.db", ".omp/agent/auth.json"], env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"] },
    launch: { model: ["--model", "{model}"], prompt: ["{prompt}"], continue: ["--continue"], resume: ["--session", "{session}"] },
    acpCommand: ["omp", "--acp"],
    models: { args: ["--list-models"], parse: "lines", requiresLogin: false },
    capabilities: { models: true, resume: "latest-in-folder", yolo: false, prompt: true },
    note: "Oh My Pi (omp) adds LSP diagnostics, Tree-sitter AST edits and parallel subagents on top of Pi.",
  },
  {
    id: "amp",
    docs: "https://ampcode.com/manual",
    label: "Amp",
    glyph: "A",
    color: "orange",
    vendor: "Sourcegraph",
    binaries: ["amp"],
    install: { npm: "@sourcegraph/amp", npmArgs: ["--ignore-scripts"] },
    login: { command: "amp", args: ["login"], hint: "Run amp login.", env: ["AMP_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "goose",
    docs: "https://block.github.io/goose/",
    label: "Goose",
    glyph: "G",
    color: "blue",
    vendor: "Block",
    binaries: ["goose"],
    install: { manual: "https://block.github.io/goose/docs/getting-started/installation" },
    login: { command: "goose", args: ["configure"], hint: "Run goose configure.", env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY"] },
    launch: { base: ["session"] },
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "cline",
    docs: "https://docs.cline.bot/",
    label: "Cline",
    glyph: "C",
    color: "cyan",
    vendor: "Cline",
    binaries: ["cline"],
    install: { npm: "cline", npmArgs: ["--ignore-scripts"] },
    login: { command: "cline", args: ["auth"], hint: "Run cline auth.", env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "continue",
    docs: "https://docs.continue.dev/",
    label: "Continue",
    glyph: "C",
    color: "indigo",
    vendor: "Continue",
    binaries: ["cn"],
    install: { npm: "@continuedev/cli", npmArgs: ["--ignore-scripts"] },
    login: { command: "cn", args: ["login"], hint: "Run cn login.", env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "aider",
    docs: "https://aider.chat/docs/install.html",
    label: "Aider",
    glyph: "A",
    color: "emerald",
    vendor: "Aider",
    binaries: ["aider"],
    install: { manual: "pip install aider-install && aider-install" },
    login: { command: "aider", hint: "Set ANTHROPIC_API_KEY or OPENAI_API_KEY.", env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"] },
    launch: { model: ["--model", "{model}"] },
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "auggie",
    docs: "https://docs.augmentcode.com/cli/overview",
    label: "Auggie",
    glyph: "A",
    color: "violet",
    vendor: "Augment",
    binaries: ["auggie"],
    install: { npm: "@augmentcode/auggie", npmArgs: ["--ignore-scripts"] },
    login: { command: "auggie", args: ["login"], hint: "Run auggie login.", env: ["AUGMENT_API_TOKEN"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "codebuff",
    docs: "https://www.codebuff.com/docs",
    label: "Codebuff",
    glyph: "B",
    color: "lime",
    vendor: "Codebuff",
    binaries: ["codebuff"],
    install: { npm: "codebuff", npmArgs: ["--ignore-scripts"] },
    login: { command: "codebuff", hint: "Launch codebuff to sign in.", env: ["CODEBUFF_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "droid",
    docs: "https://docs.factory.ai/",
    label: "Droid",
    glyph: "D",
    color: "orange",
    vendor: "Factory",
    binaries: ["droid"],
    install: { manual: "https://docs.factory.ai/cli/getting-started/quickstart" },
    login: { command: "droid", hint: "Launch droid to sign in.", env: ["FACTORY_API_KEY"] },
    launch: {},
    acpCommand: ["droid", "acp"],
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "kilocode",
    docs: "https://kilocode.ai/docs",
    label: "Kilocode",
    glyph: "K",
    color: "amber",
    vendor: "Kilo",
    binaries: ["kilocode"],
    install: { npm: "@kilocode/cli", npmArgs: ["--ignore-scripts"] },
    login: { command: "kilocode", hint: "Launch kilocode to sign in.", env: ["KILOCODE_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "kimi",
    docs: "https://github.com/MoonshotAI/kimi-cli",
    label: "Kimi",
    glyph: "K",
    color: "blue",
    vendor: "Moonshot",
    binaries: ["kimi"],
    install: { manual: "uv tool install kimi-cli" },
    login: { command: "kimi", hint: "Launch kimi then configure your API key.", env: ["MOONSHOT_API_KEY", "KIMI_API_KEY"] },
    launch: {},
    acpCommand: ["kimi", "acp"],
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "mistral-vibe",
    docs: "https://github.com/mistralai/mistral-vibe",
    label: "Mistral Vibe",
    glyph: "M",
    color: "orange",
    vendor: "Mistral",
    binaries: ["vibe"],
    install: { manual: "uv tool install mistral-vibe" },
    login: { command: "vibe", hint: "Launch vibe or set MISTRAL_API_KEY.", env: ["MISTRAL_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "qwen-code",
    docs: "https://github.com/QwenLM/qwen-code",
    label: "Qwen Code",
    glyph: "Q",
    color: "violet",
    vendor: "Qwen",
    binaries: ["qwen"],
    install: { npm: "@qwen-code/qwen-code", npmArgs: ["--ignore-scripts"] },
    login: { command: "qwen", hint: "Launch qwen to sign in.", env: ["DASHSCOPE_API_KEY", "OPENAI_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "rovo-dev",
    docs: "https://developer.atlassian.com/cloud/acli/",
    label: "Rovo Dev",
    glyph: "R",
    color: "blue",
    vendor: "Atlassian",
    binaries: ["acli"],
    install: { manual: "https://developer.atlassian.com/cloud/acli/" },
    login: { command: "acli", args: ["rovodev", "auth", "login"], hint: "Run acli rovodev auth login." },
    launch: { base: ["rovodev", "run"] },
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "hermes",
    docs: "https://github.com/NousResearch/hermes-agent",
    label: "Hermes Agent",
    glyph: "H",
    color: "emerald",
    vendor: "Nous Research",
    binaries: ["hermes"],
    install: { manual: "https://github.com/NousResearch/hermes-agent" },
    login: { command: "hermes", hint: "Launch hermes or set your provider API key.", env: ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"] },
    launch: {},
    capabilities: { models: false, resume: false, yolo: false, prompt: false },
  },
  {
    id: "freehand",
    docs: "https://github.com/microsoft/FreeHand",
    label: "Freehand",
    glyph: "F",
    color: "orange",
    vendor: "Microsoft",
    binaries: ["freehand"],
    searchDirs: [".local/bin"],
    // The PyPI release lags behind: only the GitHub build has `freehand acp`, and the official script installs that one.
    install: { script: "curl -LsSf https://raw.githubusercontent.com/microsoft/FreeHand/main/install.sh | sh" },
    update: { args: ["update"] },
    login: { command: "freehand login", status: { args: ["status"], connected: /^(signed in with chatgpt|api key \S+:|github copilot: configured)/im }, env: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"] },
    launch: { model: ["--model", "{model}"], continue: ["-c"], resume: ["--resume", "{session}"] },
    acpCommand: ["freehand", "acp"],
    // Without a credential `freehand models` prints sign-in advice, not models.
    models: { args: ["models"], parse: "lines", requiresLogin: true },
    capabilities: { models: true, resume: "latest-in-folder", yolo: false, prompt: false },
    note: "Freehand runs every command without asking and has no sandbox: keep it to projects you trust. macOS and Linux only.",
  },
  {
    id: "acp",
    label: "ACP agent",
    glyph: "⇄",
    color: "violet",
    vendor: null,
    custom: true,
    acp: true,
    yoloLabel: "approve every ACP request",
    capabilities: { models: false, resume: true, yolo: true, prompt: true, acp: true },
    note: "Any agent that speaks ACP (Agent Client Protocol) over stdio. Noyau displays it in a terminal, forwards permission requests, and tracks context and cost when the agent reports them.",
  },
  {
    id: "custom",
    label: "Custom command",
    glyph: "{}",
    color: "blue",
    vendor: null,
    custom: true,
    capabilities: { models: false, resume: false, yolo: false, prompt: false, acp: false },
    note: "Any interactive CLI installed on the server. For an agent that speaks ACP without a terminal interface, choose \"ACP agent\".",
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
// Custom command: runs without a shell, literal arguments (no expansion), bounded.
export function normalizeCustomCommand(value) {
  if (!value || typeof value !== "object") throw new Error("Custom command required.");
  const command = String(value.command || "").trim();
  if (!command || command.length > 300 || /[\s;&|`$<>]/.test(command)) throw new Error("Invalid executable: a name or a path, without spaces or shell characters.");
  const args = Array.isArray(value.args) ? value.args.map((arg) => String(arg)) : String(value.args || "").split("\n").map((arg) => arg.trim()).filter(Boolean);
  if (args.length > ARG_LIMIT || args.some((arg) => Buffer.byteLength(arg) > ARG_BYTES || /[\0\r\n]/.test(arg))) throw new Error("Invalid arguments: up to 30, one line each.");
  const label = String(value.label || "").trim().slice(0, 40) || command.split("/").pop();
  return { command, args, label };
}

// Arguments of a generic engine, in order: base, model, permissions, resume, then first message.
export function genericLaunchArgs(engine, { model = null, yolo = false, prompt = "", sessionId = null, resume = false, custom = null, bridge = null } = {}) {
  // ACP agent: the Noyau bridge carries the options, the agent command follows "--" as is.
  if (engine.acp) {
    if (!bridge?.script || !bridge?.state || !custom) throw new Error("The ACP bridge is unavailable.");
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

// View sent to the browser: no internal regexes or templates.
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
    acpCommand: engine.acpCommand || null,
    note: engine.note || null,
  };
}

const ID_LINE = /^[A-Za-z0-9][\w.:/@-]{0,99}$/;
const titleOf = (id) => id.split("/").pop().replace(/[-_]/g, " ");

// `models` outputs: one per line, bulleted (Grok), or JSON (Kiro). Anything that does not look like an id is dropped.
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
    // Lines "model - label" or "model  (default)": keep the first word if it looks like an id.
    if (first && !/[:]$/.test(first) && /[\d/-]/.test(first)) add(first.replace(/^[*-]/, ""), null, /\(default\)|\(current\)|\bdefault\b/i.test(line));
  }
  return [...out.values()];
}

// Entries of the "Get started" guide (apps/server/setup-status.js): same fields as its base agents.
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
