// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Engines and models an agent is allowed to use. Pure, no dependencies: tmux.js reads it on every launch,
// so the ban is enforced here, whatever path restarts the agent.
import { AUTONOMY_LEVELS, launchLevel, levelLaunch, validLevel } from "./autonomy.js";
import { GENERIC_ENGINES } from "./engine-registry.js";

// Registry engines come after the three original ones: the order is the fallback order (agent-tools).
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

// Claude Design picks its own model: an agent limited to certain Claude models cannot use it.
export function assertDesignAllowed(restrictions) {
  assertEngineAllowed(restrictions, "claude-design");
  if (restrictions?.models?.claude?.length) throw new RestrictionError(`Claude Design unavailable: this agent is restricted to models ${restrictions.models.claude.join(", ")}.`);
}

// The engine actually consumed: Claude Design runs on the Claude quota, a terminal has none.
export function engineOf(assistant) {
  if (assistant === "claude-design") return "claude";
  return RESTRICTABLE_ENGINES.includes(assistant) ? assistant : null;
}

export function normalizeRestrictions(value) {
  if (value === null || value === undefined || value === false) return null;
  if (!Array.isArray(value.engines)) throw new Error("Invalid restriction: list of engines expected.");
  const engines = [...new Set(value.engines.map(String))];
  if (!engines.length) throw new Error("Invalid restriction: at least one engine must remain allowed.");
  const unknown = engines.find((engine) => !RESTRICTABLE_ENGINES.includes(engine));
  if (unknown) throw new Error(`Unknown engine: ${unknown}.`);
  const models = {};
  for (const engine of engines) {
    const list = value.models?.[engine];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) throw new Error(`Invalid restriction: list of models expected for ${engine}.`);
    const clean = [...new Set(list.map((item) => String(item).trim()).filter(Boolean))];
    const bad = clean.find((item) => !MODEL_ID.test(item));
    if (bad) throw new Error(`Invalid model: ${bad}.`);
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
  if (!engineAllowed(restrictions, assistant)) throw new RestrictionError(`Engine not allowed for this agent: ${assistant}. Allowed: ${restrictions.engines.join(", ")}.`);
}

// "sonnet" and "claude-sonnet-5-5" denote the same tier: the short name covers its whole family.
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

// With no model requested the CLI would use its default, which may be banned: force the first allowed one.
// strict rejects an explicitly requested model; otherwise (restart) fall back to an allowed model.
export function resolveModel(restrictions, assistant, model, { strict = false } = {}) {
  const allowed = restrictions?.models?.[engineOf(assistant)];
  if (!allowed?.length) return model || null;
  if (model) {
    const match = matchAllowed(allowed, assistant, model);
    if (match) return match;
    if (strict) throw new RestrictionError(`Model not allowed for this agent: ${model}. Allowed: ${allowed.join(", ")}.`);
  }
  return allowed[0];
}

// Slider steps: Claude switches model, Codex only changes effort, on the enforced model.
export function allowedLevels(restrictions, assistant) {
  if (!restrictions) return [...AUTONOMY_LEVELS];
  if (engineOf(assistant) !== "claude") return [...AUTONOMY_LEVELS];
  return AUTONOMY_LEVELS.filter((level) => modelAllowed(restrictions, assistant, levelLaunch("claude", { enabled: true, level }).model));
}

// The allowed step closest to the requested one, the cheaper one on a tie.
export function closestLevel(restrictions, assistant, level) {
  const allowed = allowedLevels(restrictions, assistant);
  const chosen = validLevel(level);
  if (allowed.includes(chosen) || !allowed.length) return chosen;
  const rank = AUTONOMY_LEVELS.indexOf(chosen);
  return [...allowed].sort((a, b) => Math.abs(AUTONOMY_LEVELS.indexOf(a) - rank) - Math.abs(AUTONOMY_LEVELS.indexOf(b) - rank) || AUTONOMY_LEVELS.indexOf(a) - AUTONOMY_LEVELS.indexOf(b))[0];
}

// Single decision point for all launches: creation, switch, restart, boot resume, /fresh.
// Antigravity carries the effort in its model identifier. The autonomy level still controls the effort.
function effortArgs(assistant, effort, autonomy) {
  if (autonomy?.enabled || effort?.engine !== assistant || !EFFORT_ID.test(String(effort.level || ""))) return [];
  if (assistant === "claude") return ["--effort", effort.level];
  if (assistant === "codex") return ["-c", `model_reasoning_effort=${effort.level}`];
  return [];
}

export function launchPlan({ assistant, model = null, autonomy = null, restrictions = null, strict = false, effort = null }) {
  assertEngineAllowed(restrictions, assistant);
  const wanted = launchLevel(autonomy);
  const effective = wanted ? { enabled: true, level: closestLevel(restrictions, assistant, wanted) } : null;
  const level = levelLaunch(assistant, effective);
  return { model: resolveModel(restrictions, assistant, level.model || model, { strict: strict && !level.model }), args: [...level.args, ...effortArgs(assistant, effort, effective)] };
}
