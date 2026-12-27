// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { launchPlan } from "./agent-restrictions.js";

const execFileAsync = promisify(execFile);
const CACHE_MS = 30 * 60 * 1000;
const ALL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

// Claude Code has no command to list its models: known families, versions read from its binary.
const CLAUDE_FAMILIES = [
  { family: "fable", label: "Fable", version: "5.2", defaultEffort: "high", note: "Most powerful, for the hardest and longest tasks", cost: 4 },
  { family: "opus", label: "Opus", version: "5.6", defaultEffort: "medium", note: "For everyday and complex tasks", cost: 3 },
  { family: "sonnet", label: "Sonnet", version: "5.6", defaultEffort: "medium", note: "Efficient for routine tasks", cost: 2 },
  { family: "haiku", label: "Haiku", version: "5.5", defaultEffort: "medium", note: "Fastest, for simple answers", cost: 1 },
];
const CLAUDE_MODEL_ID = /claude-(fable|opus|sonnet|haiku)-(\d{1,2})-(\d{1,2})(?![\d-])/g;

// Latest version of each family named in the binary: a new model (Fable 5.2...) appears without changing Noyau.
export function claudeModelsFrom(text = "") {
  const latest = new Map();
  for (const [, family, major, minor] of String(text).matchAll(CLAUDE_MODEL_ID)) {
    const rank = Number(major) * 100 + Number(minor), current = latest.get(family);
    if (!current || rank > current.rank) latest.set(family, { rank, version: `${Number(major)}.${Number(minor)}`, id: `claude-${family}-${Number(major)}-${Number(minor)}` });
  }
  return CLAUDE_FAMILIES.map(({ family, label, version, ...rest }) => {
    const found = latest.get(family);
    return { id: found?.id || family, family, label: `${label} ${found?.version || version}`, efforts: ALL_EFFORTS, ...rest };
  });
}

// Relative cost estimated from the tier and the vendor description: Codex publishes no price in its cache.
const CODEX_FAMILIES = [
  [/luna/i, "Fast and economical for simple tasks", 1],
  [/terra/i, "Balanced for everyday work", 2],
  [/sol/i, "Versatile for coding and everyday tasks", 3],
  [/astra/i, "Most capable for demanding work", 4],
];

const EFFORT_SUFFIX = /^(.+)-(low|medium|high|xhigh|max)$/;
const LABEL_SUFFIX = /\s*\((?:low|medium|high|xhigh|max)\)\s*$/i;

// Antigravity encodes the effort in the model id: gemini-4-argon-high.
export function parseAntigravityModels(text) {
  const models = new Map();
  for (const line of String(text || "").split("\n")) {
    const [id, label] = line.split("\t").map((part) => part?.trim());
    if (!id || !label) continue;
    const match = id.match(EFFORT_SUFFIX);
    const base = match ? match[1] : id;
    const flash = /flash/i.test(base);
    const entry = models.get(base) || { id: base, label: label.replace(LABEL_SUFFIX, ""), efforts: [], defaultEffort: null, composed: Boolean(match), note: flash ? "Rapide" : null, cost: flash ? 1 : null };
    if (match) entry.efforts.push(match[2]);
    models.set(base, entry);
  }
  const rank = (effort) => ALL_EFFORTS.indexOf(effort);
  return [...models.values()].map((model) => {
    const efforts = model.efforts.sort((left, right) => rank(left) - rank(right));
    return { ...model, efforts, defaultEffort: efforts.includes("medium") ? "medium" : efforts[0] || null };
  });
}

export function parseCodexModels(text) {
  const parsed = JSON.parse(text);
  return (parsed.models || []).filter((model) => model.visibility === "list").map((model) => {
    const family = CODEX_FAMILIES.find(([pattern]) => pattern.test(model.slug));
    const older = /^(older|previous)/i.test(model.description || "");
    return {
      id: model.slug,
      label: model.display_name || model.slug,
      efforts: (model.supported_reasoning_levels || []).map((level) => level.effort).filter(Boolean),
      defaultEffort: model.default_reasoning_level || null,
      note: family ? `${family[1]}${older ? " · previous generation" : ""}` : model.description || null,
      cost: family?.[2] || null,
      contextTokens: model.context_window || null,
    };
  });
}

