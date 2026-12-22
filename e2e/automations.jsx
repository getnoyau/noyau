// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import AutomationsSettings from "../apps/web/src/automations-settings.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/design/settings.css";

const now = Date.parse("2026-11-26T08:30:00Z");
const hour = 3_600_000;
let tasks = [
  { id: "auto-1", name: "Revue des PR du matin", enabled: true, prompt: "Résume les PR ouvertes.", trigger: { type: "cron", cron: "0 9 * * 1-5" }, destination: { mode: "continue", project: "p1", assistant: "claude", supervised: true }, scheduleLabel: "du lundi au vendredi à 09:00", nextRunAt: now + hour, lastRun: { at: now - 23 * hour, status: "ok", source: "schedule", thread: { id: "t1", name: "Revue des PR du matin" } }, webhook: null },
  { id: "auto-2", name: "Échec de CI", enabled: true, prompt: "Cherche la cause de {{body.run.url}}", trigger: { type: "webhook" }, destination: { mode: "new", project: "p1", assistant: "codex", supervised: false }, scheduleLabel: "à chaque webhook", nextRunAt: null, lastRun: { at: now - 2 * hour, status: "error", source: "webhook", error: "Projet « Ancien » introuvable." }, webhook: { path: "/api/webhooks/abc", signature: { required: true, header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex" }, filters: [{ path: "body.conclusion", op: "equals", value: "failure" }], dedupKey: "{{headers.x-github-delivery}}", coalesce: null } },
  { id: "auto-3", name: "Sauvegarde hebdo", enabled: false, prompt: "Vérifie les sauvegardes.", trigger: { type: "every", everyMinutes: 10080 }, destination: { mode: "new", project: null, assistant: "claude", supervised: true }, scheduleLabel: "tous les 7 jours", nextRunAt: null, lastRun: null, webhook: null },
];
const deliveries = [
  { at: now - 2 * hour, status: "accepted", code: 202, headers: { "content-type": "application/json", "x-github-event": "workflow_run" }, bodyPreview: '{"conclusion":"failure"}', size: 24, prompt: "Cherche la cause de <webhook-data source=\"body.run.url\">https://example.com/run/9</webhook-data>", thread: { name: "Échec de CI" } },
  { at: now - 3 * hour, status: "filtered", code: 202, reason: "body.conclusion equals failure", headers: {}, bodyPreview: '{"conclusion":"success"}', size: 24 },
  { at: now - 4 * hour, status: "rejected", code: 401, reason: "Signature absente ou invalide.", headers: {}, bodyPreview: "{}", size: 2 },
];
const detected = [
  { id: "unit:orbit-digest.timer", projectId: "p2", kind: "timer", name: "orbit-digest", what: "Daily digest of the new sign-ups, sent to the team channel", scheduleText: "every day at 09:00 Paris", nextRun: new Date(now + hour).toISOString(), lastRun: new Date(now - 23 * hour).toISOString(), status: "ok", host: null },
  { id: "unit:orbit-backup.timer", projectId: "p2", kind: "timer", name: "orbit-backup", what: "Database backup", scheduleText: "every day at 03:30 Paris", nextRun: new Date(now + 19 * hour).toISOString(), lastRun: new Date(now - 5 * hour).toISOString(), status: "err", host: null },
  { id: "ext:prod:clean", projectId: "p2", kind: "cron", name: "CleanupCron", what: null, scheduleText: "every 5 min", nextRun: new Date(now + 60_000).toISOString(), lastRun: null, status: "unknown", host: "web-1" },
  { id: "cron:noyau", projectId: "p1", kind: "cron", name: "changelog.mjs", what: null, scheduleText: "on Sunday at 19:00", nextRun: null, lastRun: null, status: "stop", host: null },
];
window.apiCalls = [];
// ?held=<path>: that response waits for window.releaseHeld().
const heldPath = new URLSearchParams(location.search).get("held");
const held = new Promise((resolve) => { window.releaseHeld = resolve; });
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  if (url === heldPath) await held;
  if (url === "/api/automations/detected") return { automations: detected };
  if (url === "/api/projects") return { projects: [{ id: "p1", name: "Noyau" }, { id: "p2", name: "Orbit" }, { id: "p3", name: "Atlas" }] };
  if (url === "/api/automations/preview") {
    if (body.trigger.type === "webhook") {
      const sample = body.sample?.body || {};
      return { label: "à chaque webhook", nextRuns: [], filters: (body.webhook?.filters || []).filter((f) => f.path).map((f) => ({ ...f, matches: String(f.path.split(".").slice(1).reduce((v, k) => v?.[k], sample) ?? "") === f.value })), dedupKey: "exemple-1", prompt: body.prompt.replace(/\{\{\s*body\.([\w.]+)\s*\}\}/g, (_m, p) => `<webhook-data source="body.${p}">${p.split(".").reduce((v, k) => v?.[k], sample) ?? ""}</webhook-data>`) };
    }
    return { label: "du lundi au vendredi à 09:00", nextRuns: [now + hour, now + 25 * hour, now + 49 * hour] };
  }
  if (url === "/api/automations" && options.method === "POST") {
    const task = { id: "auto-9", ...body, scheduleLabel: "à chaque webhook", nextRunAt: null, lastRun: null, webhook: body.webhook ? { ...body.webhook, path: "/api/webhooks/Zx9" } : null };
    tasks = [...tasks, task];
    return { task, secret: body.webhook?.signature?.required ? "whsec_" + "k".repeat(40) : null };
  }
  if (url.endsWith("/deliveries")) return { deliveries };
  if (url.endsWith("/run")) return { status: "ok" };
  if (options.method === "PATCH") { tasks = tasks.map((task) => (url.endsWith(task.id) ? { ...task, ...body } : task)); return { task: tasks[0] }; }
  if (options.method === "DELETE") { tasks = tasks.filter((task) => !url.endsWith(task.id)); return { removed: true }; }
  return { tasks, now };
}
createRoot(document.getElementById("root")).render(<AutomationsSettings api={api}/>);
