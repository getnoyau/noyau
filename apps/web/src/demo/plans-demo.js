// SPDX-License-Identifier: AGPL-3.0-only
// Demo plans: one running in its overnight window (two parts done, one running after a quota pause, one in review, one waiting), one waiting for tonight after last night's run, one finished and one draft.
// Same shapes as apps/server/orchestrator-service.js; everything stays in memory.
import { localized } from "./demo-english.js";

const HOUR = 3_600_000;
const ENGINES = [
  { id: "claude", available: true, known: true, remainingPercent: 64, models: [{ id: "opus", label: "Opus 5.5" }, { id: "sonnet", label: "Sonnet 5.5" }] },
  { id: "codex", available: true, known: true, remainingPercent: 58, models: [{ id: "gpt-5.5", label: "GPT-5.5" }] },
  { id: "antigravity", available: true, known: true, remainingPercent: 90, models: [] },
];

// Today at hh:mm, local time; the day before when that moment is still ahead.
const at = (now, hh, mm = 0, dayOffset = 0) => { const date = new Date(now); date.setHours(hh, mm, 0, 0); date.setDate(date.getDate() + dayOffset); return date.getTime(); };
const lastNight = (now, hh, mm = 0) => { const value = at(now, hh, mm); return value > now ? value - 24 * HOUR : value; };
const part = (id, title, scope, engine, state, extra = {}) => ({ id, title, scope, dependsOn: [], engine, model: null, state, todoId: null, sessionId: null, attempts: state === "pending" ? 0 : 1, startedAt: null, finishedAt: null, error: null, history: [], ...extra });

export function summaryOf(plan, kind, when) {
  const pick = (state) => plan.parts.filter((item) => item.state === state);
  return { kind, at: new Date(when).toISOString(), done: pick("done").map((item) => item.title), failed: pick("failed").map((item) => ({ title: item.title, error: item.error, errorCode: item.errorCode || null })),
    open: plan.parts.filter((item) => ["pending", "running", "review"].includes(item.state)).map((item) => ({ title: item.title, state: item.state })), pauses: (plan.pauses || []).slice(-5) };
}

function seedPlans(now) {
  const window = (start, end) => ({ mode: "window", start, end, maxParallel: 2, allowFallback: true, autonomous: false });
  const started = lastNight(now, 23, 4);
  const mins = (count) => count * 60_000;
  // Minutes after the window opened; a part still running has no end.
  const ran = (from, to) => ({ startedAt: started + mins(from), finishedAt: to == null ? null : started + mins(to) });
  const billing = {
    id: "plan-demo-billing", projectId: "orbit", title: "Plans annuels Orbit, de bout en bout", source: "model", state: "running",
    request: "Passe Orbit en plans annuels : migration Stripe avec avoir au prorata, factures PDF, page de confirmation, tests et note de version.",
    schedule: window("23:00", "07:00"), windowOpenedAt: started, lastLaunchAt: new Date(started).toISOString(), createdAt: started - 2 * HOUR,
    pauses: [{ at: started + mins(171), reason: "quota", resumeAt: started + mins(196) }],
    parts: [
      part("p1", "Migration Stripe des abonnements", "Plans annuels, avoir au prorata, abonnements mensuels intacts.", "claude", "done", { ...ran(0, 90), sessionId: "demo-orbit-billing", todoId: "6", branch: "ORB-31-annual-plans", pr: { number: 88, state: "OPEN" } }),
      part("p2", "Factures PDF", "Facture PDF après chaque paiement, envoyée par e-mail.", "codex", "done", { ...ran(94, 168), dependsOn: ["p1"], branch: "ORB-32-pdf-invoices", pr: { number: 90, state: "MERGED" } }),
      part("p3", "Page de confirmation du changement de plan", "Résumé du nouveau tarif et de l'avoir avant validation.", "claude", "running", { ...ran(197), dependsOn: ["p1"], sessionId: "demo-orbit-billing", branch: "ORB-33-plan-confirm" }),
      part("p4", "Tests de bout en bout du passage à l'annuel", "Changement en cours de mois, remboursement, facture.", "codex", "review", { ...ran(169, 207), dependsOn: ["p2"], branch: "ORB-34-annual-e2e", pr: { number: 91, state: "OPEN" } }),
      part("p5", "Note de version et annonce clients", "Texte de la note de version et e-mail aux clients mensuels.", "antigravity", "pending", { dependsOn: ["p3", "p4"] }),
    ],
  };
  const tonight = at(now, 23, 0);
  const docs = {
    id: "plan-demo-docs", projectId: "helix", title: "Documentation de l'API v2", source: "model", state: "waiting", resumeAt: tonight > now ? tonight : tonight + 24 * HOUR,
    request: "Documente l'API v2 de Helix : pagination, limites de débit, exemples curl et guide de migration depuis la v1.",
    schedule: window("23:00", "07:00"), createdAt: now - 30 * HOUR, pauses: [],
    parts: [
      part("p1", "Référence de la pagination par curseur", "Curseur opaque, limite 1 à 200, exemples.", "claude", "done", { branch: "HLX-7-cursor-docs", pr: { number: 57, state: "MERGED" } }),
      part("p2", "Limites de débit et en-têtes", "Quotas par clé, en-têtes de réponse, erreurs 429.", "codex", "done", { branch: "HLX-8-rate-limits", pr: { number: 58, state: "MERGED" } }),
      part("p3", "Exemples curl pour chaque route", "Un exemple par route, vérifié contre l'API de test.", "codex", "failed", { attempts: 2, error: "Deux exemples renvoient 401 : la clé de test a expiré." }),
      part("p4", "Guide de migration depuis la v1", "Tableau des changements et pas à pas.", "claude", "pending", { dependsOn: ["p1", "p2"] }),
    ],
  };
  docs.summaries = [summaryOf(docs, "morning", lastNight(now, 7, 0))];
  const a11y = {
    id: "plan-demo-a11y", projectId: "atlas", title: "Accessibilité de l'app Atlas", source: "model", state: "done", request: "Rends Atlas accessible : contraste, lecteur d'écran et cibles tactiles.",
    schedule: { mode: "now", maxParallel: 2, allowFallback: true, autonomous: false }, createdAt: now - 3 * 24 * HOUR, pauses: [],
    parts: [
      part("p1", "Contraste des boutons secondaires", "", "claude", "done", { branch: "ATL-9-contrast", pr: { number: 201, state: "MERGED" } }),
      part("p2", "Libellés pour le lecteur d'écran", "", "codex", "done"),
      part("p3", "Cibles tactiles de 44 px", "", "antigravity", "done"),
    ],
  };
  a11y.summaries = [summaryOf(a11y, "finished", now - 2 * 24 * HOUR)];
  const pricing = {
    id: "plan-demo-pricing", projectId: "orbit", title: "Page tarifs traduite", source: "sentences", state: "draft", request: "Traduis la page tarifs en anglais, allemand et espagnol, puis relis les montants.",
    schedule: window("23:00", "07:00"), createdAt: now - 20 * 60_000, pauses: [], summaries: [],
    parts: [
      part("p1", "Traduire la page tarifs", "Anglais, allemand et espagnol.", "codex", "pending"),
      part("p2", "Relire les montants et devises", "Euros, livres et dollars, arrondis.", "claude", "pending", { dependsOn: ["p1"] }),
    ],
  };
  return [billing, docs, pricing, a11y].map((plan) => ({ summaries: [], events: [], ...plan }));
}

