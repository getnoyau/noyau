// SPDX-License-Identifier: AGPL-3.0-only
import { effectivePermissionMode, permissionArgs, permissionModeOf } from "../shared/permission-modes.js";
import { copyClaudeTranscript } from "./claude-transcript-move.js";
import { launchPlan, normalizeRestrictions } from "./agent-restrictions.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { resolveTrustPrompt } from "./trust-prompt.js";
import { agentIdentity } from "./agent-identity.js";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { confirmSubmitted, stripInvisible } from "./submit-confirm.js";
import { engineEntry, genericLaunchArgs, isGenericEngine, normalizeCustomCommand } from "./engine-registry.js";
import { scrubServerEnvCommands, tmuxClientEnv } from "./agent-env.js";
import { runnerCall } from "./project-exec.js";
import { swallow } from "./observability.js";

// No update check, no usage analytics sent to OpenAI ([analytics] enabled = false).
export const CODEX_LAUNCH_CONFIG = ["-c", "check_for_update_on_startup=false", "-c", "analytics.enabled=false"];

export const opensShell = (assistant) => assistant === "shell" || Boolean(engineEntry(assistant)?.custom);

const ACP_BRIDGE = fileURLToPath(new URL("./acp-bridge.mjs", import.meta.url));
const DEDICATED_ASSISTANTS = ["codex", "claude", "claude-design", "shell", "antigravity"];
export const launchableAssistant = (assistant) => DEDICATED_ASSISTANTS.includes(assistant) || isGenericEngine(assistant);

const execFileAsync = promisify(execFile);

const HIBERNATE_SCREEN = "printf '\\n  Noyau a mis cet agent en veille pour libérer la mémoire du PC.\\n  Envoie-lui un message : il se réveille et reprend sa conversation.\\n'; exec sleep 2147483647";

const SUSPENDED_SCREEN = "printf '\\n  Un administrateur a retiré les agents de ce compte : cet agent est arrêté.\\n  Sa conversation est gardée ; il reprendra quand l’accès sera rendu.\\n'; exec sleep 2147483647";

/**
 * Dossier des sockets tmux : certaines distributions (openSUSE) le compilent dans /run/tmux, créé par systemd au démarrage.
 * Sans systemd (conteneur, WSL), tmux échoue alors à chaque commande : on bascule sur le dossier temporaire.
 */
