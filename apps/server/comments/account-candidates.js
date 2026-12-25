// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Account candidates for Useful comments settings, scoped to one project and one network:
// 1. Connected reply API (verified handle)
// 2. Project accounts from enabled plugins declaring the read-only `accounts` query (e.g. Social)
// 3. Profile links found in the project's folders (marked as found, not verified)
// Server-side ownership checks remain unchanged: a candidate in this list is never proof of ownership.
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";

const LINKEDIN_PATH = /^(?:company|in|school|showcase)\/[\p{L}\p{M}\p{N}_-]{2,100}$/u;
const segment = (pattern, reserved = []) => (parts) => (parts.length === 1 && pattern.test(parts[0]) && !reserved.includes(parts[0].toLowerCase()) ? parts[0] : null);
const decodeSafe = (value) => { let text = String(value || ""); try { text = decodeURIComponent(text); } catch { /* keep raw */ } return text.normalize("NFC"); };

const PROFILE_RULES = {
  instagram: {
    hosts: ["instagram.com"],
    parse: segment(/^[\w.]{1,30}$/, ["p", "reel", "reels", "explore", "stories", "accounts", "about", "developer", "direct", "tv"]),
  },
  tiktok: {
    hosts: ["tiktok.com"],
    parse: (parts) => (parts.length === 1 && /^@[\w.]{2,24}$/.test(parts[0]) ? parts[0].slice(1) : null),
  },
  x: {
    hosts: ["x.com", "twitter.com"],
    parse: segment(/^\w{1,15}$/, ["i", "home", "share", "intent", "search", "explore", "hashtag", "login", "signup", "settings", "messages", "notifications", "tos", "privacy", "about", "jobs", "widgets", "oauth"]),
  },
  youtube: {
    hosts: ["youtube.com"],
    parse(parts) {
      if (parts.length === 1 && /^@[\w.-]{3,30}$/.test(parts[0])) return parts[0].slice(1);
      return parts.length === 2 && /^(?:channel\/UC[\w-]{22}|(?:c|user)\/[\w.%-]{1,100})$/.test(parts.join("/")) ? parts.join("/") : null;
    },
  },
  facebook: {
    hosts: ["facebook.com", "fb.com"],
    parse: segment(/^[\w.-]{2,75}$/, ["sharer", "sharer.php", "share", "share.php", "dialog", "plugins", "tr", "groups", "events", "pages", "login", "login.php", "help", "policies", "privacy", "profile.php", "watch", "marketplace", "business", "gaming", "legal", "v2.0"]),
  },
  linkedin: {
    hosts: ["linkedin.com"],
    parse: (parts) => { const slug = decodeSafe(parts.join("/")); return parts.length === 2 && LINKEDIN_PATH.test(slug) ? slug : null; },
  },
  threads: {
    hosts: ["threads.com", "threads.net"],
    parse: (parts) => (parts.length === 1 && /^@[\w.]{1,30}$/.test(parts[0]) ? parts[0].slice(1) : null),
  },
  reddit: {
    hosts: ["reddit.com"],
    parse: (parts) => (parts.length === 2 && (parts[0] === "u" || parts[0] === "user") && /^[\w-]{3,20}$/.test(parts[1]) ? parts[1] : null),
  },
};

export const COMMENT_PROFILE_HOSTS = [...new Set(Object.values(PROFILE_RULES).flatMap(({ hosts }) => hosts))];

const NETWORK_IDS = Object.keys(COMMENT_NETWORKS);
const SOURCE_RANK = { api: 3, social: 2, folder: 1 };

export function cleanAccountHandle(network, value) {
  let handle = decodeSafe(String(value || "").trim()).replace(/^@/, "");
  if (network === "reddit") handle = handle.replace(/^\/?u\//i, "");
  return handle.slice(0, 100);
}

export function normalizeAccountHandle(network, value) {
  return cleanAccountHandle(network, value).toLowerCase();
}

export function parseCommentProfileUrl(value) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(String(value || "")) ? String(value) : `https://${String(value || "")}`); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const network = NETWORK_IDS.find((id) => PROFILE_RULES[id]?.hosts.some((name) => host === name || host.endsWith(`.${name}`)));
  if (!network) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const handle = PROFILE_RULES[network].parse(parts);
  return handle ? { network, handle } : null;
}

const networkIdOf = (value) => {
  const lower = String(value || "").trim().toLowerCase();
  if (Object.hasOwn(COMMENT_NETWORKS, lower)) return lower;
  return NETWORK_IDS.find((id) => COMMENT_NETWORKS[id].label.toLowerCase() === lower) || null;
};

