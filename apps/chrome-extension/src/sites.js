// SPDX-License-Identifier: AGPL-3.0-only
// Sites the user allowed once for every agent, kept by Noyau (per profile) and mirrored here: a later lending,
// or the same tab after the extension reloads, never asks for them again.
export const ALLOWED_SITES_KEY = "allowedSites";
// The user's "Ask before an agent opens a new site" (Settings > Chrome for agents), off unless Noyau says otherwise.
export const ASK_FIRST_KEY = "askBeforeNewSite";
const isLoopback = (host) => host === "localhost" || host.endsWith(".localhost") || /^127\./.test(host) || ["[::1]", "0.0.0.0"].includes(host);

const toPattern = (site) => {
  try {
    const url = new URL(String(site || ""));
    return ["http:", "https:"].includes(url.protocol) ? `${url.origin}/*` : "";
  } catch {
    return "";
  }
};

export async function rememberedSites(chromeApi = globalThis.chrome) {
  const saved = (await chromeApi.storage?.local?.get(ALLOWED_SITES_KEY).catch(() => ({})))?.[ALLOWED_SITES_KEY];
  return Array.isArray(saved) ? saved : [];
}

export async function askingFirst(chromeApi = globalThis.chrome) {
  return (await chromeApi.storage?.local?.get(ASK_FIRST_KEY).catch(() => ({})))?.[ASK_FIRST_KEY] === true;
}

// Without "ask first", agents open any public web site on their own. Never this Noyau, and never a loopback
// address (Noyau's own ports and local tools live there): those still need the user's Allow.
export function autoAllowable(url, serverOrigin = "") {
  try {
    const parsed = new URL(String(url || ""));
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    if (isLoopback(parsed.hostname.toLowerCase())) return false;
    return !serverOrigin || parsed.origin !== new URL(serverOrigin).origin;
  } catch {
    return false;
  }
}

// After the user's Allow (side panel or Noyau): mirrored here at once, then kept by Noyau.
export async function rememberSite({ chromeApi = globalThis.chrome, client, site }) {
  const pattern = toPattern(site);
  if (!pattern) return false;
  const saved = await rememberedSites(chromeApi);
  if (!saved.includes(pattern)) await chromeApi.storage?.local?.set({ [ALLOWED_SITES_KEY]: [...saved, pattern] }).catch(() => {});
  await client?.siteAllowed?.(site).catch(() => {});
  return true;
}

// Noyau's list wins: a site removed in Settings loses Chrome's access here, unless a lending still uses it.
export async function syncRememberedSites({ chromeApi = globalThis.chrome, client, inUse = new Set() }) {
  const reply = await client.allowedSites().catch(() => null);
  if (!Array.isArray(reply?.sites)) return null;
  const next = reply.sites.map(toPattern).filter(Boolean);
  const before = await rememberedSites(chromeApi);
  for (const pattern of before) {
    if (next.includes(pattern) || inUse.has(pattern)) continue;
    await chromeApi.permissions?.remove({ origins: [pattern] }).catch(() => {});
  }
  await chromeApi.storage?.local?.set({ [ALLOWED_SITES_KEY]: next, [ASK_FIRST_KEY]: reply.askFirst === true }).catch(() => {});
  return next;
}
