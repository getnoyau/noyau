// SPDX-License-Identifier: AGPL-3.0-only
// How a member's sandboxed agents reach the engines (SEC-05), chosen by an admin for the instance and per member (default: subscription):
// subscription = the owner's subscription files, read-only in the sandbox (readable by the member, against Anthropic's terms);
// apiKey = Claude through the loopback broker with the instance's Console API key, nothing of the owner's mounted;
// own = nothing shared, the member signs in with their own accounts.
export const MEMBER_ACCESS_MODES = ["subscription", "apiKey", "own"];
const valid = (mode) => MEMBER_ACCESS_MODES.includes(mode);

export function instanceAccess(store) {
  const mode = store.get("memberAccess");
  if (valid(mode)) return mode;
  return store.get("shareSubscriptions") === false ? "own" : "subscription";
}

export function accessOverrides(store) {
  const value = store.get("memberAccessOverrides");
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, mode]) => valid(mode))) : {};
}

export const memberAccess = (store, profileId) => accessOverrides(store)[profileId] || instanceAccess(store);

/** True while at least one member may still read the owner's subscription files (keeps the credential mirror updating). */
export const subscriptionShared = (store) => instanceAccess(store) === "subscription" || Object.values(accessOverrides(store)).includes("subscription");

/**
 * Shared subscription is the default (founder decision, 2026-12-03), so an install without a choice gets it.
 * A choice an admin saved is kept. 0.290.0 wrote "own" on its own for installs without members; with still no member
 * and no per-member choice, that value has never applied to anyone and moves to the default. Runs once.
 * Returns the mode written, or null when nothing changed.
 */
export async function migrateMemberAccess(store, { hasMembers }) {
  if (store.get("memberAccessMigration") >= 2) return null;
  const stored = store.get("memberAccess");
  let mode = null;
  if (!valid(stored)) mode = store.get("shareSubscriptions") === false ? "own" : "subscription";
  else if (stored === "own" && !hasMembers() && !Object.keys(accessOverrides(store)).length) mode = "subscription";
  if (mode) {
    await store.set("memberAccess", mode);
    await store.set("shareSubscriptions", mode === "subscription");
  }
  await store.set("memberAccessMigration", 2);
  return mode;
}

/** Applies an admin change; throws a 400-coded error on an invalid value. */
export async function setMemberAccess(store, { mode, profileId = undefined, apiKeyConfigured = () => false }) {
  if (mode !== null && !valid(mode)) throw Object.assign(new Error("Mode d'accès inconnu."), { statusCode: 400 });
  if (mode === "apiKey" && !apiKeyConfigured()) throw Object.assign(new Error("Enregistre d'abord la clé API Console de l'instance."), { statusCode: 400 });
  if (profileId === undefined) {
    if (mode === null) throw Object.assign(new Error("Mode d'accès inconnu."), { statusCode: 400 });
    await store.set("memberAccess", mode);
    await store.set("shareSubscriptions", mode === "subscription");
    return;
  }
  const overrides = accessOverrides(store);
  if (mode === null) delete overrides[profileId]; else overrides[profileId] = mode;
  await store.set("memberAccessOverrides", overrides);
}