// Merges candidates per network with strict deduplication (case, leading @, reddit u/).
// Priority: connected reply API (verified) > Social plugin account > project folder link (unverified).
export function mergeAccountCandidates({ senders = {}, socialAccounts = [], folderLinks = [] } = {}) {
  /** @type {Record<string, Map<string, { handle: string, source: "api"|"social"|"folder", verified: boolean, detail: string }>>} */
  const buckets = Object.fromEntries(NETWORK_IDS.map((id) => [id, new Map()]));

  const add = (network, rawHandle, source, verified, detail = "") => {
    if (!Object.hasOwn(buckets, network)) return;
    const handle = cleanAccountHandle(network, rawHandle);
    const key = normalizeAccountHandle(network, handle);
    if (!key) return;
    const existing = buckets[network].get(key);
    if (!existing || SOURCE_RANK[source] > SOURCE_RANK[existing.source]) {
      buckets[network].set(key, { handle, source, verified: Boolean(verified), detail: String(detail || "").slice(0, 120) });
    }
  };

  for (const id of NETWORK_IDS) {
    const sender = senders?.[id];
    if (sender?.connected && sender.handle) add(id, sender.handle, "api", true, sender.title || "");
  }

  for (const item of Array.isArray(socialAccounts) ? socialAccounts : []) {
    const id = networkIdOf(item?.network);
    if (id && item?.handle) add(id, item.handle, "social", false, item.pluginName || "");
  }

  for (const link of Array.isArray(folderLinks) ? folderLinks : []) {
    const parsed = parseCommentProfileUrl(link?.url);
    if (parsed) add(parsed.network, parsed.handle, "folder", false, link?.file || "");
  }

  const accounts = Object.fromEntries(
    NETWORK_IDS.map((id) => [
      id,
      [...buckets[id].values()].sort((a, b) => SOURCE_RANK[b.source] - SOURCE_RANK[a.source] || a.handle.localeCompare(b.handle)),
    ]),
  );
  return { accounts };
}

// Reads the project's social accounts from any enabled plugin declaring the read-only `accounts` voice query (e.g. Social),
// strictly scoped to this projectId and profileId. Returns [] cleanly if no plugin is installed or it has no accounts.
/** @param {{ plugins?: any, projectId?: string, profileId?: string, admin?: boolean }} [options] */
export async function readPluginSocialAccounts({ plugins, projectId, profileId, admin = false } = {}) {
  if (!plugins?.list || !projectId || !profileId) return { socialAccounts: [], socialView: null };
  const socialAccounts = [];
  let socialView = null;
  const enabled = (plugins.list()?.plugins || []).filter((item) => item.enabled);
  for (const plugin of enabled) {
    if (plugins.availableTo && !plugins.availableTo(plugin.id, { admin })) continue;
    const entry = plugins.entry?.(plugin.id);
    const manifest = entry?.manifest;
    if (!manifest?.server) continue;
    const isBuiltIn = plugins.bundled?.has?.(plugin.id);
    if (!isBuiltIn && plugins.granted && !plugins.granted(plugin.id).includes("voice:read")) continue;
    const query = (manifest.contributes?.voice?.queries || []).find((item) => item.id === "accounts");
    if (!query?.params?.project) continue;
    const [verb, routePath] = String(query.route || "").split(/\s+/);
    if (verb !== "GET" || !routePath) continue;
    if (!socialView) {
      const firstView = manifest.contributes?.views?.[0]?.id;
      if (firstView) socialView = `plugin:${plugin.id}/${firstView}`;
    }
    try {
      const reply = await plugins.invoke(
        plugin.id,
        "route",
        null,
        { method: "GET", path: routePath, query: { project: projectId }, body: null },
        { profileId, admin },
      );
      if (Number.isInteger(reply?.status) && (reply.status < 200 || reply.status >= 300)) continue;
      const rows = Array.isArray(reply?.body?.accounts) ? reply.body.accounts : [];
      for (const row of rows) {
        if (row?.network && row?.handle) {
          socialAccounts.push({ network: row.network, handle: row.handle, pluginName: plugin.name || manifest.name || "" });
        }
      }
    } catch { /* plugin failure or 404 (no accounts yet for this project): page still works without it */ }
  }
  return { socialAccounts, socialView };
}

/** @param {{ projectId?: string, profileId?: string, admin?: boolean, senders?: any, plugins?: any, findLinks?: any }} [options] */
export async function listCommentAccountCandidates({ projectId, profileId, admin = false, senders = {}, plugins = null, findLinks = null } = {}) {
  const [pluginResult, linksResult] = await Promise.all([
    readPluginSocialAccounts({ plugins, projectId, profileId, admin }).catch(() => ({ socialAccounts: [], socialView: null })),
    typeof findLinks === "function"
      ? Promise.resolve(findLinks(projectId, COMMENT_PROFILE_HOSTS)).catch(() => ({ links: [] }))
      : Promise.resolve({ links: [] }),
  ]);
  const { accounts } = mergeAccountCandidates({
    senders,
    socialAccounts: pluginResult.socialAccounts,
    folderLinks: linksResult?.links || [],
  });
  return { accounts, socialView: pluginResult.socialView };
}