export async function prepareTmuxSocketDir(binary = "tmux", { env = process.env, exec = execFileAsync, log = console.warn, tmpdir = os.tmpdir() } = {}) {
  if (env.TMUX_TMPDIR) return null;
  const failure = await exec(binary, ["-u", "list-sessions"], { env }).then(() => "", (error) => String(error.stderr || error.message || ""));
  const match = failure.match(/couldn't create directory (\S+)/);
  if (!match) return null;
  env.TMUX_TMPDIR = tmpdir;
  log(`[tmux] ${match[1]} indisponible (pas de systemd) : sockets tmux dans ${tmpdir}`);
  return tmpdir;
}

// L'erreur brute d'execFile recopie toute la ligne de commande (jeton d'agent, mémoire injectée, consigne) : elle remonterait telle quelle à l'interface.
const MEMORY_WAIT = "\nRelis cette mémoire puis attends la prochaine demande, sans exécuter les anciennes tâches.";
// Avec une consigne de lancement, « attends la prochaine demande » la contredirait : l'agent la traite.
export function launchPrompt(memoryInitial, prompt) {
  if (!prompt) return memoryInitial || "";
  if (!memoryInitial) return prompt;
  return `${memoryInitial.endsWith(MEMORY_WAIT) ? `${memoryInitial.slice(0, -MEMORY_WAIT.length)}\nRelis cette mémoire, puis traite la demande ci-dessous.` : memoryInitial}\n\n${prompt}`;
}

export function tmuxFailure(command, error) {
  const detail = String(error?.stderr || "").trim() || String(error?.message || "").split("\n")[0].replace(/^Command failed:.*$/, "").trim();
  const failure = new Error(`tmux ${command} a échoué${detail ? ` : ${detail}` : ""}`);
  Object.assign(failure, { code: error?.code, signal: error?.signal, stderr: error?.stderr || "", stdout: error?.stdout || "" });
  return failure;
}

function wait(milliseconds) {
  return new Promise((resolve) => { setTimeout(resolve, milliseconds); });
}
const SESSION_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
const FORMATS = ["#{session_name}", "#{session_activity}", "#{session_windows}", "#{pane_current_command}", "#{pane_current_path}", "#{pane_pid}"].join("\t");
const CLAUDE_DESIGN_PROMPT = "Tu es agent Claude Design dédié. Traite demandes design/UI/UX transmises par autres agents du même projet. Produis résultat concret directement dans le code du dépôt (pages, CSS, composants restent dans le dépôt, JAMAIS dans les fichiers partagés Noyau). Les fichiers partagés Noyau (node scripts/noyau-file.mjs put) sont réservés uniquement aux images/assets générés pour éviter de donner un chemin /tmp/ inaccessible. Ne change pas logique métier hors nécessité design.";

export function validSessionId(id) {
  return SESSION_PATTERN.test(id);
}

export function createSessionId() {
  const suffix = crypto.randomBytes(2).toString("hex");
  return `noyau-agent-${Date.now().toString(36)}-${suffix}`;
}

export function classifyAssistant(command, storedAssistant) {
  if (storedAssistant) return storedAssistant;
  if (command.includes("claude")) return "claude";
  if (command.includes("codex")) return "codex";
  if (command.includes("antigravity") || /\bagy\b/.test(command)) return "antigravity";
  return "shell";
}

// Saisie tapee en texte litteral. tmux prend un ";" final pour un separateur de commandes
// et l'avale: on envoie ces points-virgules en hexa.
export function literalKeyCommands(target, data) {
  const text = String(data ?? ""); const chunks = []; let chunk = "", bytes = 0;
  for (const character of text) { const size = Buffer.byteLength(character); if (bytes + size > 3000 && chunk) { chunks.push(chunk); chunk = ""; bytes = 0; } chunk += character; bytes += size; }
  if (chunk) chunks.push(chunk);
  const commands = [];
  for (const part of chunks) { const tail = part.match(/;+$/)?.[0] || ""; const head = part.slice(0, part.length - tail.length); if (head) commands.push(["send-keys", "-t", target, "-l", "--", head]); if (tail) for (let i = 0; i < tail.length; i += 1000) commands.push(["send-keys", "-t", target, "-H", ...Array.from(tail.slice(i, i + 1000), () => "3b")]); }
  return commands;
}

// Codex treats raw multi-line input as keyboard events, not one paste. Bracket
// it explicitly so the following Enter submits the entire message exactly once.
export function terminalSubmitPayload(assistant, text) {
  const value = String(text ?? "");
  // Codex et le pont ACP comprennent le collage encadré : les sauts de ligne restent dans un seul message.
  if (!["codex", "acp"].includes(assistant) || !/[\r\n]/.test(value)) return value;
  if (value.includes("\x1b[200~") || value.includes("\x1b[201~")) throw new Error("Collage invalide : séquence de contrôle du terminal détectée.");
  return `\x1b[200~${value}\x1b[201~`;
}

// tmux reads an argument ending in ";" as a command separator; "\;" at the very end stands for a literal ";".
const tmuxArgument = (value) => (value.endsWith(";") ? `${value.slice(0, -1)}\\;` : value);

/**
 * Keys that type a message into an engine's input. Registry engines (Gemini, OpenCode, Cursor, Grok, Kiro, Copilot, Pi,
 * custom) get multi-line text through a tmux buffer pasted with -p: bracketed when the TUI asked for it, so a newline
 * never submits half a message; -r keeps LF, so a TUI without bracketed paste receives exactly what send-keys typed.
 */
export function submitTextCommands(target, assistant, text) {
  const value = stripInvisible(text);
  if (!isGenericEngine(assistant) || assistant === "acp" || !/[\r\n]/.test(value)) return literalKeyCommands(target, terminalSubmitPayload(assistant, value));
  const buffer = `noyau-send-${crypto.randomBytes(4).toString("hex")}`;
  const chunks = []; let chunk = "", bytes = 0;
  for (const character of value) { const size = Buffer.byteLength(character); if (bytes + size > 3000 && chunk) { chunks.push(chunk); chunk = ""; bytes = 0; } chunk += character; bytes += size; }
  if (chunk) chunks.push(chunk);
  return [
    ...chunks.map((part, index) => ["set-buffer", ...(index ? ["-a"] : []), "-b", buffer, "--", tmuxArgument(part)]),
    ["paste-buffer", "-p", "-r", "-d", "-b", buffer, "-t", target],
  ];
}

// Bound each tmux command message, not just each individual argument.
export function batchTmuxCommands(commands, maxBytes = 6000) {
  const batches = []; let batch = [], bytes = 0;
  for (const command of commands) { const size = command.reduce((sum, value) => sum + Buffer.byteLength(String(value)) + 1, 0) + 1; if (batch.length && bytes + size > maxBytes) { batches.push(chainCommands(batch)); batch = []; bytes = 0; } batch.push(command); bytes += size; }
  if (batch.length) batches.push(chainCommands(batch)); return batches;
}

// Plusieurs commandes tmux en un seul appel, executees dans l'ordre.
export function chainCommands(commands) {
  return commands.flatMap((command, index) => (index ? [";", ...command] : command));
}

// tmux rejette au-dela de ~16 Ko ("command too long"): marge pour cwd, env et UTF-8.
const MAX_INLINE_COMMAND_BYTES = 8000;
const TMUX_VALUE_FLAGS = new Set(["-s", "-t", "-c", "-e", "-n"]);

const READ_CACHE_MS = 1000;
const READ_ONLY_TMUX = new Set(["capture-pane", "list-sessions", "list-panes", "list-windows", "display-message", "show-options", "has-session", "list-clients"]);

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

// Claude in Chrome actif par défaut sur chaque lancement d'agent Claude; NOYAU_CLAUDE_CHROME=0 le coupe.
export function claudeChromeArgs(env = process.env) {
  return env.NOYAU_CLAUDE_CHROME === "0" ? [] : ["--chrome"];
}

export class TmuxController {
  constructor({ binary = "tmux", store, workspaceRoot, codexBinary = "codex", claudeBinary = "claude", antigravityBinary = "antigravity", antigravityArgs = [], codexSessionsRoot = path.join(os.homedir(), ".codex", "sessions"), agentSettingsRoot = null, memory = null, launchRoot = null, claudeConfigForAccount = null, codexConfigFile = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml"), serverScope = null, acpStateRoot = null, agentToken = null, fullAccessAllowed = null, agentsAllowed = null, terminalAllowed = null, launchAllowed = null, sandbox = null, agentEnv = {}, isolation = null }) {
    this.binary = binary;
    // Isolated agent user ({ tmuxSocket, runnerSocket }): agents live in a tmux server owned by that user, reached by socket path.
    this.isolation = isolation;
    // Adresse locale et dossier de données du serveur : les hooks et outils de l'agent ne supposent plus le port 4242.
    this.agentEnv = agentEnv;
    // Bac à sable (lot U3) : { applies(profileId), wrap(command, { cwd, profileId, id }) }.
    this.sandbox = sandbox;
    this.agentToken = agentToken;
    this.fullAccessAllowed = fullAccessAllowed;
    this.agentsAllowed = agentsAllowed;
    this.terminalAllowed = terminalAllowed;
    // launchAllowed(profileId, { cwd, projectId }): the owner may still work in that folder and project.
    this.launchAllowed = launchAllowed;
    this.serverScope = serverScope;
    this.codexSessionsRoot = codexSessionsRoot;
    this.agentSettingsRoot = agentSettingsRoot;
    this.memory = memory;
    this.claudeConfigForAccount = claudeConfigForAccount;
    this.codexConfigFile = codexConfigFile;
    this.store = store;
    this.workspaceRoot = workspaceRoot;
    this.commands = { codex: codexBinary, claude: claudeBinary, "claude-design": claudeBinary, antigravity: antigravityBinary };
    // Antigravity n'expose pas encore d'options connues: on laisse la ligne de commande configurable.
    this.antigravityArgs = antigravityArgs;
    this.launchRoot = launchRoot || agentSettingsRoot || path.join(os.tmpdir(), "noyau");
    this.acpStateRoot = acpStateRoot || path.join(this.launchRoot, "acp");
  }

  // Seuls les comptes des réglages servent: le profil ~/.claude partagé change d'identité au moindre /login.
  async bindClaudeAccount(id, entry) {
    if (entry?.assistant !== "claude") return entry;
    // Fil écrit ailleurs (agent lancé avant le rattachement): on le recopie avant de reprendre.
    const accountId = entry.claudeAccountId || await this.defaultClaudeAccount?.(entry).catch(() => null);
    if (!accountId) return entry;
    return this.moveClaudeAccount(id, entry, accountId);
  }

  // Change le compte d'un agent sans perdre son fil: la conversation suit dans le dossier du compte cible.
  async moveClaudeAccount(id, entry, accountId) {
    const root = accountId ? this.claudeConfigForAccount(accountId) : path.join(os.homedir(), ".claude");
    const transcriptPath = await copyClaudeTranscript(entry.transcriptPath, root).catch(() => null) || entry.transcriptPath || null;
    const next = { ...entry, claudeAccountId: accountId || null, transcriptPath };
    if (id && this.store.get?.(id)) await this.store.set(id, { ...this.store.get(id), claudeAccountId: accountId || null, transcriptPath });
    return next;
  }

  // Compte Codex : CODEX_HOME du compte ; un compte retiré depuis laisse Codex sur ~/.codex.
  // Variables posées sur chaque agent : son id et, si le serveur en émet, son jeton lié au compte.
  // Files the agent reads (settings, launch scripts). Isolated, it reads them through an ACL entry that group bits cap.
  agentFileMode(executable = false) {
    if (!this.isolation) return executable ? 0o700 : 0o600;
    return executable ? 0o750 : 0o640;
  }

  // The launch folder also lets the isolated agent delete its one-shot script.
  agentDirMode(writable = false) {
    if (!this.isolation) return 0o700;
    return writable ? 0o770 : 0o750;
  }

  sessionEnv(id) {
    const env = ["-e", `NOYAU_SESSION_ID=${id}`];
    for (const [key, value] of Object.entries(this.agentEnv || {})) if (value) env.push("-e", `${key}=${value}`);
    if (this.agentToken) env.push("-e", `NOYAU_AGENT_TOKEN=${this.agentToken(id)}`);
    return env;
  }

  // respawn-pane -e only reaches the new process: the session environment, inherited by new windows and panes,
  // would keep the previous token. Values never reach a log (tmuxFailure keeps only tmux's own message).
  async syncSessionEnv(id) {
    if (!validSessionId(id)) return false;
    const env = this.sessionEnv(id);
    for (let index = 1; index < env.length; index += 2) {
      const at = env[index].indexOf("=");
      await this.run(["set-environment", "-t", `=${id}`, env[index].slice(0, at), env[index].slice(at + 1)]);
    }
    return true;
  }

  // At startup the signing secret or the token format may have changed: every live Noyau session gets fresh values.
  async refreshSessionEnvs() {
    const live = await this.list().catch(() => []);
    let refreshed = 0;
    let failed = 0;
    for (const session of live) {
      if (!session.id || !this.store?.get?.(session.id)) continue;
      try { if (await this.syncSessionEnv(session.id)) refreshed += 1; }
      catch (error) { failed += 1; console.warn(`[agents] environnement de ${session.id} non rafraîchi : ${error.message}`); }
    }
    return { refreshed, failed };
  }

  // Accès complet (yolo) : seulement si le compte propriétaire y a droit. Sans compte = session historique de l'admin.
  fullAllowed(profileId) {
    return !profileId || !this.fullAccessAllowed || Boolean(this.fullAccessAllowed(profileId));
  }

  // Droit « agents » retiré : aucun lancement, réveil ni redémarrage pour ce compte.
  // Shell et commande libre (custom, ACP) valent un terminal de la machine : droit « terminal » en plus.
  assertAgentsAllowed(profileId, assistant = null) {
    if (profileId && this.agentsAllowed && !this.agentsAllowed(profileId)) throw Object.assign(new Error("Les agents de ce compte sont suspendus par un administrateur."), { statusCode: 403 });
    if (profileId && assistant && opensShell(assistant) && this.terminalAllowed && !this.terminalAllowed(profileId)) throw Object.assign(new Error("Le terminal de la machine est réservé aux administrateurs."), { statusCode: 403 });
  }

  // A relaunch re-mounts the agent's folder writable: an owner who lost that folder or project does not get it back this way.
  assertLaunchAllowed(profileId, { cwd = null, projectId = null } = {}) {
    if (profileId && this.launchAllowed && !this.launchAllowed(profileId, { cwd, projectId })) throw Object.assign(new Error("Ce dossier ou ce projet n'est plus ouvert à ce compte : l'agent ne peut pas repartir."), { statusCode: 403 });
  }

  // Arrête le moteur sans effacer l'agent : sa conversation reste, il repartira si le droit revient.
  async suspend(id) {
    if (!validSessionId(id) || !id.startsWith("noyau-") || !this.store.get(id)) return false;
    if (this.memory) await this.memory.capture(id, this.store.get(id)).catch(swallow("tmux.suspend.memory", { ignore: ["ENOENT"] }));
    await this.run(["respawn-pane", "-k", "-t", `=${id}:0.0`, "sh", "-c", SUSPENDED_SCREEN]).catch(() => {});
    await this.store.set(id, { ...this.store.get(id), suspendedAt: new Date().toISOString(), hibernatedAt: null });
    return true;
  }

  async launchEnvironment(assistant, claudeAccountId, codexAccountId, engineAccountId = null) {
    // Other engines' accounts (engine-accounts.js): the account's own directory, plus the engine's usual variables.
    if (engineAccountId && !["claude", "claude-design", "codex", "shell"].includes(assistant) && this.engineAccountEnvironment) {
      const variables = await Promise.resolve(this.engineAccountEnvironment(engineAccountId, assistant)).catch(() => null);
      if (variables) return ["env", ...Object.entries({ ...(this.engineEnvironment?.(assistant) || {}), ...variables }).map(([key, value]) => `${key}=${value}`)];
    }
    if (assistant !== "codex" || !codexAccountId || !this.codexHomeForAccount) return this.accountEnvironment(assistant, claudeAccountId);
    try {
      await this.prepareCodexAccount?.(codexAccountId);
      return ["env", `CODEX_HOME=${this.codexHomeForAccount(codexAccountId)}`];
    } catch { return []; }
  }

  accountEnvironment(assistant, accountId) {
    // Variables propres à un moteur (OPENCODE_CONFIG pour les modèles Ollama), posées par index.js.
    const engineVariables = assistant === "claude" ? [] : Object.entries(this.engineEnvironment?.(assistant) || {}).map(([key, value]) => `${key}=${value}`);
    if (engineVariables.length) return ["env", ...engineVariables];
    if (!accountId || assistant !== "claude") return [];
    if (!this.claudeConfigForAccount) throw new Error("Compte Claude indisponible.");
    return ["env", ...CLAUDE_ACCOUNT_PROVIDER_ENV.flatMap((key) => ["-u", key]), `CLAUDE_CONFIG_DIR=${this.claudeConfigForAccount(accountId)}`];
  }

  async memoryLaunch(id, metadata) {
    if (!this.memory || metadata.assistant === "shell" || metadata.assistant === "custom") return { args: [], initial: "" };
    const context = await this.memory.prepare(id, metadata);
    if (["claude", "claude-design"].includes(metadata.assistant)) return { args: ["--append-system-prompt", context.instructions], initial: "" };
    if (metadata.assistant === "codex") {
      const config = await fs.readFile(this.codexConfigFile, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
      // Never override a user's developer instructions, including profile-specific settings.
      if (!/^[^#=\n]*\bdeveloper_instructions["']?\s*=/m.test(config)) return { args: ["-c", `developer_instructions=${JSON.stringify(context.instructions)}`], initial: "" };
      return { args: [], initial: context.instructions + MEMORY_WAIT };
    }
    if (isGenericEngine(metadata.assistant)) return { args: [], initial: context.instructions + MEMORY_WAIT };
    return { args: ["--add-dir", context.directory], initial: context.instructions + MEMORY_WAIT };
  }

  // Moteur du registre : binaire détecté (ou commande personnalisée de l'agent) puis arguments déclarés.
  genericCommand(assistant, entry, options) {
    const engine = engineEntry(assistant);
    const custom = engine.custom ? normalizeCustomCommand(entry?.customCommand) : null;
    if (engine.acp) {
      const bridge = { script: ACP_BRIDGE, state: this.acpStateFile(options.id) };
      return { command: [process.execPath, ...genericLaunchArgs(engine, { ...options, custom, bridge })], typed: "" };
    }
    const binary = custom ? custom.command : this.engineBinary?.(assistant);
    if (!binary) throw new Error(`${engine.label} n'est pas installé sur ce PC.`);
    const args = genericLaunchArgs(engine, { ...options, custom });
    // Sans option de premier message, Noyau le tape dès que la CLI est prête.
    const typed = options.prompt && !engine.capabilities?.prompt && !engine.custom ? String(options.prompt) : "";
    return { command: [binary, ...args], typed };
  }

  acpStateFile(id) {
    if (!id || !/^[\w.-]+$/.test(String(id))) throw new Error("Agent ACP sans identifiant.");
    return path.join(this.acpStateRoot, `${id}.json`);
  }

  deliverWhenReady(id, text) {
    if (!text) return;
    void (async () => { await this.waitReady(id); await this.submit(id, text, { force: true }); })().catch(() => {});
  }

  // Codex compacte au même seuil que le réglage global de Noyau.
  codexCompactArgs() {
    const tokens = this.autoCompactTokens?.();
    return Number.isFinite(tokens) && tokens > 0 ? ["-c", `model_auto_compact_token_limit=${Math.round(tokens)}`] : [];
  }

  // Allegement de contexte propre a un agent: fichier absent = reglages du projet, inchanges.

  async agentSettingsArgs(id, accountId = null) {
    if (!this.agentSettingsRoot || !validSessionId(id)) {
      if (accountId) throw new Error("Réglages de l'agent indisponibles : changement de compte annulé.");
      return [];
    }
    const file = path.join(this.agentSettingsRoot, `${id}.json`);
    // Chaque lancement complète l'accueil du compte: sinon thème et confirmation bloquent l'agent.
    if (accountId) await this.prepareClaudeAccount?.(accountId);
    // Profil Chrome du compte chargé à chaque lancement, sans attendre: Claude in Chrome trouve son navigateur.
    if (accountId && claudeChromeArgs().length) Promise.resolve(this.ensureChromeForAccount?.(accountId)).catch(() => {});
    if (!accountId) return this.defaultAccountSettingsArgs(id, file);
    let settings = {};
    try { settings = JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw new Error("Réglages de l'agent illisibles : changement de compte annulé."); }
    if (!settings || typeof settings !== "object" || Array.isArray(settings) || settings.disableAllHooks || (settings.hooks && (typeof settings.hooks !== "object" || Array.isArray(settings.hooks)))) throw new Error("Hooks de l'agent indisponibles : changement de compte annulé.");
    if (settings.apiKeyHelper || CLAUDE_ACCOUNT_PROVIDER_ENV.some((key) => Object.hasOwn(settings.env || {}, key))) throw new Error("Cet agent impose un autre fournisseur : changement de compte annulé.");
    const directory = path.dirname(fileURLToPath(import.meta.url));
    const notify = `node ${shellQuote(path.join(directory, "notify-hook.js"))} claude`;
    const track = `node ${shellQuote(path.join(directory, "todo-track-hook.js"))}`;
    const hooks = { ...(settings.hooks || {}) };
    // Un compte nommé n'hérite pas de ~/.claude/settings.json: sans ses hooks (SessionStart surtout) ni sa ligne d'état,
    // Noyau ne lie le fil qu'à la fin du premier tour et la conversation reste vide.
    const shared = await fs.readFile(path.join(os.homedir(), ".claude", "settings.json"), "utf8").then(JSON.parse, () => ({}));
    for (const [event, groups] of Object.entries(shared?.hooks || {})) {
      if (!Array.isArray(groups) || (hooks[event] && !Array.isArray(hooks[event]))) continue;
      const commands = new Set((hooks[event] || []).flatMap((group) => (group.hooks || []).map((hook) => hook.command)));
      const added = groups.filter((group) => !(group.hooks || []).every((hook) => commands.has(hook.command)));
      if (added.length) hooks[event] = [...(hooks[event] || []), ...added];
    }
    if (!settings.statusLine && shared?.statusLine) settings = { ...settings, statusLine: shared.statusLine };
    for (const [event, command] of [["SessionStart", notify], ["Stop", notify], ["Notification", notify], ["UserPromptSubmit", track]]) {
      if (hooks[event] && !Array.isArray(hooks[event])) throw new Error("Hooks de l'agent illisibles : changement de compte annulé.");
      const existing = hooks[event] || [];
      const script = command === track ? "todo-track-hook.js" : "notify-hook.js";
      if (!existing.some((group) => group.hooks?.some((hook) => hook.command === command || String(hook.command || "").includes(script)))) hooks[event] = [...existing, { hooks: [{ type: "command", command }] }];
    }
    const runtime = path.join(this.agentSettingsRoot, `${id}.account-runtime.json`);
    await fs.mkdir(this.agentSettingsRoot, { recursive: true, mode: this.agentDirMode() });
    const temporary = `${runtime}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try { await fs.writeFile(temporary, JSON.stringify({ ...settings, hooks }), { mode: this.agentFileMode() }); await fs.rename(temporary, runtime); }
    catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
    return ["--settings", runtime];
  }

  // Compte par défaut : ~/.claude/settings.json s'applique déjà, mais une installation neuve n'y a aucun hook Noyau ;
  // sans eux le fil reste vide et l'agent ne repasse jamais « disponible ». On n'ajoute que ce qui manque.
  async defaultAccountSettingsArgs(id, file) {
    const own = await fs.readFile(file, "utf8").then(JSON.parse, (error) => (error.code === "ENOENT" ? {} : null));
    if (!own || typeof own !== "object" || Array.isArray(own) || own.disableAllHooks || (own.hooks && (typeof own.hooks !== "object" || Array.isArray(own.hooks)))) return fs.access(file).then(() => ["--settings", file], () => []);
    const shared = await fs.readFile(path.join(os.homedir(), ".claude", "settings.json"), "utf8").then(JSON.parse, () => ({}));
    if (shared?.disableAllHooks) return fs.access(file).then(() => ["--settings", file], () => []);
    const directory = path.dirname(fileURLToPath(import.meta.url));
    const scripts = { notify: `node ${shellQuote(path.join(directory, "notify-hook.js"))} claude`, track: `node ${shellQuote(path.join(directory, "todo-track-hook.js"))}` };
    const commandsOf = (groups) => (Array.isArray(groups) ? groups : []).flatMap((group) => (group?.hooks || []).map((hook) => String(hook?.command || "")));
    const hooks = { ...(own.hooks || {}) };
    let added = false;
    for (const [event, command, script] of [["SessionStart", scripts.notify, "notify-hook.js"], ["Stop", scripts.notify, "notify-hook.js"], ["Notification", scripts.notify, "notify-hook.js"], ["UserPromptSubmit", scripts.track, "todo-track-hook.js"]]) {
      if (hooks[event] && !Array.isArray(hooks[event])) continue;
      if ([...commandsOf(hooks[event]), ...commandsOf(shared?.hooks?.[event])].some((existing) => existing.includes(script))) continue;
      hooks[event] = [...(hooks[event] || []), { hooks: [{ type: "command", command }] }];
      added = true;
    }
    // Claude runs the status line on every refresh: bash + curl, throttled, instead of a Node start each time.
    const statusLine = own.statusLine || shared?.statusLine ? null : { type: "command", command: `/bin/bash ${shellQuote(path.join(directory, "claude-statusline.sh"))}` };
    if (!added && !statusLine) return fs.access(file).then(() => ["--settings", file], () => []);
    const runtime = path.join(this.agentSettingsRoot, `${id}.default-runtime.json`);
    await fs.mkdir(this.agentSettingsRoot, { recursive: true, mode: this.agentDirMode() });
    const temporary = `${runtime}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try { await fs.writeFile(temporary, JSON.stringify({ ...own, hooks, ...(statusLine ? { statusLine } : {}) }), { mode: this.agentFileMode() }); await fs.rename(temporary, runtime); }
    catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
    return ["--settings", runtime];
  }

  // Chaque pane a déjà son scope tmux-spawn-*, mais le serveur tmux héritait du cgroup de noyau.service :
  // si systemd-oomd ou un crash tuait ce cgroup, le serveur partait avec et tous les agents tombaient d'un coup.
  // Serveur absent : démarré dans un scope à lui. Serveur déjà là dans le cgroup de Noyau : adopté à chaud, sans relance.
  // tmux arguments that select the agents' server: the agent user's socket when isolated, the default one otherwise.
  socketArgs() {
    return this.isolation ? ["-S", this.isolation.tmuxSocket] : [];
  }

  // Environment of every tmux client Noyau runs: a server it starts copies it, so it is the allowlist, never Noyau's own.
  clientEnv() {
    return tmuxClientEnv(process.env, { isolated: Boolean(this.isolation) });
  }

  // A server started by an older Noyau holds Noyau's whole environment and hands it to every new pane: drop what is not allowed.
  async scrubServerEnv() {
    if (this.serverEnvScrubbed) return;
    const { stdout } = await this.run(["show-environment", "-g"]).catch(() => ({ stdout: null }));
    if (stdout === null || stdout === undefined) return;
    this.serverEnvScrubbed = true;
    const commands = scrubServerEnvCommands(stdout, { isolated: Boolean(this.isolation) });
    if (commands.length) await this.run(chainCommands(commands)).catch(() => {});
  }

  async ensureServer() {
    await (this.socketDirReady ??= prepareTmuxSocketDir(this.binary).catch(() => null));
    // Isolated: the agent user's service owns the server and lets Noyau in; it is only asked to make sure it is up.
    if (this.isolation) {
      await runnerCall(this.isolation.runnerSocket, { op: "tmux" }).catch((error) => { throw Object.assign(new Error(`Service des agents isolés injoignable : ${error.message}`), { statusCode: 503 }); });
      await this.scrubServerEnv();
      return "isolated";
    }
    const scoped = await this.ensureScopedServer();
    await this.scrubServerEnv();
    return scoped;
  }

  async ensureScopedServer() {
    if (!this.serverScope) return false;
    const { unit = "noyau-agents", systemdRun = "systemd-run", busctl = "busctl", proc = "/proc" } = this.serverScope;
    const name = `${unit}-${Date.now().toString(36)}`;
    let pid = 0;
    try {
      pid = Number((await execFileAsync(this.binary, ["-u", "display-message", "-p", "#{pid}"], { maxBuffer: 1024 * 1024, env: this.clientEnv() })).stdout.trim());
    } catch (error) {
      if (!/no server running|error connecting|No such file/i.test(`${error.stderr || ""}${error.message || ""}`)) return false;
      try {
        await execFileAsync(systemdRun, ["--user", "--scope", "--collect", "--quiet", `--unit=${name}`,
          this.binary, "-u", "start-server", ";", "set-option", "-g", "exit-empty", "off"], { maxBuffer: 1024 * 1024, timeout: 15_000, env: this.clientEnv() });
        return "started";
      } catch (startError) {
        console.warn(`[tmux] scope systemd indisponible, serveur lancé dans le cgroup de Noyau : ${startError.message}`);
        return false;
      }
    }
    if (!(pid > 1)) return false;
    const [server, own] = await Promise.all([`${proc}/${pid}/cgroup`, `${proc}/self/cgroup`].map((file) => fs.readFile(file, "utf8").catch(() => "")));
    if (!server || server !== own) return false;
    try {
      await execFileAsync(busctl, ["--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager", "StartTransientUnit",
        "ssa(sv)a(sa(sv))", `${name}.scope`, "fail", "2", "PIDs", "au", "1", String(pid), "CollectMode", "s", "inactive-or-failed", "0"], { timeout: 15_000 });
      await execFileAsync(this.binary, ["-u", "set-option", "-g", "exit-empty", "off"], { env: this.clientEnv() }).catch(() => {});
      console.log(`[tmux] serveur ${pid} sorti du cgroup de Noyau vers ${name}.scope`);
      return "adopted";
    } catch (error) {
      console.warn(`[tmux] adoption du serveur dans un scope impossible : ${error.message}`);
      return false;
    }
  }

  async run(args) {
    await (this.socketDirReady ??= prepareTmuxSocketDir(this.binary).catch(() => null));
    if (args[0] === "new-session") await this.ensureServer();
    // Toute commande qui agit sur un agent rend ses lectures en cache périmées.
    if (!READ_ONLY_TMUX.has(args[0])) this.invalidateReads(args);
    // -u: sans locale UTF-8 (service systemd, install neuve) tmux remplace les tabulations de -F par "_".
    return execFileAsync(this.binary, ["-u", ...this.socketArgs(), ...args], { maxBuffer: 1024 * 1024, env: this.clientEnv() }).catch((error) => { throw tmuxFailure(args[0], error); });
  }

  invalidateReads(args) {
    this.readCache ??= new Map();
    const index = args.indexOf("-t");
    const target = index >= 0 ? String(args[index + 1] || "").replace(/^=/, "").split(":")[0] : null;
    if (!target || ["new-session", "kill-session", "rename-session", "kill-server"].includes(args[0])) { this.readCache.clear(); return; }
    for (const key of this.readCache.keys()) if (key === "list" || key.endsWith(`|${target}`)) this.readCache.delete(key);
  }

  // Les écrans, l'interface et les boucles de fond relisaient chacun les mêmes terminaux:
  // une lecture de moins d'une seconde est partagée, et les lectures simultanées n'en font qu'une.
  async cachedRead(key, read, ttl = READ_CACHE_MS) {
    this.readCache ??= new Map();
    const hit = this.readCache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = read();
    this.readCache.set(key, { at: Date.now(), value });
    if (this.readCache.size > 2000) this.readCache.clear();
    value.catch(() => { if (this.readCache.get(key)?.value === value) this.readCache.delete(key); });
    return value;
  }

  // TERM tmux gives its panes; only a successful answer is kept (no server yet answers nothing).
  async defaultTerminal() {
    if (this.terminalName) return this.terminalName;
    const name = await this.run(["show-options", "-gv", "default-terminal"]).then(({ stdout }) => String(stdout || "").trim(), () => "");
    if (name) this.terminalName = name;
    return name || "tmux-256color";
  }

  // Lance un agent; une commande trop longue (memoire, passation) passe par un script ephemere.
  async spawn(args, { profileId } = {}) {
    const target = args.find((value, position) => position > 0 && args[position - 1] === "-s") || String(args.find((value) => String(value).startsWith("=")) || "").replace(/^=|:.*$/g, "");
    if (this.memoryGate) await this.memoryGate(target || "agent");
    // Isolated: an account folder Noyau just created (0700, so a null ACL mask) is opened to the agent user before it starts.
    try { this.isolation?.prepare?.(); } catch { /* best effort: the periodic pass retries */ }
    let index = 1;
    while (index < args.length && String(args[index]).startsWith("-")) index += TMUX_VALUE_FLAGS.has(args[index]) ? 2 : 1;
    let command = args.slice(index);
    // Compte non administrateur : le programme (shell compris) tourne dans bwrap, sans accès à la machine.
    const owner = profileId === undefined ? this.store.get?.(target)?.profileId : profileId;
    if (this.sandbox?.applies(owner)) {
      const flag = args.indexOf("-c");
      const cwd = flag > 0 && flag < index ? args[flag + 1] : this.workspaceRoot;
      // The sandbox clears the inherited environment, so the pane's own variables are handed over explicitly.
      const env = { TERM: await this.defaultTerminal() };
      for (let position = 1; position < index; position += 1) {
        const match = args[position - 1] === "-e" ? /^([^=]+)=(.*)$/s.exec(String(args[position])) : null;
        if (match) env[match[1]] = match[2];
      }
      command = await this.sandbox.wrap(command, { cwd, profileId: owner, id: target, env });
      args = [...args.slice(0, index), ...command];
    }
    const result = await this.launch(args, index, command);
    // Every respawn that sets the agent's variables also refreshes the session's, so a new window gets the same token.
    if (args[0] === "respawn-pane" && target && args.includes(`NOYAU_SESSION_ID=${target}`)) {
      await this.syncSessionEnv(target).catch((error) => console.warn(`[agents] environnement de ${target} non mis à jour : ${error.message}`));
    }
    return result;
  }

  async launch(args, index, command) {
    if (!command.length || Buffer.byteLength(command.join(" ")) <= MAX_INLINE_COMMAND_BYTES) return this.run(args);
    const directory = path.join(this.launchRoot, "launch");
    await fs.mkdir(directory, { recursive: true, mode: this.agentDirMode(true) });
    const script = path.join(directory, `${crypto.randomBytes(8).toString("hex")}.sh`);
    await fs.writeFile(script, `#!/bin/sh\nrm -f "$0"\nexec ${command.map(shellQuote).join(" ")}\n`, { mode: this.agentFileMode(true) });
    try {
      return await this.run([...args.slice(0, index), "/bin/sh", script]);
    } catch (error) {
      await fs.rm(script, { force: true });
      throw error;
    }
  }

  // Codex sort en erreur si le fil demande n'a pas de trace sur disque, et la fenetre tmux meurt avec lui.
  async codexThreadResumable(threadId) {
    if (!threadId) return false;
    try {
      const files = await fs.readdir(this.codexSessionsRoot, { recursive: true });
      return files.some((file) => file.endsWith(`${threadId}.jsonl`));
    } catch {
      return false;
    }
  }

  // La molette ne doit jamais devenir des fleches, et l'historique doit valoir la peine d'etre deroule.
  async applyScrollDefaults() {
    await this.ensureServer();
    // alternate-scroll est une option de fenetre: sans -w, tmux continue d'envoyer des fleches.
    await this.run(["set-option", "-wg", "alternate-scroll", "off"]).catch(() => {});
    await this.run(["set-option", "-g", "history-limit", "20000"]).catch(() => {});
  }

  async list() {
    let stdout = "";
    try {
      ({ stdout } = await this.cachedRead("list", () => this.run(["list-sessions", "-F", FORMATS])));
    } catch (error) {
      if (/no server running|failed to connect|error connecting/i.test(error.stderr || error.message)) return [];
      throw error;
    }

    return stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [id, activity, windows, command = "", cwd = "", panePid = ""] = line.split("\t");
        const stored = this.store.get(id);
        return {
          id,
          ...agentIdentity(id, stored || {}, this.store),
          name: stored?.name || id,
          assistant: classifyAssistant(command, stored?.assistant),
          command,
          cwd,
          windows: Number(windows),
          panePid: Number(panePid) || null,
          activityAt: new Date(Number(activity) * 1000).toISOString(),
          createdAt: stored?.createdAt || null,
          migrationState: stored?.migrationState || null,
          migrationError: stored?.migrationError || null,
          migrationTarget: stored?.migrationTarget || null,
          migratedTo: stored?.migratedTo || null,
          migratedFrom: stored?.migratedFrom || null,
          yolo: Boolean(stored?.yolo),
          runningYolo: Boolean(stored?.runningYolo),
          permissionMode: permissionModeOf(stored || {}),
          permissionRestartPending: Boolean(stored?.permissionRestartPending),
          projectLogo: stored?.projectLogo !== undefined ? Boolean(stored.projectLogo) : Boolean(stored?.projectId),
          projectId: stored?.projectId || null,
          profileId: stored?.profileId || null,
          shared: Boolean(stored?.shared),
          core: Boolean(stored?.core),
          favorite: Boolean(stored?.favorite),
          threadRank: stored?.threadRank ?? null,
          settledAt: stored?.settledAt || null,
          settledBy: stored?.settledBy || null,
          snoozedUntil: stored?.snoozedUntil || null,
          snoozedAt: stored?.snoozedAt || null,
          autoSettle: stored?.autoSettle || null,
          scratch: Boolean(stored?.scratch),
          description: stored?.description || null,
          switchedFrom: stored?.switchedFrom || null,
          switchedAt: stored?.switchedAt || null,
          managed: id.startsWith("noyau-"),
        };
      })
      .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
  }

  async exists(id) {
    if (!validSessionId(id)) return false;
    try {
      await this.run(["has-session", "-t", `=${id}`]);
      return true;
    } catch {
      return false;
    }
  }

  async initializeRestorePlan() {
    const live = new Set((await this.list()).map(({ id }) => id));
    const legacy = Object.entries(this.store.all())
      .filter(([id, entry]) => validSessionId(id) && id.startsWith("noyau-") && typeof entry.autoRestore !== "boolean")
      .map(([id, entry]) => [id, { ...entry, autoRestore: live.has(id) }]);
    if (legacy.length) await this.store.setMany(legacy);
    return { live: live.size, migrated: legacy.length };
  }

  // Après un redémarrage, relancer d'un coup les ~40 CLI saturait une machine modeste :
  // les agents au repos depuis longtemps reviennent en veille (réveil au prochain message), les autres un par un.
  async restorePersisted({ asleep = this.restoreAsleep, spacingMs = 1500 } = {}) {
    const live = new Set((await this.list()).map(({ id }) => id));
    const restored = [];
    const failed = [];
    let launched = 0;
    for (const [id, stored] of Object.entries(this.store.all())) {
      if (!stored.autoRestore || live.has(id) || !validSessionId(id) || !id.startsWith("noyau-")) continue;
      try {
        let entry = stored;
        if (!entry.hibernatedAt && ["claude", "codex"].includes(entry.assistant) && asleep?.(id, entry)) {
          entry = { ...entry, hibernatedAt: new Date().toISOString() };
          await this.store.set(id, { ...(this.store.get?.(id) || stored), hibernatedAt: entry.hibernatedAt });
        }
        if (!entry.hibernatedAt && launched++ && spacingMs) await wait(spacingMs);
        await this.restoreOne(id, entry);
        live.add(id);
        restored.push(id);
      } catch (error) {
        failed.push({ id, error: error.message });
      }
    }
    return { restored, failed };
  }

  // Relance un agent absent de tmux en reprenant sa conversation, niveau d'autonomie compris.
  async restoreOne(id, entry = this.store.get(id)) {
    try {
      if (!entry) throw new Error("Session introuvable.");
      entry = await this.bindClaudeAccount(id, entry);
      if (!launchableAssistant(entry.assistant)) throw new Error("Assistant invalide.");
      this.assertAgentsAllowed(entry.profileId, entry.assistant);
      this.assertLaunchAllowed(entry.profileId, { cwd: entry.cwd || null, projectId: entry.projectId || null });
      if ((entry.yolo || entry.permissionMode === "full") && !this.fullAllowed(entry.profileId)) entry = { ...entry, yolo: false, permissionMode: "supervised" };
      const cwd = path.resolve(entry.cwd || this.workspaceRoot);
      const stat = await fs.stat(cwd);
      if (!stat.isDirectory()) throw new Error("Dossier de travail invalide.");
      // Agent en veille avant l'arrêt : on recrée sa session sans lancer le CLI, il se réveillera au prochain message.
      if (entry.hibernatedAt && ["claude", "codex"].includes(entry.assistant)) {
        await this.run(["new-session", "-d", "-s", id, "-c", cwd, ...this.sessionEnv(id), "sh", "-c", HIBERNATE_SCREEN]);
        return true;
      }
      const level = launchPlan({ assistant: entry.assistant, model: entry.model, autonomy: entry.autonomy, restrictions: entry.restrictions, effort: entry.engineEffort });
      const memory = await this.memoryLaunch(id, { ...entry, cwd });
      const model = level.model;
      const args = ["new-session", "-d", "-s", id, "-c", cwd, ...this.sessionEnv(id), ...await this.launchEnvironment(entry.assistant, entry.claudeAccountId, entry.codexAccountId, entry.engineAccountId)];
      let generic = null;
      if (entry.assistant === "codex") {
        args.push(this.commands.codex, "--no-alt-screen");
        if (entry.yolo) args.push("--yolo");
        else args.push(...permissionArgs("codex", permissionModeOf(entry)));
        if (model) args.push("-m", String(model));
        args.push(...CODEX_LAUNCH_CONFIG, ...this.codexCompactArgs(), ...level.args, ...memory.args);
        // Same flag as create/restart: a keep-alive restart nobody watches must not stop on a hook trust prompt.
        if (entry.yolo) args.push("--dangerously-bypass-hook-trust");
        if (!this.memory || (entry.threadId && await this.codexThreadResumable(entry.threadId))) args.push("resume", entry.threadId ? String(entry.threadId) : "--last");
        if (memory.initial) args.push(memory.initial);
      } else if (["claude", "claude-design"].includes(entry.assistant)) {
        args.push(this.commands.claude, ...(model ? ["--model", String(model)] : []), ...level.args, ...(await this.agentSettingsArgs(id, entry.claudeAccountId)), ...claudeChromeArgs());
        args.push(...memory.args);
        if (entry.yolo) args.push("--dangerously-skip-permissions");
        else args.push(...permissionArgs(entry.assistant, permissionModeOf(entry)));
        if (entry.agentSessionId) args.push("--resume", String(entry.agentSessionId));
        else if (entry.assistant === "claude-design") args.push(CLAUDE_DESIGN_PROMPT);
        else if (!this.memory) args.push("--continue");
      } else if (entry.assistant === "antigravity") {
        args.push(this.commands.antigravity, ...this.antigravityArgs);
        args.push(...memory.args);
        if (model) args.push("--model", String(model));
        if (entry.yolo) args.push("--dangerously-skip-permissions");
        else args.push(...permissionArgs("antigravity", permissionModeOf(entry)));
        if (entry.conversationId || entry.agentSessionId) args.push("--conversation", String(entry.conversationId || entry.agentSessionId));
        else if (!this.memory) args.push("--continue");
        if (memory.initial) args.push("--prompt-interactive", memory.initial);
      } else if (isGenericEngine(entry.assistant)) {
        generic = this.genericCommand(entry.assistant, entry, { id, model, yolo: Boolean(entry.yolo), resume: true, sessionId: entry.agentSessionId || null, prompt: memory.initial });
        args.push(...generic.command);
      }
      await this.spawn(args);
      this.deliverWhenReady(id, generic?.typed);
      if (entry.assistant !== "shell") void this.acceptTrustPrompt(id).catch(() => {});
      const latest = this.store.get?.(id) || entry;
      await this.store.set(id, { ...latest, ...(latest.autonomy ? { autonomy: { ...latest.autonomy, appliedLevel: entry.autonomy?.level ?? latest.autonomy.appliedLevel } } : {}), runningYolo: Boolean(entry.yolo), agentState: "available", agentStateUpdatedAt: latest.agentState === "available" && latest.agentStateUpdatedAt ? latest.agentStateUpdatedAt : new Date().toISOString(), restoredAt: new Date().toISOString(), restoreError: null });
      return true;
    } catch (error) {
      if (entry) await this.store.set(id, { ...(this.store.get?.(id) || entry), restoreError: error.message, restoreFailedAt: new Date().toISOString() });
      throw error;
    }
  }

  async create({ customCommand = null, name, description = null, assistant, model = null, cwd, prompt, migratedFrom, yolo = false, permissionMode = null, codexAccountId = undefined, projectLogo = null, projectId = null, profileId = null, shared = false, favorite = false, threadId = null, agentSessionId = null, transcriptPath = null, replaceId = null, agentId = null, agentAliases = [], autonomy = null, restrictions = undefined, missionParent = null, claudeAccountId = undefined, engineAccountId = undefined, newClaudeSessionId = null, preSpawn = null, forkFrom = null }) {
    if (forkFrom && (!["claude", "codex"].includes(assistant) || !/^[0-9a-f-]{8,64}$/i.test(String(forkFrom)) || threadId || agentSessionId)) throw new Error("Fork impossible : seuls les fils Claude et Codex se dupliquent.");
    if (!launchableAssistant(assistant)) throw new Error("Assistant invalide.");
    this.assertAgentsAllowed(profileId ?? (replaceId ? this.store.get(replaceId)?.profileId : null), assistant);
    if ((yolo || permissionMode === "full") && !this.fullAllowed(profileId ?? (replaceId ? this.store.get(replaceId)?.profileId : null))) { yolo = false; permissionMode = "supervised"; }
    if (newClaudeSessionId && (assistant !== "claude" || agentSessionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(newClaudeSessionId))) throw new Error("Identifiant de session Claude invalide.");
    const resolvedCwd = path.resolve(cwd || this.workspaceRoot);
    let stat;
    try {
      stat = await fs.stat(resolvedCwd);
    } catch (error) {
      if (error.code === "ENOENT") throw new Error("Dossier de travail introuvable.");
      throw error;
    }
    if (!stat.isDirectory()) throw new Error("Dossier de travail invalide.");

    if (replaceId && (!validSessionId(replaceId) || !replaceId.startsWith("noyau-") || !this.store.get(replaceId))) throw new Error("Session à remplacer introuvable.");
    if (replaceId) this.assertLaunchAllowed(profileId ?? this.store.get(replaceId)?.profileId, { cwd: resolvedCwd, projectId: projectId ?? this.store.get(replaceId)?.projectId ?? null });
    const id = replaceId || createSessionId();
    const previous = replaceId ? this.store.get(replaceId) : null;
    const accountId = assistant === "claude" ? (claudeAccountId === undefined ? previous?.claudeAccountId || null : claudeAccountId) || (await this.bindClaudeAccount(null, { assistant, cwd, profileId: profileId ?? previous?.profileId ?? null })).claudeAccountId || null : null;
    // Une bascule garde la restriction: seule la route dédiée peut la lever.
    const restrictionState = normalizeRestrictions(restrictions ?? previous?.restrictions ?? null);
    const autonomyState = autonomy || previous?.autonomy || null;
    const level = assistant === "shell" && !restrictionState ? { model: null, args: [] } : launchPlan({ assistant, model, autonomy: autonomyState, restrictions: restrictionState, strict: true, effort: previous?.engineEffort });
    const launchModel = level.model;
    const memory = await this.memoryLaunch(id, { ...(previous || {}), agentId: agentId || previous?.agentId || id, assistant, cwd: resolvedCwd, profileId, projectId });
    const yoloCapable = !isGenericEngine(assistant) || Boolean(engineEntry(assistant).capabilities?.yolo);
    // Le mode prime sur l'ancien booléen ; un moteur qui ne le connaît pas retombe sur supervisé.
    const mode = assistant === "shell" ? "supervised" : effectivePermissionMode(assistant, permissionMode || (yolo ? "full" : "supervised"), { yolo: yoloCapable });
    const unrestricted = mode === "full";
    const custom = engineEntry(assistant)?.custom ? normalizeCustomCommand(customCommand || previous?.customCommand) : null;
    let generic = null;
    const args = replaceId
      ? ["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", resolvedCwd, ...this.sessionEnv(id)]
      : ["new-session", "-d", "-s", id, "-c", resolvedCwd, ...this.sessionEnv(id)];
    const codexAccount = assistant === "codex" ? (codexAccountId === undefined ? previous?.codexAccountId || null : codexAccountId) || null : null;
    const engineAccount = ["claude", "claude-design", "codex", "shell"].includes(assistant) ? null : (engineAccountId === undefined ? (previous?.assistant === assistant ? previous?.engineAccountId : null) || null : engineAccountId) || null;
    args.push(...await this.launchEnvironment(assistant, accountId, codexAccount, engineAccount));
    if (isGenericEngine(assistant)) {
      const initialPrompt = launchPrompt(memory.initial, prompt || "");
      generic = this.genericCommand(assistant, { customCommand: custom }, { id, model: launchModel, yolo: unrestricted, prompt: initialPrompt, resume: Boolean(agentSessionId), sessionId: agentSessionId });
      args.push(...generic.command);
    } else if (assistant !== "shell") {
      args.push(this.commands[assistant]);
      if (assistant === "antigravity") {
        args.push(...this.antigravityArgs);
        if (launchModel) args.push("--model", String(launchModel));
      }
      if (assistant === "codex") {
        args.push("--no-alt-screen");
        if (unrestricted) args.push("--yolo");
        else args.push(...permissionArgs("codex", mode));
        if (launchModel) args.push("-m", String(launchModel));
        args.push(...CODEX_LAUNCH_CONFIG, ...this.codexCompactArgs(), ...level.args);
        args.push(...memory.args);
        // Les hooks Noyau (suivi to-do) sont locaux: sans ce drapeau, chaque session redemande leur validation.
        if (unrestricted) args.push("--dangerously-bypass-hook-trust");
        if (threadId && await this.codexThreadResumable(threadId)) args.push("resume", String(threadId));
        // Fork: nouveau fil qui repart de tout l'historique du parent, sans le modifier.
        else if (forkFrom) args.push("fork", String(forkFrom));
      }
      if (["claude", "claude-design"].includes(assistant)) {
        if (assistant === "claude" && launchModel) args.push("--model", String(launchModel));
        if (assistant === "claude") args.push(...level.args);
        args.push(...(await this.agentSettingsArgs(id, accountId)), ...claudeChromeArgs());
        args.push(...memory.args);
        if (unrestricted) args.push("--dangerously-skip-permissions");
        else args.push(...permissionArgs(assistant, mode));
        if (newClaudeSessionId) args.push("--session-id", newClaudeSessionId);
        if (agentSessionId) args.push("--resume", String(agentSessionId));
        else if (forkFrom) args.push("--resume", String(forkFrom), "--fork-session");
      }
      if (assistant === "antigravity") {
        args.push(...memory.args);
        if (unrestricted) args.push("--dangerously-skip-permissions");
        else args.push(...permissionArgs("antigravity", mode));
        if (agentSessionId) args.push("--conversation", String(agentSessionId));
      }
      // Antigravity attend son prompt derriere une option, pas en argument libre.
      const initialPrompt = launchPrompt(memory.initial, prompt || (assistant === "claude-design" && !agentSessionId ? CLAUDE_DESIGN_PROMPT : ""));
      if (initialPrompt && assistant === "antigravity") args.push("--prompt-interactive", initialPrompt.slice(0, 50_000));
      else if (initialPrompt && ((!threadId && !agentSessionId) || memory.initial)) args.push(initialPrompt.slice(0, 50_000));
    }
    if (preSpawn) { const reason = await preSpawn(); if (reason) throw new Error(reason); }
    await this.spawn(args, { profileId: profileId ?? (replaceId ? this.store.get(replaceId)?.profileId : null) });
    this.deliverWhenReady(id, generic?.typed);
    if (replaceId) await this.clearHistory(id);
    await this.applyScrollDefaults();
    if (assistant !== "shell") void this.acceptTrustPrompt(id).catch(() => {});

    const entry = {
      ...previous,
      ...agentIdentity(id, { ...(previous || {}), ...(agentId ? { agentId } : {}), agentAliases: [...(previous?.agentAliases || []), ...agentAliases], migratedFrom: migratedFrom || previous?.migratedFrom || null, profileId }, this.store),
      name: String(name || assistant).trim().slice(0, 60) || assistant,
      description: String(description || "").trim().slice(0, 1000) || null,
      assistant,
      claudeAccountId: accountId,
      codexAccountId: codexAccount,
      engineAccountId: engineAccount,
      ...(custom ? { customCommand: custom } : {}),
      accountSessionGuard: Boolean(newClaudeSessionId),
      ...(model ? { model: String(model) } : previous ? { model: null } : {}),
      cwd: resolvedCwd,
      createdAt: previous?.createdAt || new Date().toISOString(),
      migratedFrom: migratedFrom || previous?.migratedFrom || null,
      ...(previous ? { migrationState: "complete", migrationError: null, migrationTarget: assistant, migratedTo: null, switchedFrom: previous.assistant, switchedAt: new Date().toISOString(), threadId: null, agentSessionId: null, conversationId: null, transcriptPath: null } : {}),
      yolo: unrestricted,
      runningYolo: unrestricted,
      permissionMode: mode,
      runningPermissionMode: mode,
      permissionRestartPending: false,
      projectLogo: projectLogo !== null && projectLogo !== undefined ? Boolean(projectLogo) : Boolean(projectId),
      projectId: projectId || null,
      profileId: profileId || null,
      shared: Boolean(shared),
      favorite: Boolean(favorite),
      autoRestore: true,
      ...(autonomyState ? { autonomy: { ...autonomyState, appliedLevel: autonomyState.level } } : {}),
      ...(restrictionState ? { restrictions: restrictionState } : {}),
      ...(missionParent ? { missionParent: String(missionParent) } : {}),
      agentState: prompt || (assistant === "claude-design" && !agentSessionId) ? "working" : "available",
      agentStateUpdatedAt: new Date().toISOString(),
      ...(threadId ? { threadId: String(threadId) } : {}),
      ...(agentSessionId ? { agentSessionId: String(agentSessionId) } : {}),
      ...(newClaudeSessionId ? { agentSessionId: newClaudeSessionId } : {}),
      ...(transcriptPath ? { transcriptPath: String(transcriptPath) } : {}),
    };
    await this.store.set(id, entry);
    return { id, ...entry, managed: true };
  }

  async capture(id, lines = 120) {
    if (!validSessionId(id)) return "";
    try {
      const depth = Math.max(20, Math.min(500, lines));
      return (await this.cachedRead(`capture:${depth}|${id}`, () => this.queueCapture(["-t", id, "-S", `-${depth}`]))).stdout;
    } catch {
      return "";
    }
  }

  // Lancer un tmux par terminal saturait le serveur (60 agents relus en boucle): les lectures
  // demandees dans la meme milliseconde partent en une seule commande tmux.
  queueCapture(target) {
    this.captureQueue ??= [];
    return new Promise((resolve, reject) => {
      this.captureQueue.push({ target, resolve, reject });
      if (this.captureQueue.length === 1) setTimeout(() => this.flushCaptures(), 2);
    });
  }

  async flushCaptures() {
    const queue = this.captureQueue.splice(0);
    for (let index = 0; index < queue.length; index += 25) this.captureChunk(queue.slice(index, index + 25));
  }

  async captureChunk(chunk) {
    const single = (item) => this.run(["capture-pane", "-p", ...item.target]).then(item.resolve, item.reject);
    if (chunk.length === 1) return single(chunk[0]);
    const separator = `@@NOYAU-CAPTURE-${process.pid}-${Date.now()}@@`;
    const args = chunk.flatMap((item, index) => [...(index ? [";"] : []), "capture-pane", "-p", ...item.target, ";", "display-message", "-p", separator]);
    try {
      const { stdout } = await this.run(args);
      const parts = stdout.split(`${separator}\n`);
      if (parts.length < chunk.length) throw new Error("capture groupée incomplète");
      chunk.forEach((item, index) => item.resolve({ stdout: parts[index] }));
    } catch {
      // Un terminal ferme entre-temps fait echouer tout le lot: on relit chacun a part.
      await Promise.all(chunk.map(single));
    }
  }

  // Avec couleurs: distingue une suggestion estompée d'un vrai brouillon.
  async captureStyled(id) {
    if (!validSessionId(id)) return "";
    try {
      return (await this.cachedRead(`styled|${id}`, () => this.run(["capture-pane", "-e", "-p", "-t", `=${id}:0.0`]))).stdout;
    } catch {
      return "";
    }
  }

  async captureVisible(id) {
    if (!validSessionId(id)) return "";
    try {
      return (await this.cachedRead(`visible|${id}`, () => this.queueCapture(["-t", `=${id}:0.0`]))).stdout;
    } catch {
      return "";
    }
  }

  // Les interfaces d'agent avalent une entree envoyee dans la foulee du texte: elles la prennent
  // pour la fin d'un collage. On laisse la saisie se poser avant de valider.
  async sendKeys(id, keys) {
    for (const key of keys) {
      await this.run(key.literal ? ["send-keys", "-t", id, "-l", "--", key.literal] : ["send-keys", "-t", id, key.key]);
      await wait(key.literal ? 350 : 120);
    }
  }

  // Autorisation de dossier au demarrage: on lit le menu et on repond oui, sinon l'agent
  // reste bloque et le prompt de passation n'est jamais traite. Un premier lancement enchaîne
  // plusieurs écrans (thème, notes de sécurité, dossier, mode sans permission, Chrome) : chaque
  // réponse rouvre une courte fenêtre de surveillance pour l'écran suivant.
  async acceptTrustPrompt(id, { attempts = 60, delay = 700, maxAnswers = 6 } = {}) {
    let last = null, answers = 0;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      await wait(delay);
      const answer = resolveTrustPrompt(await this.captureVisible(id));
      if (!answer) continue;
      for (const key of answer.keys) {
        await this.run(key.literal ? ["send-keys", "-t", id, "-l", "--", key.literal] : ["send-keys", "-t", id, key.key]);
        await wait(120);
      }
      last = answer.label || true;
      if (answer.label === "Claude in Chrome" || (answers += 1) >= maxAnswers) return last;
      attempt = Math.min(attempt, attempts - 15);
    }
    return last;
  }

  // Les envois automatiques d'un meme agent passent l'un apres l'autre et attendent la fin
  // du brouillon de l'utilisateur (inputGate), sauf action explicite de sa part (force).
  async submit(id, text, { force = false } = {}) {
    if (!await this.exists(id)) throw new Error("Session introuvable.");
    const data = String(text || "").trim().slice(0, 50_000);
    if (!data) throw new Error("Message vide.");
    return this.withSubmitLock(id, async () => {
      // Agent en veille (RAM) : on le relance sur sa conversation avant de lui écrire.
      await this.wakeIfAsleep(id);
      if (!force) await this.inputGate?.waitFree(id);
      for (const args of batchTmuxCommands(submitTextCommands(id, this.store?.get(id)?.assistant, data))) await this.run(args);
      await wait(data.length > 200 ? 600 : 350);
      await this.run(["send-keys", "-t", id, "C-m"]);
      return this.confirmSubmit(id, data);
    });
  }

  // Entrée avalée (CLI encore occupé à absorber le collage) : le texte resterait tapé sans partir.
  async confirmSubmit(id, text, options = {}) {
    return confirmSubmitted({ capture: () => this.captureVisible(id), pressEnter: () => this.run(["send-keys", "-t", id, "C-m"]), text, assistant: this.store?.get(id)?.assistant, ...options });
  }

  // Un seul réveil par agent même si plusieurs messages arrivent pendant la relance.
  async wakeIfAsleep(id) {
    if (!this.store?.get(id)?.hibernatedAt || !this.wake) return false;
    this.waking ||= new Map();
    if (!this.waking.has(id)) this.waking.set(id, (async () => { await this.wake(id); await this.waitReady(id); })().finally(() => this.waking.delete(id)));
    await this.waking.get(id);
    return true;
  }

  // Met un agent au repos en veille : le CLI est arrêté (sa RAM est rendue), la conversation reste sur disque.
  async hibernate(id) {
    const metadata = this.store.get(id);
    if (!metadata || metadata.hibernatedAt || !["claude", "codex"].includes(metadata.assistant)) return false;
    if (this.memory) await this.memory.capture(id, metadata).catch(() => {});
    await this.run(["respawn-pane", "-k", "-t", `=${id}:0.0`, "sh", "-c", HIBERNATE_SCREEN]);
    await this.store.set(id, { ...this.store.get(id), hibernatedAt: new Date().toISOString() });
    return true;
  }

  // Attend que le CLI relancé affiche sa zone de saisie (au plus 60 s).
  async waitReady(id, { timeoutMs = 60_000 } = {}) {
    const started = Date.now();
    await wait(2500);
    while (Date.now() - started < timeoutMs) {
      const screen = await this.captureVisible(id).catch(() => "");
      if (/^\s*[❯›>]\s/m.test(screen) && !/esc to interrupt|Resuming|Loading/i.test(screen)) return true;
      await wait(800);
    }
    return false;
  }

  async withSubmitLock(id, operation) {
    this.submitQueues ||= new Map();
    const previous = this.submitQueues.get(id) || Promise.resolve();
    const run = previous.catch(() => {}).then(operation);
    const tail = run.catch(() => {});
    this.submitQueues.set(id, tail);
    tail.then(() => { if (this.submitQueues.get(id) === tail) this.submitQueues.delete(id); });
    return run;
  }

  async restartAgent({ id, assistant, model = null, cwd, threadId, yolo = false, resume = true }) {
    if (!validSessionId(id) || !launchableAssistant(assistant)) throw new Error("Agent invalide pour redémarrage.");
    this.assertAgentsAllowed(this.store.get?.(id)?.profileId, this.store.get?.(id)?.assistant);
    this.assertLaunchAllowed(this.store.get?.(id)?.profileId, { cwd: cwd || this.store.get?.(id)?.cwd || null, projectId: this.store.get?.(id)?.projectId || null });
    if (yolo && !this.fullAllowed(this.store.get?.(id)?.profileId)) yolo = false;
    const workingDirectory = path.resolve(cwd || this.workspaceRoot);
    // Un terminal n'a pas de conversation a reprendre: on relance simplement le shell.
    if (assistant === "shell") { await this.spawn(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id)]); await this.clearHistory(id); return undefined; }
    const before = { ...this.store.get?.(id), assistant, cwd: workingDirectory };
    if (before.hibernatedAt) await this.store.set(id, { ...this.store.get(id), hibernatedAt: null });
    // Changement de dossier de compte: l'ancien Claude écrit encore son fil en mourant, on l'arrête avant de copier.
    if (assistant === "claude" && before.transcriptPath && before.claudeAccountId && this.claudeConfigForAccount && !before.transcriptPath.startsWith(`${this.claudeConfigForAccount(before.claudeAccountId)}${path.sep}`)) {
      await this.run(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, "sleep", "120"]).catch(() => {});
      await wait(800);
    }
    const metadata = await this.bindClaudeAccount(id, before);
    const level = launchPlan({ assistant, model, autonomy: metadata.autonomy, restrictions: metadata.restrictions, effort: metadata.engineEffort });
    const launchModel = level.model;
    // yolo vrai = accès complet ; sinon le mode enregistré (supervisé pour les anciennes sessions).
    const mode = yolo ? "full" : permissionModeOf({ ...metadata, yolo: false, permissionMode: metadata.permissionMode === "full" ? null : metadata.permissionMode });
    if (this.memory) await this.memory.capture(id, metadata);
    const memory = await this.memoryLaunch(id, metadata);
    if (isGenericEngine(assistant)) {
      const generic = this.genericCommand(assistant, metadata, { id, model: launchModel, yolo, resume, sessionId: threadId || metadata.agentSessionId || null, prompt: memory.initial });
      await this.spawn(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id), ...(metadata.engineAccountId ? await this.launchEnvironment(assistant, null, null, metadata.engineAccountId) : []), ...generic.command]);
      await this.clearHistory(id);
      this.deliverWhenReady(id, generic.typed);
      void this.acceptTrustPrompt(id).catch(() => {});
      return undefined;
    }
    if (assistant === "antigravity") {
      const args = ["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id), ...(metadata.engineAccountId ? await this.launchEnvironment(assistant, null, null, metadata.engineAccountId) : []), this.commands.antigravity, ...this.antigravityArgs];
      args.push(...memory.args);
      if (launchModel) args.push("--model", String(launchModel));
      if (yolo) args.push("--dangerously-skip-permissions");
      else args.push(...permissionArgs("antigravity", mode));
      if (resume) {
        if (threadId || metadata.conversationId) args.push("--conversation", String(threadId || metadata.conversationId));
        else if (!this.memory) args.push("--continue");
      }
      if (memory.initial) args.push("--prompt-interactive", memory.initial);
      await this.spawn(args);
      await this.clearHistory(id);
      void this.acceptTrustPrompt(id).catch(() => {});
      return undefined;
    }
    const args = ["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id), ...await this.launchEnvironment(assistant, metadata.claudeAccountId, metadata.codexAccountId), this.commands[assistant]];
    if (assistant === "codex") {
      args.push("--no-alt-screen");
      if (yolo) args.push("--yolo");
      else args.push(...permissionArgs("codex", mode));
      if (launchModel) args.push("-m", String(launchModel));
      args.push(...CODEX_LAUNCH_CONFIG, ...this.codexCompactArgs(), ...level.args);
      args.push(...memory.args);
      if (yolo) args.push("--dangerously-bypass-hook-trust");
      if (resume && (!this.memory || (threadId && await this.codexThreadResumable(threadId)))) {
        args.push("resume");
        args.push(threadId && await this.codexThreadResumable(threadId) ? String(threadId) : "--last");
      }
      if (memory.initial) args.push(memory.initial);
    } else {
      if (launchModel && assistant === "claude") args.push("--model", String(launchModel));
      if (assistant === "claude") args.push(...level.args);
      args.push(...(await this.agentSettingsArgs(id, metadata.claudeAccountId)), ...claudeChromeArgs());
      args.push(...memory.args);
      if (yolo) args.push("--dangerously-skip-permissions");
      else args.push(...permissionArgs(assistant, mode));
      if (resume) {
        if (threadId) args.push("--resume", String(threadId));
        else if (assistant === "claude-design") args.push(CLAUDE_DESIGN_PROMPT);
        else if (!this.memory) args.push("--continue");
      } else if (assistant === "claude-design") {
        args.push(CLAUDE_DESIGN_PROMPT);
      }
    }
    await this.spawn(args);
    // respawn-pane garde l'historique du pane: sans ca, le scroll remonte dans l'ancienne conversation.
    await this.clearHistory(id);
    void this.acceptTrustPrompt(id).catch(() => {});
    const latest = this.store.get?.(id);
    if (latest?.autonomy && latest.autonomy.appliedLevel !== metadata.autonomy?.level) await this.store.set(id, { ...latest, autonomy: { ...latest.autonomy, appliedLevel: metadata.autonomy?.level ?? latest.autonomy.appliedLevel } });
  }

  async clearHistory(id) {
    if (!validSessionId(id)) return;
    try {
      await this.run(["clear-history", "-H", "-t", `=${id}:0.0`]);
    } catch {
      try {
        await this.run(["clear-history", "-t", `=${id}:0.0`]);
      } catch {}
    }
  }

  async kill(id) {
    if (!validSessionId(id) || !id.startsWith("noyau-")) throw new Error("Seules sessions Noyau peuvent être arrêtées.");
    const current = this.store.get(id);
    if (current) await this.store.set(id, { ...current, autoRestore: false, stopRequestedAt: new Date().toISOString() });
    try {
      await this.run(["kill-session", "-t", `=${id}`]);
    } catch (error) {
      if (!/can't find session|no server running|failed to connect|error connecting/i.test(error.stderr || error.message)) throw error;
    }
    await this.store.remove(id);
    this.onStopped?.(id);
  }
}