const tomlValue = (text, key) => text.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m"))?.[1] || null;

export function defaultModelEntry(models, defaults) {
  const label = String(defaults?.label || "").toLowerCase();
  return label ? models.find((model) => model.label.toLowerCase() === label || label.includes(model.id) || (model.family && label.includes(model.family))) || null : null;
}

const TRANSCRIPT_TAIL_BYTES = 256 * 1024;

// Claude publishes its default model nowhere: the agent's last turn says which one it really uses.
// Sub-agents run other models: their lines are not the agent's.
export async function transcriptTurn(file) {
  if (!file) return null;
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    for (const line of buffer.toString("utf8").split("\n").reverse()) {
      if (!line.includes('"model":"claude-')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const model = entry.message?.model;
      if (entry.type === "assistant" && !entry.isSidechain && String(model).startsWith("claude-")) return { model, at: Date.parse(entry.timestamp) };
    }
    return null;
  } finally {
    await handle.close();
  }
}

// Claude Code also takes its family aliases (opus, sonnet[1m]...) and picks that family's current model.
const CLAUDE_ALIAS = /^(?:default|opusplan|fable|opus|sonnet|haiku)(?:\[1m\])?$/i;
const normalizeName = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// What an agent asked for, matched to the engine's real list: id, id + effort (Antigravity), label or Claude alias.
// Returns the id to launch with, or null when the model does not exist for this engine.
export function matchModel(engine, models, requested) {
  const wanted = String(requested || "").trim();
  if (!wanted) return null;
  if (engine === "claude" && CLAUDE_ALIAS.test(wanted)) return wanted.toLowerCase();
  const base = wanted.replace(/\[1m\]$/i, "");
  const exact = models.find((model) => model.id === base || normalizeName(model.label) === normalizeName(base));
  if (exact) return base === wanted ? exact.id : `${exact.id}[1m]`;
  const suffixed = base.match(EFFORT_SUFFIX);
  const composed = suffixed && models.find((model) => model.composed && model.id === suffixed[1] && model.efforts.includes(suffixed[2]));
  return composed ? base : null;
}

export function unknownModelMessage(engine, models, requested) {
  const ids = models.map((model) => model.id);
  return `Unknown ${engine} model "${requested}". Available: ${ids.join(", ")}. List them with: node scripts/noyau-agent.mjs models ${engine}`;
}

export function composeModel(entry, effort) {
  return entry?.composed && effort ? `${entry.id}-${effort}` : entry?.id || null;
}

// The model the next launch passes: the one kept, unless the autonomy level or a restriction decides. Launch and display share it.
function launchModel(session, assistant) {
  try {
    return launchPlan({ assistant, model: session?.model || null, autonomy: session?.autonomy, restrictions: session?.restrictions }).model;
  } catch {
    return session?.model || null;
  }
}

function describeModel(models, id) {
  const exact = models.find((model) => model.id === id);
  if (exact) return { model: exact.id, label: exact.label };
  const match = id.match(EFFORT_SUFFIX);
  const composed = match && models.find((model) => model.composed && model.id === match[1]);
  if (composed) return { model: composed.id, effort: match[2], label: composed.label };
  const family = models.find((model) => id.toLowerCase().includes(model.family || model.id));
  return { model: family?.id || id, label: family?.label || id };
}

// The model of a Claude turn, named from its own id: an older version keeps its number.
function turnModel(models, turn) {
  const named = claudeModelsFrom(turn.model).find((model) => turn.model.includes(model.family));
  return named && models.some((model) => model.family === named.family) ? named : null;
}

// Model and effort of an agent: the choice the next launch passes, and, when its last turn is newer than that
// choice, the model really running. "differs" marks the two not agreeing.
export function currentSelection(models, session, assistant, defaults, turn = null) {
  const kept = launchModel(session, assistant);
  const effort = session?.engineEffort?.engine === assistant ? session.engineEffort.level : null;
  const chosen = kept
    ? { effort, ...describeModel(models, String(kept)) }
    : { model: null, effort, label: defaultModelEntry(models, defaults)?.label || defaults?.label || null, defaultEffort: defaults?.effort || null };
  const isStale = kept && turn && turn.at < Date.parse(session?.modelSince || "");
  const running = turn && !isStale ? turnModel(models, turn) : null;
  if (!running) return { ...chosen, differs: false };
  const differs = Boolean(kept) && !chosen.model.includes(running.family);
  return { ...chosen, label: running.label, differs, ...(differs ? { chosenLabel: chosen.label } : {}) };
}

