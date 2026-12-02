// SPDX-License-Identifier: AGPL-3.0-only
// Moteurs et modèles permis à un agent. Pur et sans dépendance: tmux.js le lit à chaque lancement,
// c'est donc ici que l'interdiction s'applique, quel que soit le chemin qui relance l'agent.
import { AUTONOMY_LEVELS, levelLaunch, validLevel } from "./autonomy.js";
import { GENERIC_ENGINES } from "./engine-registry.js";

// Les moteurs du registre viennent après les trois historiques : l'ordre sert de repli (agent-tools).
export const RESTRICTABLE_ENGINES = ["claude", "codex", "antigravity", ...GENERIC_ENGINES];
const MODEL_ID = /^[a-zA-Z0-9._:/-]{1,100}$/;
const EFFORT_ID = /^[a-z]{1,20}$/;
const CLAUDE_FAMILIES = ["haiku", "sonnet", "opus", "fable"];
const family = (model) => CLAUDE_FAMILIES.find((name) => String(model).toLowerCase().includes(name)) || null;

export class RestrictionError extends Error {
  constructor(message) {
    super(message);
    this.name = "RestrictionError";
    this.statusCode = 403;
  }
}

// Claude Design choisit son modèle lui-même: un agent limité à certains modèles Claude ne peut pas s'en servir.
export function assertDesignAllowed(restrictions) {
  assertEngineAllowed(restrictions, "claude-design");
  if (restrictions?.models?.claude?.length) throw new RestrictionError(`Claude Design indisponible : cet agent est limité aux modèles ${restrictions.models.claude.join(", ")}.`);
}

// Le moteur réellement consommé: Claude Design vit sur le quota Claude, un terminal n'en a aucun.
export function engineOf(assistant) {
  if (assistant === "claude-design") return "claude";
  return RESTRICTABLE_ENGINES.includes(assistant) ? assistant : null;
}

export function normalizeRestrictions(value) {
  if (value === null || value === undefined || value === false) return null;
  if (!Array.isArray(value.engines)) throw new Error("Restriction invalide : liste de moteurs attendue.");
  const engines = [...new Set(value.engines.map(String))];
  if (!engines.length) throw new Error("Restriction invalide : au moins un moteur doit rester autorisé.");
  const unknown = engines.find((engine) => !RESTRICTABLE_ENGINES.includes(engine));
  if (unknown) throw new Error(`Moteur inconnu : ${unknown}.`);
  const models = {};
  for (const engine of engines) {
    const list = value.models?.[engine];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) throw new Error(`Restriction invalide : liste de modèles attendue pour ${engine}.`);
    const clean = [...new Set(list.map((item) => String(item).trim()).filter(Boolean))];
    const bad = clean.find((item) => !MODEL_ID.test(item));
    if (bad) throw new Error(`Modèle invalide : ${bad}.`);
    if (clean.length) models[engine] = clean.slice(0, 30);
  }
  return { engines, models };
}

export function engineAllowed(restrictions, assistant) {
  if (!restrictions) return true;
  const engine = engineOf(assistant);
  return Boolean(engine) && restrictions.engines.includes(engine);
}

export function assertEngineAllowed(restrictions, assistant) {
  if (!engineAllowed(restrictions, assistant)) throw new RestrictionError(`Moteur interdit pour cet agent : ${assistant}. Autorisés : ${restrictions.engines.join(", ")}.`);
}

// « sonnet » et « claude-sonnet-5-5 » désignent le même cran: le nom court vaut pour toute sa famille.
function matchAllowed(allowed, assistant, model) {
  const wanted = String(model);
  const exact = allowed.find((item) => item === wanted);
  if (exact) return exact;
  if (engineOf(assistant) !== "claude") return null;
  const wantedFamily = family(wanted);
  if (!wantedFamily) return null;
  const bare = (item) => CLAUDE_FAMILIES.includes(item.toLowerCase());
  return allowed.find((item) => family(item) === wantedFamily && (bare(item) || bare(wanted))) || null;
}

export function modelAllowed(restrictions, assistant, model) {
  const allowed = restrictions?.models?.[engineOf(assistant)];
  if (!allowed?.length) return true;
  return Boolean(model) && Boolean(matchAllowed(allowed, assistant, model));
}

// Sans modèle demandé la CLI prendrait son défaut, peut-être interdit: on impose le premier autorisé.
// strict refuse un modèle explicitement demandé; sinon (relance) on retombe sur un modèle permis.
export function resolveModel(restrictions, assistant, model, { strict = false } = {}) {
  const allowed = restrictions?.models?.[engineOf(assistant)];
  if (!allowed?.length) return model || null;
  if (model) {
    const match = matchAllowed(allowed, assistant, model);
    if (match) return match;
    if (strict) throw new RestrictionError(`Modèle interdit pour cet agent : ${model}. Autorisés : ${allowed.join(", ")}.`);
  }
  return allowed[0];
}

// Crans du curseur: Claude change de modèle, Codex seulement d'effort, sur le modèle imposé.
export function allowedLevels(restrictions, assistant) {
  if (!restrictions) return [...AUTONOMY_LEVELS];
  if (engineOf(assistant) !== "claude") return [...AUTONOMY_LEVELS];
  return AUTONOMY_LEVELS.filter((level) => modelAllowed(restrictions, assistant, levelLaunch("claude", { enabled: true, level }).model));
}

// Le cran permis le plus proche de celui demandé, à l'économie en cas d'égalité.
export function closestLevel(restrictions, assistant, level) {
  const allowed = allowedLevels(restrictions, assistant);
  const chosen = validLevel(level);
  if (allowed.includes(chosen) || !allowed.length) return chosen;
  const rank = AUTONOMY_LEVELS.indexOf(chosen);
  return [...allowed].sort((a, b) => Math.abs(AUTONOMY_LEVELS.indexOf(a) - rank) - Math.abs(AUTONOMY_LEVELS.indexOf(b) - rank) || AUTONOMY_LEVELS.indexOf(a) - AUTONOMY_LEVELS.indexOf(b))[0];
}

// Point unique de décision pour tous les lancements: création, bascule, relance, reprise au boot, /fresh.
// Antigravity porte l'effort dans son identifiant de modèle. Le niveau d'autonomie reste maître de l'effort.
function effortArgs(assistant, effort, autonomy) {
  if (autonomy?.enabled || effort?.engine !== assistant || !EFFORT_ID.test(String(effort.level || ""))) return [];
  if (assistant === "claude") return ["--effort", effort.level];
  if (assistant === "codex") return ["-c", `model_reasoning_effort=${effort.level}`];
  return [];
}

export function launchPlan({ assistant, model = null, autonomy = null, restrictions = null, strict = false, effort = null }) {
  assertEngineAllowed(restrictions, assistant);
  const effective = autonomy?.enabled ? { ...autonomy, level: closestLevel(restrictions, assistant, autonomy.level) } : autonomy;
  const level = levelLaunch(assistant, effective);
  return { model: resolveModel(restrictions, assistant, level.model || model, { strict: strict && !level.model }), args: [...level.args, ...effortArgs(assistant, effort, autonomy)] };
}
