// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CACHE_MS = 30 * 60 * 1000;
const ALL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

// Claude Code n'a pas de commande pour lister ses modèles: familles connues, versions lues dans son binaire.
const CLAUDE_FAMILIES = [
  { family: "fable", label: "Fable", version: "5.1", defaultEffort: "high", note: "Le plus puissant, pour les tâches les plus dures et longues", cost: 4 },
  { family: "opus", label: "Opus", version: "5.5", defaultEffort: "medium", note: "Pour le quotidien et les tâches complexes", cost: 3 },
  { family: "sonnet", label: "Sonnet", version: "5.5", defaultEffort: "medium", note: "Efficace pour les tâches courantes", cost: 2 },
  { family: "haiku", label: "Haiku", version: "5.5", defaultEffort: "medium", note: "Le plus rapide, pour les réponses simples", cost: 1 },
];
const CLAUDE_MODEL_ID = /claude-(fable|opus|sonnet|haiku)-(\d{1,2})-(\d{1,2})(?![\d-])/g;

// Dernière version de chaque famille citée par le binaire: un nouveau modèle (Fable 5.2…) apparaît sans modifier Noyau.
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

// Coût relatif estimé d'après la gamme et le descriptif éditeur: Codex ne publie aucun prix dans son cache.
const CODEX_FAMILIES = [
  [/luna/i, "Rapide et économique, pour les tâches simples", 1],
  [/terra/i, "Équilibré, pour le travail courant", 2],
  [/sol/i, "Polyvalent, pour le code et le quotidien", 3],
  [/astra/i, "Le plus puissant, pour le travail le plus exigeant", 4],
];

const EFFORT_SUFFIX = /^(.+)-(low|medium|high|xhigh|max)$/;
const LABEL_SUFFIX = /\s*\((?:low|medium|high|xhigh|max)\)\s*$/i;

// Antigravity encode l'effort dans l'identifiant du modèle: gemini-4-argon-high.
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
      note: family ? `${family[1]}${older ? " · ancienne génération" : ""}` : model.description || null,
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

// Claude ne publie nulle part son modèle par défaut: le dernier tour de l'agent dit lequel il utilise vraiment.
export async function transcriptModel(file) {
  if (!file) return null;
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    return [...buffer.toString("utf8").matchAll(/"model":"(claude-[^"]+)"/g)].at(-1)?.[1] || null;
  } finally {
    await handle.close();
  }
}

export function composeModel(entry, effort) {
  return entry?.composed && effort ? `${entry.id}-${effort}` : entry?.id || null;
}

// Retrouve modèle et effort depuis ce qui est stocké sur l'agent.
export function currentSelection(models, session, assistant, defaults) {
  const stored = session?.model ? String(session.model) : null;
  const effort = session?.engineEffort?.engine === assistant ? session.engineEffort.level : null;
  if (!stored) return { model: null, effort, label: defaultModelEntry(models, defaults)?.label || defaults?.label || null, defaultEffort: defaults?.effort || null };
  const exact = models.find((model) => model.id === stored);
  if (exact) return { model: exact.id, effort, label: exact.label };
  const match = stored.match(EFFORT_SUFFIX);
  const composed = match && models.find((model) => model.composed && model.id === match[1]);
  if (composed) return { model: composed.id, effort: match[2], label: composed.label };
  const family = models.find((model) => stored.toLowerCase().includes(model.family || model.id));
  return { model: family?.id || stored, effort, label: family?.label || stored };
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
        // Codex écrit ce cache à son premier lancement : avant, la liste est vide au lieu d'une erreur.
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

  // Lu une fois par version installée (binaire de ~300 Mo): grep extrait seulement les identifiants,
  // suivis d'un caractère pour écarter les dates (claude-opus-4-20250514 n'est pas un Opus 4.20).
  async claudeModels() {
    const binary = await this.run("sh", ["-c", "readlink -f \"$(command -v claude)\""], { timeout: 5000 }).then(({ stdout }) => stdout.trim(), () => "");
    if (binary && this.claudeModelCache?.binary === binary) return this.claudeModelCache.models;
    const text = binary ? await this.run("grep", ["-aoE", "claude-(fable|opus|sonnet|haiku)-[0-9]{1,2}-[0-9]{1,2}[^0-9-]", binary], { timeout: 30000, maxBuffer: 16 * 1024 * 1024 }).then(({ stdout }) => stdout, () => "") : "";
    const models = claudeModelsFrom(text);
    if (binary && text) this.claudeModelCache = { binary, models };
    return models;
  }

  async options(engine) {
    // Les moteurs du registre gèrent leur propre cache, vidé par « Vérifier ».
    if (this.providers?.entry(engine)) return this.providers.options(engine);
    const cached = this.cache.get(engine);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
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
