// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { UsageDialog } from "../apps/web/src/usage.jsx";
import { priceUsage } from "../apps/server/usage-pricing.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";

const M = 1_000_000;
const row = (provider, model, input, output, cacheWrite, cacheRead, messages) => ({ provider, model, input, output, cacheWrite, cacheRead, messages });
const models = [
  row("claude", "claude-opus-5-5", 3.1 * M, 1.4 * M, 9.8 * M, 182 * M, 2140),
  row("claude", "claude-sonnet-5-5", 1.2 * M, 0.6 * M, 3.1 * M, 41 * M, 860),
  row("claude", "claude-haiku-5-5", 0.4 * M, 0.08 * M, 0.2 * M, 2.4 * M, 310),
  row("codex", "gpt-5.5", 6.3 * M, 0.9 * M, 0, 58 * M, 1210),
  row("antigravity", "antigravity", 0.7 * M, 0.2 * M, 0.1 * M, 0, 95),
];
const daily = {};
for (let index = 0; index < 7; index += 1) {
  const day = `2026-11-${String(20 + index).padStart(2, "0")}`;
  const weight = [0.6, 1.1, 0.4, 0.2, 1.4, 1, 0.8][index];
  daily[day] = Object.fromEntries(models.map((item) => [`${item.provider}\t${item.model}`, [item.input, item.output, item.cacheWrite, item.cacheRead].map((value) => (value * weight) / 5.5)]));
}
let overrides = {};
window.apiCalls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  await window.holdApi?.(options.method || "GET", url);
  if (url.startsWith("/api/usage/prices/")) {
    const model = decodeURIComponent(url.split("/").pop());
    if (body.reset) delete overrides[model]; else overrides = { ...overrides, [model]: body };
    return { overrides };
  }
  if (url.startsWith("/api/usage")) {
    const period = new URL(url, "http://x").searchParams.get("period");
    return { status: "ok", scannedAt: Date.parse("2026-11-26T09:12:00Z"), scanning: false, ...priceUsage({ models, unsplit: [{ provider: "claude", fresh: 4.2 * M, cached: 61 * M }], daily }, overrides), period, overrides, canEditPrices: true };
  }
  throw new Error(`Route inconnue ${url}`);
}
const reset = (hours) => new Date(Date.parse("2026-11-26T09:30:00Z") + hours * 3_600_000).toISOString();
const quotas = [
  { name: "Codex", windows: [{ label: "5h", remainingPercent: 64, resetsAt: reset(3) }, { label: "7 j", remainingPercent: 41, resetsAt: reset(70) }] },
  { name: "Antigravity", windows: [{ label: "5h", remainingPercent: 100, resetsAt: reset(5) }] },
  { name: "Claude 1 · Principal", windows: [{ label: "5 h", remainingPercent: 12, resetsAt: reset(1) }, { label: "7 j", remainingPercent: 58, resetsAt: reset(90) }] },
  { name: "Claude 2 · Secours", notice: "Renouvellement à vérifier", windows: [{ label: "5 h", remainingPercent: 88, resetsAt: reset(4) }] },
];
window.closeCount = 0;
createRoot(document.getElementById("root")).render(<UsageDialog api={api} quotas={quotas} onClose={() => { window.closeCount += 1; }} onByAgent={() => { window.byAgent = true; }}/>);