export class EngineCatalog {
  constructor({ antigravityBinary, home = os.homedir(), run = execFileAsync, providers = null } = {}) {
    this.antigravityBinary = antigravityBinary;
    this.providers = providers;
    this.home = home;
    this.run = run;
    this.cache = new Map();
  }

  async load(engine) {
    if (this.providers?.entry(engine)) return this.providers.options(engine);
    if (engine === "claude") {
      const settings = await fs.readFile(path.join(this.home, ".claude", "settings.json"), "utf8").then(JSON.parse).catch(() => ({}));
      return { models: await this.claudeModels(), defaults: { label: settings.model || null, effort: settings.effortLevel || null } };
    }
    if (engine === "codex") {
      const [cache, config] = await Promise.all([
        // Codex writes this cache on first launch: before that, the list is empty instead of an error.
        fs.readFile(path.join(this.home, ".codex", "models_cache.json"), "utf8").catch((error) => error.code === "ENOENT" ? '{"models":[]}' : Promise.reject(error)),
        fs.readFile(path.join(this.home, ".codex", "config.toml"), "utf8").catch(() => ""),
      ]);
      const models = parseCodexModels(cache);
      const model = tomlValue(config, "model");
      return { models, defaults: { label: models.find((item) => item.id === model)?.label || model, effort: tomlValue(config, "model_reasoning_effort") } };
    }
    if (engine === "antigravity") {
      const { stdout } = await this.run(this.antigravityBinary, ["models"], { timeout: 20000 });
      const settings = await fs.readFile(path.join(this.home, ".gemini", "antigravity-cli", "settings.json"), "utf8").then(JSON.parse).catch(() => ({}));
      const label = String(settings.model || "");
      return { models: parseAntigravityModels(stdout), defaults: { label: label.replace(LABEL_SUFFIX, "") || null, effort: label.match(/\((\w+)\)\s*$/)?.[1]?.toLowerCase() || null } };
    }
    return { models: [], defaults: {} };
  }

  // Read once per installed binary (~300 MB): grep extracts only the ids,
  // followed by one character to rule out dates (claude-opus-4-20250514 is not an Opus 4.20).
  async claudeModels() {
    const binary = await this.run("sh", ["-c", "readlink -f \"$(command -v claude)\""], { timeout: 5000 }).then(({ stdout }) => stdout.trim(), () => "");
    // npm updates Claude Code in place: the path alone does not tell versions apart.
    const stat = binary ? await fs.stat(binary).catch(() => null) : null;
    const key = stat ? `${binary}:${stat.mtimeMs}:${stat.size}` : "";
    if (key && this.claudeModelCache?.key === key) return this.claudeModelCache.models;
    // Two screens asking at once share one scan of the binary.
    if (key && this.claudeModelScan?.key === key) return this.claudeModelScan.models;
    const scan = { key, models: this.scanClaudeModels(binary, key) };
    this.claudeModelScan = scan;
    try { return await scan.models; } finally { if (this.claudeModelScan === scan) this.claudeModelScan = null; }
  }

  async scanClaudeModels(binary, key) {
    const text = binary ? await this.run("grep", ["-aoE", "claude-(fable|opus|sonnet|haiku)-[0-9]{1,2}-[0-9]{1,2}[^0-9-]", binary], { timeout: 30000, maxBuffer: 16 * 1024 * 1024 }).then(({ stdout }) => stdout, () => "") : "";
    const models = claudeModelsFrom(text);
    if (key && text) this.claudeModelCache = { key, models };
    return models;
  }

  async options(engine) {
    // Registry engines manage their own cache, cleared by "Check".
    if (this.providers?.entry(engine)) return this.providers.options(engine);
    const cached = this.cache.get(engine);
    // Claude has its own cache, keyed on the binary: a timed one would hide an update.
    if (engine !== "claude" && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    try {
      const value = await this.load(engine);
      this.cache.set(engine, { at: Date.now(), value });
      return value;
    } catch (error) {
      if (cached) return cached.value;
      throw error;
    }
  }
}
