// SPDX-License-Identifier: AGPL-3.0-only
// Pure calculation, no Node dependency: shared with the e2e bench.
// USD per million tokens, public API rates (platform.claude.com/docs/en/about-claude/pricing, taken 2026-11-26).
// Cache write = 5 min write (1.25 × input): logs do not always distinguish the duration.
const price = (input, output, cacheWrite, cacheRead) => ({ input, output, cacheWrite, cacheRead });
export const DEFAULT_PRICES = {
  // OpenAI API standard, USD / million tokens; 30-minute cache writes.
  // https://developers.openai.com/api/docs/pricing (2026-11-27).
  "gpt-6.2-astra": price(8, 40, 10, 0.4),
  "gpt-6.2-sol": price(2, 10, 2.5, 0.1),
  "gpt-6-astra": price(10, 50, 12.5, 1),
  "gpt-6.1-sol": price(2, 10, 2.5, 0.1),
  "gpt-6.1-terra": price(1, 5, 1.25, 0.05),
  "gpt-6-luna": price(0.1, 0.5, 0.125, 0.01),
  "claude-fable-5-2": price(8, 40, 10, 0.2),
  "claude-mythos-5-2": price(8, 40, 10, 0.2),
  "claude-fable-5-1": price(10, 50, 12.5, 0.25),
  "claude-mythos-5-1": price(10, 50, 12.5, 0.25),
  "claude-fable-5": price(10, 50, 12.5, 1),
  "claude-mythos-5": price(10, 50, 12.5, 1),
  "claude-opus-5-6": price(4, 20, 5, 0.2),
  "claude-opus-5-5": price(4, 20, 5, 0.2),
  "claude-opus-5": price(5, 25, 6.25, 0.5),
  "claude-opus-4-8": price(5, 25, 6.25, 0.5),
  "claude-opus-4-7": price(5, 25, 6.25, 0.5),
  "claude-opus-4-6": price(5, 25, 6.25, 0.5),
  "claude-opus-4-5": price(5, 25, 6.25, 0.5),
  "claude-opus-4-1": price(15, 75, 18.75, 1.5),
  "claude-opus-4": price(15, 75, 18.75, 1.5),
  "claude-sonnet-5-6": price(2, 10, 2.5, 0.1),
  "claude-sonnet-5-5": price(2, 10, 2.5, 0.1),
  "claude-sonnet-5": price(2, 10, 2.5, 0.2),
  "claude-sonnet-4-6": price(3, 15, 3.75, 0.3),
  "claude-sonnet-4-5": price(3, 15, 3.75, 0.3),
  "claude-sonnet-4": price(3, 15, 3.75, 0.3),
  // Rate for requests up to 100,000 prompt tokens, the usual case of a tooled agent.
  "claude-haiku-5-5": price(0.1, 0.5, 0.125, 0.01),
  "claude-haiku-4-5": price(1, 5, 1.25, 0.1),
};
export const PRICE_FIELDS = ["input", "output", "cacheWrite", "cacheRead"];
const MODEL = /^[a-z0-9][a-z0-9._:\/-]{0,79}$/;

// claude-opus-4-5-20251101 and claude-opus-5[1m] -> table key.
export const canonicalModel = (model) => String(model || "").toLowerCase().replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "").replace(/@.*$/, "");

export function validateOverride(model, value) {
  if (!MODEL.test(String(model || ""))) throw Object.assign(new Error("Invalid model ID."), { status: 400 });
  if (value === null) return null;
  if (typeof value?.mapTo === "string") {
    const target = canonicalModel(value.mapTo);
    if (!MODEL.test(target) || target === canonicalModel(model)) throw Object.assign(new Error("Invalid target model."), { status: 400 });
    return { mapTo: target };
  }
  const out = {};
  for (const field of PRICE_FIELDS) {
    const number = Number(value?.[field]);
    if (!Number.isFinite(number) || number < 0 || number > 10_000) throw Object.assign(new Error("Invalid price. Enter a number between 0 and 10,000 USD per million tokens."), { status: 400 });
    out[field] = Math.round(number * 10_000) / 10_000;
  }
  return out;
}

const cost = (row, rate) => PRICE_FIELDS.reduce((sum, field) => sum + (row[field] * rate[field]) / 1e6, 0);

// --- Estimation for models without a known rate: never a silent 0. ---
const IGNORED = new Set(["latest", "preview", "exp", "experimental", "beta", "alpha", "rc", "new", "chat"]);
const VENDOR_OF_PROVIDER = { claude: "anthropic", "claude-design": "anthropic", codex: "openai" };
const vendorOf = (model, provider = "") => {
  const head = model.split(/[-._]/)[0];
  if (head === "claude") return "anthropic";
  if (head === "gpt" || /^o\d/.test(head) || head === "codex" || head === "chatgpt") return "openai";
  return VENDOR_OF_PROVIDER[provider] || null;
};
// « anthropic/claude-opus-6-preview » -> famille « claude-opus », version [6].
function parseModel(model) {
  const bare = canonicalModel(model).split("/").pop().split(":")[0];
  const family = [];
  const version = [];
  for (const token of bare.split(/[-._]/).filter(Boolean)) {
    if (/^\d+$/.test(token)) version.push(Number(token));
    else if (!IGNORED.has(token)) family.push(token);
  }
  return { bare, family: family.join("-"), version };
}
const compareVersions = (a, b) => {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff) return diff;
  }
  return 0;
};
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const medianRate = (rates) => Object.fromEntries(PRICE_FIELDS.map((field) => [field, Math.round(median(rates.map((rate) => rate[field])) * 10_000) / 10_000]));

