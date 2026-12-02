// SPDX-License-Identifier: AGPL-3.0-only
// Shared access model for every resource that can be shared (projects, todo folders, notes...).
// A resource carries { ownerId, sharing }; sharing = { mode: "private"|"everyone"|"users", users: [{ id, access: "read"|"write" }] }.
// Admins get no implicit access to other people's content: the admin centre sees counts, not data.

export const SHARING_MODES = new Set(["private", "everyone", "users"]);
export const ACCESS_LEVELS = new Set(["read", "write"]);
const RANK = { read: 1, write: 2, owner: 3 };
const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const PRIVATE_SHARING = Object.freeze({ mode: "private", users: Object.freeze([]) });

export function normalizeSharing(value, { ownerId = null, knownProfile = null } = {}) {
  if (!value || typeof value !== "object") return { mode: "private", users: [] };
  const mode = SHARING_MODES.has(value.mode) ? value.mode : "private";
  const access = ACCESS_LEVELS.has(value.access) ? value.access : "write";
  const seen = new Set();
  const users = [];
  for (const entry of Array.isArray(value.users) ? value.users : []) {
    const id = String(entry?.id || "");
    if (!PROFILE_ID.test(id) || id === ownerId || seen.has(id)) continue;
    if (knownProfile && !knownProfile(id)) continue;
    seen.add(id);
    users.push({ id, access: ACCESS_LEVELS.has(entry.access) ? entry.access : "read" });
  }
  if (mode === "everyone") {
    // Ceux qui ont quitté un partage « tout le monde » ne le reçoivent plus.
    const excluded = [...new Set((Array.isArray(value.excluded) ? value.excluded : []).map(String))].filter((id) => PROFILE_ID.test(id) && id !== ownerId && (!knownProfile || knownProfile(id)));
    return excluded.length ? { mode, access, users: [], excluded } : { mode, access, users: [] };
  }
  if (mode === "users" && users.length) return { mode, users };
  return { mode: "private", users: [] };
}

// Le destinataire quitte un partage : retiré de la liste, ou exclu de « tout le monde ». null s'il n'y figurait pas.
export function leaveSharing(sharing, profileId) {
  if (!sharing || !profileId) return null;
  if (sharing.mode === "users") {
    if (!sharing.users?.some((entry) => entry.id === profileId)) return null;
    return normalizeSharing({ mode: "users", users: sharing.users.filter((entry) => entry.id !== profileId) });
  }
  if (sharing.mode === "everyone") {
    if (sharing.excluded?.includes(profileId)) return null;
    return normalizeSharing({ ...sharing, excluded: [...(sharing.excluded || []), profileId] });
  }
  return null;
}

// Legacy boolean `shared: true` meant "every other profile can use it": keep exactly those people, with write access.
export function sharingFromLegacy(shared, ownerId, profileIds = []) {
  if (!shared) return { mode: "private", users: [] };
  const users = profileIds.filter((id) => id && id !== ownerId).map((id) => ({ id, access: "write" }));
  return users.length ? { mode: "users", users } : { mode: "private", users: [] };
}

export function isShared(sharing) {
  return Boolean(sharing && (sharing.mode === "everyone" || (sharing.mode === "users" && sharing.users?.length)));
}

// Returns "owner" | "write" | "read" | null.
export function accessLevel(resource, profileId) {
  if (!resource || !profileId) return null;
  if (resource.ownerId === profileId) return "owner";
  const sharing = resource.sharing;
  if (!sharing) return null;
  if (sharing.mode === "everyone") return sharing.excluded?.includes(profileId) ? null : ACCESS_LEVELS.has(sharing.access) ? sharing.access : "write";
  if (sharing.mode === "users") return sharing.users?.find((entry) => entry.id === profileId)?.access || null;
  return null;
}

export function canAccess(resource, profileId, need = "read") {
  const level = accessLevel(resource, profileId);
  return Boolean(level && RANK[level] >= (RANK[need] || RANK.read));
}

// Strongest of several grants, e.g. a note's own sharing and the project it belongs to.
export function strongestAccess(...levels) {
  return levels.filter(Boolean).sort((a, b) => RANK[b] - RANK[a])[0] || null;
}
