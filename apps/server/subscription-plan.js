// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Subscription plan badge shared by every engine and account: { id, label } or null.
//
// Contract for an engine or connector that wants a badge:
// - Read the plan only from data Noyau already has: a local auth/config file of the CLI, or a field
//   of a quota/status response that is fetched anyway. Never call a third party just for the plan.
// - Never return, store or log a token: decode what is needed and keep only the plan id.
// - Unknown plan -> null; the interface then shows no badge (never "Unknown").
// - Built-in engines expose it as `plan` on their quota and account entries (see claude-quota.js,
//   codex-quota.js, codex-accounts.js). Registry connectors declare it in engine-registry.js:
//     plan: { file: ".tool/auth.json", field: "account.plan", labels: { pro: "Pro" } }  // JSON under $HOME
//     plan: { status: /plan:\s*(?<plan>[\w -]+)/i }                                    // login.status output
// Antigravity: agy 1.5 keeps the tier server-side only (not in /usage nor in its files), so no badge.
import fs from "node:fs/promises";
import path from "node:path";

const ID = /^[a-z0-9_]{1,40}$/;
const IGNORED = new Set(["unknown", "none", "null", "undefined", "default"]);

const titleCase = (id) => id.split("_").filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");

// Normalizes any engine's plan; label defaults to the title-cased id ("max_5x" -> "Max 5x").
export function planBadge(id, label = null) {
  const key = String(id ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!ID.test(key) || IGNORED.has(key)) return null;
  const text = typeof label === "string" ? label.trim() : "";
  return { id: key, label: text && text.length <= 30 && !/[\x00-\x1f\x7f]/.test(text) ? text : titleCase(key) };
}

// Older clients and cached responses may still carry the label as a plain string.
export const planText = (plan) => (typeof plan === "string" ? plan : plan?.label) || null;

function maxPlan(tier) {
  const size = String(tier || "").toLowerCase().match(/max_(\d+x)/)?.[1];
  return size ? planBadge(`max_${size}`, `Max ${size}`) : planBadge("max", "Max");
}

// Claude: the organization profile (~/.claude.json) wins, since auth status and the credentials file
// can keep an older token's plan. credentials = claudeAiOauth of .credentials.json (token ignored).
/** @param {{ status?: any, profile?: any, credentials?: any }} [input] */
export function claudePlan({ status = {}, profile = null, credentials = null } = {}) {
  const type = String(profile?.organizationType || "").toLowerCase();
  if (type === "claude_pro") return planBadge("pro", "Pro");
  if (type === "claude_max") return maxPlan(profile?.organizationRateLimitTier);
  if (type === "claude_team") return planBadge("team", "Team");
  if (type === "claude_enterprise") return planBadge("enterprise", "Enterprise");
  const raw = String(status?.planTier || status?.subscriptionType || credentials?.subscriptionType || "").trim().toLowerCase();
  if (raw === "max") return maxPlan(credentials?.rateLimitTier || status?.rateLimitTier);
  return /^[a-z0-9_]{2,30}$/.test(raw) ? planBadge(raw) : null;
}

const CODEX_LABELS = { free: "Free", go: "Go", plus: "Plus", pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise", edu: "Edu", education: "Edu" };
const codexPlan = (id) => planBadge(id, CODEX_LABELS[String(id ?? "").trim().toLowerCase()] || null);

// account/rateLimits/read result or a session's rate_limits event: planType / plan_type.
export function codexPlanFromRateLimits(result) {
  const snapshot = result?.rateLimitsByLimitId?.codex || result?.rateLimits || result;
  return codexPlan(snapshot?.planType ?? snapshot?.plan_type);
}

// ~/.codex/auth.json: only the plan claim of the ChatGPT id token is read; API-key logins have no plan.
export function codexPlanFromAuth(auth) {
  const token = auth?.tokens?.id_token;
  if (typeof token !== "string" || String(auth?.auth_mode || "").toLowerCase() === "apikey") return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] || "", "base64url").toString("utf8"));
    return codexPlan(claims?.["https://api.openai.com/auth"]?.chatgpt_plan_type);
  } catch { return null; }
}

async function readJson(file) {
  try { const value = JSON.parse(await fs.readFile(file, "utf8")); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}

export const readCodexHomePlan = async (home) => (home ? codexPlanFromAuth(await readJson(path.join(home, "auth.json"))) : null);

const field = (value, dotted) => String(dotted || "").split(".").filter(Boolean).reduce((node, key) => (node && typeof node === "object" ? node[key] : undefined), value);

// Registry connector: `plan` declaration of engine-registry.js, applied to data already at hand.
/**
 * @param {any} engine
 * @param {{ home?: string, statusText?: string }} [options]
 */
export async function registryPlan(engine, { home, statusText = "" } = {}) {
  const spec = engine?.plan;
  if (!spec) return null;
  const label = (id) => planBadge(id, spec.labels?.[String(id ?? "").trim().toLowerCase()] || null);
  if (spec.status instanceof RegExp) {
    const match = String(statusText).match(spec.status);
    return label(match?.groups?.plan ?? match?.[1]);
  }
  if (spec.file && home) {
    const file = path.resolve(home, spec.file);
    if (!file.startsWith(`${path.resolve(home)}${path.sep}`)) return null;
    const value = field(await readJson(file), spec.field);
    return typeof value === "string" ? label(value) : null;
  }
  return null;
}
