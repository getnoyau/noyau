// SPDX-License-Identifier: AGPL-3.0-only
import { localized } from "./demo-english.js";

// « Qui consomme quoi » en démo : même forme que /api/quota-stats (filterQuotaStats + addQuotaEstimates), chiffres inventés mais stables.
const DAY = 86_400_000;
const HOME = "/home/camille";
const dayKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const hash = (text) => [...text].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
// Semaine chargée, week-end calme, et un peu de bruit stable par jour et par moteur.
const dayFactor = (key, provider) => {
  const weekday = new Date(`${key}T12:00:00`).getDay();
  return (weekday === 0 || weekday === 6 ? 0.35 : 1) * (0.7 + (hash(`${provider}:${key}`) % 600) / 1000);
};

// share : part des tokens neufs du moteur ; sub : part de l'agent passée en sous-agents.
const PROVIDERS = {
  claude: {
    perDay: 2_400_000, cacheRatio: 14, firstDays: 62, estimate: { source: "current", freshPerPercent: 820_000 },
    agents: [
      { id: "demo-atlas-checkout", share: 0.3, sub: 0.34, items: [["Explorer le tunnel de réservation", "Explore", 0.38], ["Relire PaymentSheet et les états d'erreur", "general-purpose", 0.27], ["Lancer les tests Playwright sur mobile", "general-purpose", 0.21], ["Chercher la doc Apple Pay", "Explore", 0.14]], more: 3 },
      { id: "demo-orbit-billing", share: 0.22, sub: 0.18, items: [["Comparer les factures Stripe et la base", "general-purpose", 0.6], ["Vérifier les mentions légales des factures", "Explore", 0.4]] },
      { id: "demo-helix-ingest", share: 0.13, sub: 0.08, items: [["Rejouer les messages Kafka en erreur", "general-purpose", 1]] },
      { id: "demo-lumen-blog", share: 0.09, probable: 0.3 },
      { id: "demo-orbit-seo", share: 0.05, probable: 1 },
      { id: "demo-atlas-map-proto", name: "Ancien prototype de carte", project: "atlas", cwd: `${HOME}/code/atlas`, share: 0.04, deleted: true, lastDays: 3 },
    ],
    outside: { share: 0.17, folders: [[`${HOME}/code/atlas`, "cli", "ambiguous", 0.46, 0.1], [`${HOME}/scripts/rapport-hebdo`, "sdk-cli", "scripted", 0.32, 0], [`${HOME}/code/orbit`, "cli", "orphan-subagent", 0.22, 1]] },
    requests: 14,
  },
  codex: {
    perDay: 1_600_000, cacheRatio: 6, firstDays: 45, estimate: { source: "previous", freshPerPercent: 200_000 },
    agents: [
      { id: "demo-helix-api", share: 0.34, sub: 0.16, items: [["Rédiger les exemples curl de la doc", null, 0.55], ["Tester la pagination par curseur", null, 0.45]] },
      { id: "demo-atlas-tests", share: 0.27, sub: 0.12, items: [["Scénario d'annulation tardive", null, 1]] },
      { id: "demo-orbit-perf", share: 0.2 },
      { id: "demo-scratch-idee", share: 0.06 },
    ],
    outside: { share: 0.13, folders: [[`${HOME}/code/helix`, "codex_exec", "scripted", 0.7, 0], [`${HOME}/notes`, "codex-tui", "no-agent", 0.3, 0]] },
    requests: 6,
  },
  antigravity: {
    perDay: 520_000, cacheRatio: 3, firstDays: 12,
    agents: [
      { id: "demo-atlas-a11y", share: 0.48 },
      { id: "demo-lumen-newsletter", share: 0.3 },
    ],
    outside: { share: 0.08, folders: [[`${HOME}/code/lumen`, "cli", "no-agent", 1, 0]] },
    proxy: { share: 0.14, conversations: 23 },
  },
};

function parseRange(url, at) {
  const params = new URL(url, "http://demo.local").searchParams;
  const period = params.get("period");
  if (period === "24h" || period === "7d" || period === "30d") return { from: at - { "24h": 1, "7d": 7, "30d": 30 }[period] * DAY, to: at };
  const from = new Date(`${params.get("from")}T00:00:00`).getTime();
  const to = Math.min(at, new Date(`${params.get("to")}T23:59:59.999`).getTime());
  return Number.isFinite(from) && Number.isFinite(to) && from <= to ? { from, to } : { from: at - 7 * DAY, to: at };
}

const amounts = (fresh, cacheRatio, perMessage = 3_500) => ({ fresh: Math.round(fresh), cached: Math.round(fresh * cacheRatio), messages: Math.max(fresh > 0 ? 1 : 0, Math.round(fresh / perMessage)) });