// Estimated rate of a model absent from the table: closest known model of the same family
// (previous version first, otherwise the next), then provider median, then median of the whole table.
export function estimatePrice(model, { provider = "", prices = DEFAULT_PRICES } = {}) {
  const target = parseModel(model);
  const known = Object.entries(prices).map(([id, rate]) => ({ id, rate, ...parseModel(id) }));
  const sameFamily = known.filter((item) => item.family === target.family && target.family);
  if (sameFamily.length) {
    const older = sameFamily.filter((item) => compareVersions(item.version, target.version) <= 0).sort((a, b) => compareVersions(b.version, a.version));
    const newer = sameFamily.filter((item) => compareVersions(item.version, target.version) > 0).sort((a, b) => compareVersions(a.version, b.version));
    const pick = older[0] || newer[0];
    return { rate: pick.rate, basis: pick.id, method: "family" };
  }
  const vendor = vendorOf(target.bare, provider);
  const vendorRates = vendor ? known.filter((item) => vendorOf(item.bare) === vendor) : [];
  if (vendorRates.length) return { rate: medianRate(vendorRates.map((item) => item.rate)), basis: vendor, method: "vendor-median" };
  return { rate: medianRate(known.map((item) => item.rate)), basis: "*", method: "global-median" };
}

// Rate of a model (canonical key): custom, public, or estimated. estimate is null outside estimation.
export function resolvePrice(model, { provider = "", overrides = {}, prices = DEFAULT_PRICES } = {}) {
  const key = canonicalModel(model);
  const own = overrides[key];
  if (own && !own.mapTo) return { rate: own, source: "custom", estimate: null };
  if (prices[key]) return { rate: prices[key], source: "default", estimate: null };
  const { rate, basis, method } = estimatePrice(key, { provider, prices });
  return { rate, source: "estimate", estimate: { basis, method } };
}

// Tooltip label, in French; the interface translates it per method.
export function estimateLabel(estimate) {
  if (!estimate) return "";
  if (estimate.method === "family") return `Estimation : tarif de ${estimate.basis}`;
  if (estimate.method === "vendor-median") return `Estimate: median price for ${estimate.basis === "anthropic" ? "Anthropic" : estimate.basis === "openai" ? "OpenAI" : estimate.basis}`;
  return "Estimate: median pricing of known models";
}

// Applies "Map to" (a single hop), then the custom, public or, failing that, estimated price (flagged, never 0).
export function priceUsage({ models, unsplit = [], daily = {} }, overrides = {}) {
  const target = (model) => {
    const key = canonicalModel(model);
    return overrides[key]?.mapTo || key;
  };
  const rateOf = (model, provider) => resolvePrice(model, { provider, overrides });
  const merged = new Map();
  for (const row of models) {
    const model = target(row.model);
    const key = `${row.provider}\t${model}`;
    const into = merged.get(key) || { provider: row.provider, model, aliases: [], input: 0, output: 0, cacheWrite: 0, cacheRead: 0, messages: 0 };
    for (const field of [...PRICE_FIELDS, "messages"]) into[field] += row[field];
    if (row.model !== model) into.aliases.push(row.model);
    merged.set(key, into);
  }
  const rows = [...merged.values()].map((row) => {
    const { rate, source, estimate } = rateOf(row.model, row.provider);
    // Empty model (tokens without a name): no honest basis for an estimate, stays without a price.
    if (!row.model) return { ...row, aliases: [...new Set(row.aliases)], price: null, priceSource: null, estimate: null, cost: null };
    return { ...row, aliases: [...new Set(row.aliases)], price: rate, priceSource: source, estimate, estimateLabel: estimateLabel(estimate), cost: cost(row, rate) };
  }).sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || b.input + b.output - (a.input + a.output));
  const days = Object.entries(daily).sort(([a], [b]) => a.localeCompare(b)).map(([day, cells]) => {
    const out = { day, cost: 0, tokens: 0, byProvider: {}, estimated: false };
    for (const [key, cell] of Object.entries(cells)) {
      const [provider, model] = key.split("\t");
      const tokens = cell[0] + cell[1] + cell[2] + cell[3];
      out.tokens += tokens;
      out.byProvider[provider] = (out.byProvider[provider] || 0) + tokens;
      if (model === "*" || !model) continue;
      const { rate, estimate } = rateOf(target(model), provider);
      out.cost += cost({ input: cell[0], output: cell[1], cacheWrite: cell[2], cacheRead: cell[3] }, rate);
      if (estimate) out.estimated = true;
    }
    return out;
  });
  const sum = (field) => rows.reduce((total, row) => total + row[field], 0);
  const totals = {
    cost: rows.reduce((total, row) => total + (row.cost || 0), 0),
    input: sum("input"), output: sum("output"), cacheWrite: sum("cacheWrite"), cacheRead: sum("cacheRead"), messages: sum("messages"),
    unpriced: rows.filter((row) => row.cost === null).length,
    estimated: rows.filter((row) => row.estimate).length,
    estimatedCost: rows.reduce((total, row) => total + (row.estimate ? row.cost : 0), 0),
    unsplitFresh: unsplit.reduce((total, row) => total + row.fresh, 0),
    unsplitCached: unsplit.reduce((total, row) => total + row.cached, 0),
  };
  const promptTokens = totals.input + totals.cacheWrite + totals.cacheRead;
  totals.cacheHitRate = promptTokens ? totals.cacheRead / promptTokens : null;
  return { models: rows, unsplit, days, totals };
}
