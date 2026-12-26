// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import PlansView from "../apps/web/src/plans-view.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

// Today at hh:mm; negative hours fall on the evening before, so tests can pin the clock to any night.
const at = (hours, minutes = 0) => { const date = new Date(); date.setHours(hours, minutes, 0, 0); return date.getTime(); };
const part = (id, title, extra = {}) => ({ id, title, scope: title, dependsOn: [], engine: "claude", model: null, state: "pending", todoId: null, sessionId: null, attempts: 0, error: null, history: [], ...extra });
const engines = [
  { id: "claude", available: true, known: true, remainingPercent: 62, resetsAt: null, models: [{ id: "claude-sonnet-4-6", label: "Sonnet 4.6" }, { id: "claude-opus-4-7", label: "Opus 4.7" }] },
  { id: "codex", available: false, known: true, remainingPercent: 3, resetsAt: new Date(at(4)).toISOString(), models: [] },
  { id: "antigravity", available: true, known: false, remainingPercent: null, resetsAt: null, models: [] },
];
let plans = [
  { id: "plan-night", title: "Factures : export CSV et relances", request: "Ajoute un export CSV des factures, puis les relances automatiques et la doc.", state: "running", source: "model", schedule: { mode: "window", start: "23:00", end: "07:00", maxParallel: 2 }, createdAt: at(-6), windowOpenedAt: at(-1, 2), projectId: "p1",
  pauses: [{ at: at(1), reason: "quota", resumeAt: at(1, 20) }], parts: [
    part("pa", "Ajouter la table d'export", { state: "done", todoId: "t1", sessionId: "s1", attempts: 1, startedAt: at(-1, 2), finishedAt: at(0, 40), branch: "feat/invoice-export", pr: { number: 412 } }),
    part("pb", "Route CSV et filtres par période", { dependsOn: ["pa"], state: "running", todoId: "t2", sessionId: "s2", attempts: 1, startedAt: at(1, 25), branch: "feat/invoice-csv-route-with-a-very-long-branch-name" }),
    part("pc", "Relances automatiques des impayés", { dependsOn: ["pa"], state: "failed", engine: "codex", todoId: "t3", sessionId: "s3", attempts: 2, startedAt: at(0, 45), finishedAt: at(1, 10), error: "Its agent stopped before finishing.", errorCode: "agent-stopped" }),
    part("pd", "Mettre à jour la documentation", { dependsOn: ["pb", "pc"], engine: "antigravity" }),
  ], summaries: [{ kind: "morning", at: new Date(at(1, 12)).toISOString(), done: ["Ajouter la table d'export"], failed: [{ title: "Relances automatiques des impayés", error: "Its agent stopped before finishing.", errorCode: "agent-stopped" }], open: [{ title: "Route CSV", state: "running" }], pauses: [{ at: at(1), reason: "quota" }] }], events: [] },
  { id: "plan-wait", title: "Traduire les réglages", request: "Traduire les réglages en allemand", state: "waiting", resumeAt: at(23), schedule: { mode: "window", start: "23:00", end: "07:00", maxParallel: 1 }, createdAt: at(17), parts: [part("pe", "Traduire les réglages")], summaries: [], events: [] },
  { id: "plan-quota", title: "Nettoyer les tests instables", request: "Nettoyer les tests instables", state: "paused", pauseReason: "quota", resumeAt: at(4), schedule: { mode: "now", maxParallel: 2 }, createdAt: at(16), parts: [part("pf", "Tests d'upload", { state: "done" }), part("pg", "Tests de partage")], summaries: [], events: [] },
];
window.apiCalls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  await window.holdApi?.(options.method || "GET", url);
  await new Promise((resolve) => setTimeout(resolve, window.apiDelay || 0));
  if (url === "/api/plans") return { plans, engines, now: at(12) };
  if (url === "/api/plans/propose") {
    const plan = { id: "plan-new", title: "Export CSV des factures", request: body.text, state: "draft", source: "heuristic", projectId: body.projectId, schedule: { mode: "now", maxParallel: 2, allowFallback: true, autonomous: false }, createdAt: at(12), summaries: [], events: [], parts: [
      part("p1", "Ajoute un export CSV des factures"), part("p2", "Écris les tests", { dependsOn: ["p1"] }), part("p3", "Mets à jour la doc", { engine: "antigravity", dependsOn: ["p2"] }),
    ] };
    plans = [plan, ...plans];
    return { plan };
  }
  const id = url.split("/")[3];
  const current = plans.find((plan) => plan.id === id);
  let next = current;
  if (options.method === "PATCH") next = { ...current, ...body, parts: body.parts ? body.parts.map((item) => ({ ...part(item.id, item.title), ...item })) : current.parts };
  else if (url.endsWith("/launch")) next = { ...current, state: current.schedule.mode === "window" ? "waiting" : "running", resumeAt: at(23) };
  else if (url.endsWith("/pause")) next = { ...current, state: "paused", pauseReason: "manual" };
  else if (url.endsWith("/resume")) next = { ...current, state: "running", pauseReason: null };
  else if (url.includes("/retry")) next = { ...current, parts: current.parts.map((item) => (url.includes(`/parts/${item.id}/`) ? { ...item, ...body, state: "running", attempts: 1, error: null } : item)) };
  else if (url.endsWith("/cancel")) { if (current.state === "draft") { plans = plans.filter((plan) => plan.id !== id); return { removed: true }; } next = { ...current, state: "cancelled" }; }
  plans = plans.map((plan) => (plan.id === id ? next : plan));
  return { plan: next };
}
const params = new URLSearchParams(location.search);
if (params.has("empty")) plans = [];
createRoot(document.getElementById("root")).render(<PlansView api={api} technical={params.get("technical") !== "0"} initialPlanId={params.get("plan")} projects={[{ id: "p1", name: "Noyau" }, { id: "p2", name: "Orbit" }]} onOpenAgent={(id) => { window.opened = `agent:${id}`; }} onOpenTask={(id) => { window.opened = `task:${id}`; }} />);