function providerStats(id, config, { from, to, at, sessions, projects }) {
  const start = Math.max(from, at - config.firstDays * DAY);
  const daily = {};
  let total = 0;
  for (let cursor = new Date(start); cursor.getTime() < to;) {
    const dayStart = new Date(cursor); dayStart.setHours(0, 0, 0, 0);
    const dayEnd = dayStart.getTime() + DAY;
    const covered = (Math.min(dayEnd, to) - Math.max(dayStart.getTime(), start)) / DAY;
    const key = dayKey(dayStart);
    const fresh = config.perDay * dayFactor(key, id) * covered;
    if (fresh > 0) { daily[key] = { fresh: Math.round(fresh), cached: Math.round(fresh * config.cacheRatio) }; total += fresh; }
    cursor = new Date(dayEnd);
  }
  const byId = Object.fromEntries(sessions.map((session) => [session.id, session]));
  const projectName = (projectId) => projects.find((project) => project.id === projectId)?.name || null;
  // Un agent inactif sur la période n'apparaît pas, comme dans le vrai calcul.
  const active = config.agents.filter((agent) => {
    const session = byId[agent.id];
    const last = session ? Date.parse(session.activityAt) : at - (agent.lastDays || 0) * DAY;
    return last >= from && (session || agent.name);
  });
  const shares = active.reduce((sum, agent) => sum + agent.share, 0) + config.outside.share + (config.proxy?.share || 0);
  const part = (share) => (total * share) / shares;
  const percent = (fresh) => (config.estimate ? Math.round((fresh / config.estimate.freshPerPercent) * 10) / 10 : undefined);
  const withPercent = (row) => (config.estimate ? { ...row, percent: percent(row.fresh) } : row);
  const days = Math.max(1, (to - start) / DAY);
  const rows = active.map((agent) => {
    const session = byId[agent.id];
    const fresh = part(agent.share);
    const subFresh = fresh * (agent.sub || 0);
    const items = (agent.items || []).map(([label, type, weight]) => ({ label: localized(label), type, ...amounts(subFresh * weight, config.cacheRatio, 2_800) }));
    const sub = { ...amounts(subFresh, config.cacheRatio, 2_800), items, moreItems: agent.more ? Math.min(agent.more, Math.round(days / 3)) : 0 };
    const projectId = session?.projectId ?? agent.project ?? null;
    return withPercent({
      agentId: agent.id, name: session?.name || localized(agent.name), projectId, projectName: projectName(projectId),
      cwd: session?.cwd ? session.cwd.replace(/^~/, HOME) : `${HOME}/code/${projectId || "scratch"}`,
      ...amounts(fresh, config.cacheRatio), sub, probableFresh: Math.round(fresh * (agent.probable || 0)), deleted: Boolean(agent.deleted),
    });
  }).sort((a, b) => b.fresh - a.fresh);
  const outsideFresh = part(config.outside.share);
  const folders = config.outside.folders.map(([cwd, entry, reason, weight, subShare]) => ({ cwd, entry, reason, subFresh: Math.round(outsideFresh * weight * subShare * 0.3), ...amounts(outsideFresh * weight, config.cacheRatio) }));
  const outside = withPercent({ ...amounts(outsideFresh, config.cacheRatio), folders });
  const proxy = config.proxy ? { ...amounts(part(config.proxy.share), config.cacheRatio), conversations: Math.max(1, Math.round((config.proxy.conversations * days) / 7)) } : { fresh: 0, cached: 0, messages: 0, conversations: 0 };
  const sum = (list, field) => list.reduce((value, item) => value + item[field], 0);
  const all = [...rows, outside, proxy];
  const totals = { fresh: sum(all, "fresh"), cached: sum(all, "cached"), messages: sum(all, "messages") };
  const probable = sum(rows, "probableFresh");
  const estimate = config.estimate ? { available: true, source: config.estimate.source, savedAt: null, percent: percent(totals.fresh), freshPerPercent: config.estimate.freshPerPercent, allPerPercent: config.estimate.freshPerPercent * (config.cacheRatio + 1) } : { available: false, reason: "no-yield" };
  return {
    firstDataAt: new Date(at - config.firstDays * DAY).toISOString(), totals, daily, rows, estimate,
    hidden: { fresh: 0, cached: 0, messages: 0, agents: 0 }, outside, proxy,
    attribution: { certain: sum(rows, "fresh") - probable, probable, outside: outside.fresh, proxy: proxy.fresh },
  };
}

export function demoQuotaStats(url, { now = Date.now(), sessions = [], projects = [] } = {}) {
  const range = parseRange(url, now);
  const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([id, config]) => [id, providerStats(id, config, { ...range, at: now, sessions, projects })]));
  return {
    status: "ok", from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString(), scannedAt: new Date(now - 3 * 60_000).toISOString(), providers,
    proxy: { requests: { claude: { count: PROVIDERS.claude.requests }, codex: { count: PROVIDERS.codex.requests } }, workdir: `${HOME}/.noyau/llm-proxy` },
  };
}