export function createPlansDemo({ now = () => Date.now() } = {}) {
  let plans = null;
  let seq = 0;
  const all = () => (plans ||= localized(seedPlans(now())));
  const owned = (id) => { const plan = all().find((item) => item.id === id); if (!plan) throw Object.assign(new Error("Plan not found."), { status: 404 }); return plan; };
  return function route(method, url, parsed = {}) {
    const { pathname } = new URL(url, "http://demo.local");
    if (!pathname.startsWith("/api/plans")) return undefined;
    if (method === "GET" && pathname === "/api/plans") return { plans: all(), engines: ENGINES, now: now() };
    if (method === "POST" && pathname === "/api/plans/propose") {
      const request = String(parsed.text || "").trim();
      const sentences = request.split(/(?<=[.!?])\s+|,\s*(?:puis|then)\s+/i).map((text) => text.trim()).filter(Boolean).slice(0, 6);
      const parts = (sentences.length ? sentences : [request]).map((text, index) => part(`p${index + 1}`, text.slice(0, 70), text, ENGINES[index % 2].id, "pending", { dependsOn: index ? [`p${index}`] : [] }));
      const plan = { id: `plan-demo-new-${++seq}`, projectId: parsed.projectId || null, title: parts[0].title, request, source: "sentences", state: "draft", parts, schedule: { mode: "now", maxParallel: 2, allowFallback: true, autonomous: false }, createdAt: now(), events: [], pauses: [], summaries: [] };
      all().unshift(plan);
      return { plan };
    }
    const match = pathname.match(/^\/api\/plans\/([^/]+)(?:\/(launch|pause|resume|cancel)|\/parts\/([^/]+)\/retry)?$/);
    if (!match) return undefined;
    const plan = owned(decodeURIComponent(match[1]));
    if (method === "DELETE" || match[2] === "cancel") { plans = all().filter((item) => item.id !== plan.id); return { ok: true }; }
    if (method === "PATCH") { Object.assign(plan, { ...(parsed.title ? { title: parsed.title } : {}), ...(parsed.parts ? { parts: parsed.parts.map((item) => part(item.id, item.title, item.scope, item.engine, "pending", { dependsOn: item.dependsOn || [], model: item.model || null })) } : {}), ...(parsed.schedule ? { schedule: parsed.schedule } : {}) }); return { plan }; }
    if (match[2] === "launch") {
      const later = plan.schedule.mode === "window";
      Object.assign(plan, later ? { state: "waiting", resumeAt: at(now(), ...plan.schedule.start.split(":").map(Number)) } : { state: "running", lastLaunchAt: new Date(now()).toISOString() });
      if (!later) plan.parts.filter((item) => !item.dependsOn.length).forEach((item) => Object.assign(item, { state: "running", attempts: 1, startedAt: now() }));
      return { plan };
    }
    if (match[2] === "pause") return { plan: Object.assign(plan, { state: "paused", pauseReason: "manual", resumeAt: null }) };
    if (match[2] === "resume") return { plan: Object.assign(plan, { state: "running", pauseReason: null, resumeAt: null }) };
    if (match[3]) { const item = plan.parts.find((entry) => entry.id === match[3]); if (item) Object.assign(item, { ...parsed, state: "running", error: null, attempts: item.attempts + 1 }); return { plan }; }
    return undefined;
  };
}
