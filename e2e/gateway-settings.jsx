// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import GatewaySettings from "../apps/web/src/gateway-settings.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

const admin = new URLSearchParams(location.search).get("admin") === "1";
let keys = [{ id: "a1b2c3d4e5f60718", profileId: "atlas", name: "Ancien script", prefix: "ny_a1b2c3…", createdAt: Date.parse("2026-01-02"), expiresAt: Date.parse("2026-02-01"), expired: true, lastUsedAt: null }];
let providers = [];
let policy = { enabled: false, maxBodyMb: 8, roles: { admin: { models: null, rpm: null, tokensPerDay: null }, user: { models: null, rpm: 60, tokensPerDay: 1000000 } }, profiles: {} };
const exposed = () => providers.flatMap((provider) => provider.models.filter((model) => model.enabled).map((model) => ({ id: `${provider.prefix}${model.id}`, provider: provider.name })));
window.apiCalls = [];
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method, body });
  await window.holdApi?.(options.method || "GET", url);
  if (url === "/api/gateway/status") return { enabled: policy.enabled, maxBodyMb: 8, admin, rule: { role: admin ? "admin" : "user", models: null, rpm: admin ? null : 60, tokensPerDay: admin ? null : 1000000 }, tokensToday: 1234, models: exposed() };
  if (url === "/api/gateway/keys" && method === "POST") {
    const key = { id: "f00df00df00df00d", profileId: "atlas", name: body.name, prefix: "ny_f00df0…", createdAt: Date.now(), expiresAt: body.days ? Date.now() + body.days * 86_400_000 : null, expired: false, lastUsedAt: null };
    keys = [key, ...keys];
    return { ...key, key: `ny_f00df00df00df00d_${"k".repeat(43)}` };
  }
  if (url === "/api/gateway/keys") return { keys };
  if (url.startsWith("/api/gateway/keys/") && method === "DELETE") { keys = keys.filter((key) => !url.endsWith(key.id)); return {}; }
  if (url.startsWith("/api/gateway/usage") || url.startsWith("/api/gateway/admin/usage")) return { days: 7, totals: { requests: 3, errors: 1, promptTokens: 900, completionTokens: 334, totalTokens: 1234, durationMs: 4200, cost: 1.29, estimated: true, estimatedFrom: ["atlas/qwen"] }, byProfile: url.includes("admin") ? [{ id: "orbit", label: "Orbit", requests: 3, errors: 1, totalTokens: 1234 }] : [], byModel: [{ id: "atlas/qwen", label: "atlas/qwen", requests: 3, errors: 1, totalTokens: 1234, cost: 1.29, estimated: true, estimatedFrom: ["atlas/qwen"] }], byKey: [{ id: "k", label: "OpenCode", requests: 3, errors: 1, totalTokens: 1234, cost: 1.29, estimated: true, estimatedFrom: ["atlas/qwen"] }], recent: [{ id: "r1", at: Date.now(), model: "atlas/qwen", keyName: "OpenCode", profileName: "Orbit", status: 429, error: "rate_limit_exceeded", totalTokens: 0, durationMs: 12 }] };
  if (url === "/api/gateway/admin/overview") return { policy, providers, models: exposed(), profiles: [{ id: "atlas", name: "Atlas", role: "admin" }, { id: "orbit", name: "Orbit", role: "user" }], keys: keys.map((key) => ({ ...key, profileName: "Atlas" })) };
  if (url === "/api/gateway/admin/providers/test") return body.baseUrl.includes("bad") ? { ok: false, models: [], latencyMs: 3, error: "Connexion refusée par l'adresse amont." } : { ok: true, models: ["qwen", "llama"], latencyMs: 42 };
  if (url === "/api/gateway/admin/providers" && method === "POST") {
    const { apiKey, ...rest } = body;
    providers.push({ id: "p1", enabled: true, timeoutMs: 300000, ...rest, prefix: rest.prefix ? rest.prefix.replace(/\/?$/, "/") : "", hasApiKey: Boolean(apiKey), models: (body.models || []).map((id) => ({ id, enabled: true })) });
    return providers.at(-1);
  }
  if (url.startsWith("/api/gateway/admin/providers/") && method === "PATCH") { Object.assign(providers[0], body); return providers[0]; }
  if (url === "/api/gateway/admin/policy") { policy = { ...policy, ...body }; return policy; }
  return {};
}
createRoot(document.getElementById("root")).render(<GatewaySettings api={api} isAdmin={admin} origin="https://noyau.example" />);
